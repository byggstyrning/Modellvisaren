using System;
using System.IO;
using System.Net.Http;
using System.Net.Http.Headers;
using System.Text.Json;
using System.Threading.Tasks;
using Windows.ApplicationModel;
using Windows.Management.Deployment;

namespace Modellvisaren.Services;

/// <summary>
/// What the update check found on GitHub. <see cref="Newer"/> decides whether
/// the button offers an install; the rest is for the text on the card.
/// </summary>
public sealed record UpdateCheck(Version Latest, bool Newer, string AssetUrl, string AssetName);

/// <summary>
/// The in-app updater, copied from Koordinatverktyget (claude-kit
/// library/patterns/msix-inapp-self-update.md): asks GitHub for the latest
/// release on the update channel, fetches the signed .msix and hands it to
/// Windows' deployment service, which closes the app;
/// RegisterApplicationRestart brings it back. It is the ONE thing the app
/// asks the network - the Om page says so.
///
/// NO KEY IS NEEDED. The channel is a public repository that holds nothing
/// but releases, and the app asks it without a token. A key is used only when
/// the open request is refused AND the package happens to carry one
/// (<c>Assets\update-token.txt</c>) - which is how the same code would go on
/// working should the channel ever be made private. Packaging stamps none,
/// and the release refuses a package that has one: a token has no place in a
/// download anyone can open.
///
/// The install itself needs no elevation: the update is per-user, the
/// certificate is already trusted from the first install, and the deployment
/// is carried out by Windows' own deployment service — which is also why
/// ForceTargetAppShutdown works from inside the app being replaced: the
/// service closes us and finishes on its own.
/// </summary>
public static class Updates
{
    // NOT the code repository: that one is private and the organisation's.
    // Every release is mirrored to this one under the developer's own account
    // (the mirror step in packaging\new_release.ps1), with the SIGNED package.
    private const string Owner = "VilhelmH-git";
    private const string Repo = "Modellvisaren-releases";

    private static readonly Lazy<string?> _token = new(ReadToken);

    private static readonly HttpClient _http = MakeClient();

    /// <summary>True for an installation this channel can update: a sideloaded
    /// package. Not a developer's unpackaged run, which has nothing to replace,
    /// and not a Store installation, which the Store updates and whose publisher
    /// the sideload package does not share.</summary>
    public static bool Available => _available.Value;

    private static readonly Lazy<bool> _available = new(() =>
    {
        try
        {
            return Package.Current.SignatureKind != PackageSignatureKind.Store;
        }
        catch (Exception)
        {
            // Unpackaged: there is no package to ask about.
            return false;
        }
    });

    /// <summary>What the card says when <see cref="Available"/> is false.</summary>
    public static string NotUpdatableText => Lang.T(
        "den här installationen uppdateras inte härifrån — en installation från Store uppdateras av Store, och ett utvecklarbygge inte alls",
        "this installation is not updated from here — a Store installation is updated by the Store, and a developer's build not at all");

    /// <summary>The installed version, as the package states it.</summary>
    public static Version Installed
    {
        get
        {
            var v = Package.Current.Id.Version;
            return new Version(v.Major, v.Minor, v.Build, v.Revision);
        }
    }

    /// <summary>
    /// Asks the channel for its latest release. Throws with a readable
    /// message on the failures worth telling apart: a channel with nothing on
    /// it, GitHub refusing the question, and no .msix among the assets.
    /// </summary>
    public static async Task<UpdateCheck> CheckAsync()
    {
        using var response = await GetAsync($"https://api.github.com/repos/{Owner}/{Repo}/releases/latest");
        if (response.StatusCode == System.Net.HttpStatusCode.NotFound)
        {
            // What a channel without a single release answers - the state
            // between the repository being made and the first release on it.
            throw new InvalidOperationException(Lang.T(
                "uppdateringskanalen har ingen version att erbjuda (HTTP 404)",
                "the update channel has no version to offer (HTTP 404)"));
        }
        if (Refused(response.StatusCode))
        {
            // Asked openly and, where the package carries a key, with the key.
            // 403 is what an address that has used up its hour gets.
            var code = (int)response.StatusCode;
            throw new InvalidOperationException(Lang.T(
                $"GitHub avvisade frågan om nya versioner (HTTP {code}) — försök igen om en timme",
                $"GitHub refused the question about new versions (HTTP {code}) — try again in an hour"));
        }
        response.EnsureSuccessStatusCode();
        return ReadRelease(await response.Content.ReadAsStringAsync(), Installed);
    }

    /// <summary>
    /// GitHub's release JSON against an installed version: the tag as a
    /// version, whether it is newer, and the package to fetch. On its own, and
    /// taking the installed version as an argument, so that it can be run
    /// against a release that does not exist yet.
    /// </summary>
    internal static UpdateCheck ReadRelease(string releaseJson, Version installed)
    {
        using var json = JsonDocument.Parse(releaseJson);
        var tag = json.RootElement.GetProperty("tag_name").GetString() ?? "";
        var latest = ParseTag(tag);
        foreach (var asset in json.RootElement.GetProperty("assets").EnumerateArray())
        {
            var name = asset.GetProperty("name").GetString() ?? "";
            if (name.EndsWith(".msix", StringComparison.OrdinalIgnoreCase))
            {
                // The API url, not browser_download_url: should the channel
                // ever be private, the browser link asks for a signed-in
                // browser session, while the API endpoint takes the key and
                // redirects to a pre-signed blob (HttpClient drops the
                // Authorization header on the redirect, which the blob store
                // requires). Asked openly it answers the same way.
                var url = asset.GetProperty("url").GetString() ?? "";
                return new UpdateCheck(latest, latest > installed, url, name);
            }
        }
        throw new InvalidOperationException(Lang.T(
            $"releasen {tag} saknar en .msix bland filerna",
            $"the release {tag} has no .msix among its files"));
    }

    /// <summary>
    /// Asks openly, and only when that is refused - and the package carries a
    /// key - asks again with the key (see the class summary).
    /// </summary>
    private static async Task<HttpResponseMessage> GetAsync(
        string url,
        string accept = "application/vnd.github+json",
        HttpCompletionOption completion = HttpCompletionOption.ResponseContentRead)
    {
        using var open = Ask(url, null, accept);
        var response = await _http.SendAsync(open, completion);
        if (!Refused(response.StatusCode) || _token.Value is not { } token)
        {
            return response;
        }
        response.Dispose();
        using var keyed = Ask(url, token, accept);
        return await _http.SendAsync(keyed, completion);
    }

    /// <summary>401 and 403 say no in so many words; 404 is how GitHub says it
    /// about a private repository.</summary>
    private static bool Refused(System.Net.HttpStatusCode status) =>
        status is System.Net.HttpStatusCode.Unauthorized
            or System.Net.HttpStatusCode.Forbidden
            or System.Net.HttpStatusCode.NotFound;

    private static HttpRequestMessage Ask(string url, string? token, string accept)
    {
        var request = new HttpRequestMessage(HttpMethod.Get, url);
        if (token is not null)
        {
            request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", token);
        }
        request.Headers.Accept.Add(new MediaTypeWithQualityHeaderValue(accept));
        return request;
    }

    /// <summary>
    /// Fetches the package and hands it to Windows. On success this process is
    /// CLOSED by the deployment service mid-await — code after the call only
    /// runs when the installation failed to even start.
    /// </summary>
    public static async Task DownloadAndInstallAsync(UpdateCheck update, IProgress<double>? progress)
    {
        var file = Path.Combine(Path.GetTempPath(), update.AssetName);
        using (var response = await GetAsync(update.AssetUrl, "application/octet-stream", HttpCompletionOption.ResponseHeadersRead))
        {
            response.EnsureSuccessStatusCode();
            var total = response.Content.Headers.ContentLength ?? 0;
            await using var body = await response.Content.ReadAsStreamAsync();
            await using var target = File.Create(file);
            var buffer = new byte[1 << 16];
            long done = 0;
            int read;
            while ((read = await body.ReadAsync(buffer)) > 0)
            {
                await target.WriteAsync(buffer.AsMemory(0, read));
                done += read;
                if (total > 0)
                {
                    progress?.Report((double)done / total);
                }
            }
        }
        // The card says "Appen startas om" (the app restarts), and this line is
        // what makes that true: the deployment service only CLOSES the app.
        // Registered here, right before the install, so an app that merely
        // checked for updates never registers anything. The flags leave crash
        // and hang restarts out - this is about servicing only. Windows does
        // not restart a process that has been alive less than 60 seconds.
        _ = RegisterApplicationRestart(null, RestartNoCrash | RestartNoHang);
        var manager = new PackageManager();
        var options = new AddPackageOptions { ForceTargetAppShutdown = true };
        var deployment = await manager.AddPackageByUriAsync(new Uri(file), options);
        if (!deployment.IsRegistered)
        {
            throw new InvalidOperationException(deployment.ErrorText);
        }
    }

    private const uint RestartNoCrash = 1;
    private const uint RestartNoHang = 2;

    [System.Runtime.InteropServices.DllImport("kernel32.dll", CharSet = System.Runtime.InteropServices.CharSet.Unicode)]
    private static extern int RegisterApplicationRestart(string? commandLine, uint flags);

    /// <summary>"v1.0.18" as a comparable version. The tag never carries the
    /// fourth digit; the package always does, so it is filled in as 0.</summary>
    private static Version ParseTag(string tag)
    {
        var bare = tag.TrimStart('v', 'V');
        if (!Version.TryParse(bare, out var version))
        {
            throw new InvalidOperationException(Lang.T(
                $"obegriplig versionstagg: {tag}", $"unintelligible version tag: {tag}"));
        }
        return version.Revision < 0
            ? new Version(version.Major, version.Minor, Math.Max(version.Build, 0), 0)
            : version;
    }

    private static string? ReadToken()
    {
        try
        {
            var file = Path.Combine(AppContext.BaseDirectory, "Assets", "update-token.txt");
            var token = File.Exists(file) ? File.ReadAllText(file).Trim() : "";
            return token.Length > 0 ? token : null;
        }
        catch (Exception)
        {
            return null;
        }
    }

    private static string SafeInstalled()
    {
        try
        {
            return Installed.ToString();
        }
        catch (Exception)
        {
            return "0.0.0.0";
        }
    }

    private static HttpClient MakeClient()
    {
        var client = new HttpClient();
        // GitHub refuses requests without a User-Agent outright.
        client.DefaultRequestHeaders.UserAgent.Add(
            new ProductInfoHeaderValue("Modellvisaren", SafeInstalled()));
        client.DefaultRequestHeaders.Add("X-GitHub-Api-Version", "2022-11-28");
        client.Timeout = TimeSpan.FromMinutes(5);
        return client;
    }
}
