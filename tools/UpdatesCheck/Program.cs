using System;
using System.Linq;
using System.Net.Http;
using System.Reflection;
using System.Threading.Tasks;
using Modellvisaren.Services;

namespace Modellvisaren.Services
{
    /// <summary>The app's Lang reads the saved language out of ApplicationData;
    /// this check only needs a text to look at.</summary>
    internal static class Lang
    {
        public static string T(string sv, string en) => en;
    }
}

namespace UpdatesCheck
{
    /// <summary>
    /// Runs the app's own <see cref="Updates"/> (the csproj links the file).
    /// Exit code 0 when every check passed, 1 otherwise.
    /// </summary>
    internal static class Program
    {
        private static int _failed;

        private static void Check(string what, bool ok, string detail = "")
        {
            Console.WriteLine($"{(ok ? "ok  " : "FAIL")}  {what}{(detail.Length > 0 ? "  -> " + detail : "")}");
            if (!ok)
            {
                _failed++;
            }
        }

        /// <summary>GitHub's release JSON, cut down to the fields the updater reads.</summary>
        private static string Release(string tag, params string[] assets)
        {
            var items = string.Join(",", assets.Select((name, index) =>
                $"{{\"name\":\"{name}\",\"url\":\"https://api.github.com/repos/o/r/releases/assets/{index + 1}\","
                + $"\"browser_download_url\":\"https://github.com/o/r/releases/download/{tag}/{name}\"}}"));
            return $"{{\"tag_name\":\"{tag}\",\"name\":\"Modellvisaren\",\"assets\":[{items}]}}";
        }

        private static string? Refusal(Action act)
        {
            try
            {
                act();
                return null;
            }
            catch (InvalidOperationException e)
            {
                return e.Message;
            }
        }

        private static async Task<int> Main(string[] args)
        {
            const string zip = "Modellvisaren-1.0.1-sidladdning.zip";
            const string msix = "Modellvisaren_1.0.1.0_x64.msix";

            // ------------------------- version comparison and asset selection
            var found = Updates.ReadRelease(Release("v1.0.1", zip, msix), new Version(1, 0, 0, 0));
            Check("1.0.0.0 installed, v1.0.1 on the channel: newer", found.Newer, found.Latest.ToString());
            Check("the tag becomes a four-part version", found.Latest == new Version(1, 0, 1, 0), found.Latest.ToString());
            Check("the .msix is chosen, not the zip listed before it", found.AssetName == msix, found.AssetName);
            Check("the API asset url is used, not browser_download_url",
                found.AssetUrl == "https://api.github.com/repos/o/r/releases/assets/2", found.AssetUrl);

            Check("the same version installed: not newer",
                !Updates.ReadRelease(Release("v1.0.1", zip, msix), new Version(1, 0, 1, 0)).Newer);
            Check("a later version installed: not newer",
                !Updates.ReadRelease(Release("v1.0.1", zip, msix), new Version(1, 0, 2, 0)).Newer);
            Check("0.1.0.0 installed (a build from before the first release), v1.0.0 on the channel: newer",
                Updates.ReadRelease(Release("v1.0.0", msix), new Version(0, 1, 0, 0)).Newer);
            Check("1.0.9 to 1.0.10 is newer (compared as numbers, not as text)",
                Updates.ReadRelease(Release("v1.0.10", msix), new Version(1, 0, 9, 0)).Newer);
            Check("a tag without the v",
                Updates.ReadRelease(Release("2.3.4", msix), new Version(1, 0, 0, 0)).Latest == new Version(2, 3, 4, 0));
            Check("a two-part tag",
                Updates.ReadRelease(Release("v2.3", msix), new Version(1, 0, 0, 0)).Latest == new Version(2, 3, 0, 0));
            Check("an upper-case .MSIX is accepted",
                Updates.ReadRelease(Release("v1.0.1", "Modellvisaren_1.0.1.0_x64.MSIX"), new Version(1, 0, 0, 0)).Newer);

            var noPackage = Refusal(() => Updates.ReadRelease(Release("v1.0.1", zip), new Version(1, 0, 0, 0)));
            Check("a release with only the zip is refused in words",
                noPackage is not null && noPackage.Contains(".msix"), noPackage ?? "(no exception)");
            var badTag = Refusal(() => Updates.ReadRelease(Release("latest", msix), new Version(1, 0, 0, 0)));
            Check("an unintelligible tag is refused in words",
                badTag is not null && badTag.Contains("latest"), badTag ?? "(no exception)");

            Check("without package identity the installation is not updatable from here", !Updates.Available);

            if (args.Contains("live") || args.Contains("--live"))
            {
                await LiveAsync();
            }

            Console.WriteLine();
            Console.WriteLine(_failed == 0 ? "ALL PASSED" : $"{_failed} FAILED");
            return _failed == 0 ? 0 : 1;
        }

        /// <summary>
        /// Read-only requests to GitHub with the updater's own code. Not part of
        /// the release's checks: an unauthenticated address gets 60 requests an
        /// hour, and a release must not fail on somebody else's uptime.
        /// </summary>
        private static async Task LiveAsync()
        {
            Console.WriteLine();
            try
            {
                // Unpackaged, this can only end in an exception: either the
                // channel has nothing on it, or it has and the installed
                // version cannot be read without package identity.
                var live = await Updates.CheckAsync();
                Console.WriteLine($"the channel answered: {live.Latest} {live.AssetName}");
            }
            catch (Exception e)
            {
                Console.WriteLine($"CheckAsync against the channel: {e.GetType().Name}: {e.Message}");
            }

            // The private GetAsync (asked openly first, through the GitHub App
            // when refused) against the channel itself, which is private.
            Check("the GitHub App credentials are found (BOOMERHUBB_GITHUB_APP)", GitHubApp.Configured);
            var get = typeof(Updates).GetMethod("GetAsync", BindingFlags.NonPublic | BindingFlags.Static)!;
            const string channel = "https://api.github.com/repos/VilhelmH-git/Modellvisaren-releases/releases/latest";
            using var response = await (Task<HttpResponseMessage>)get.Invoke(null,
                new object[] { channel, "application/vnd.github+json", HttpCompletionOption.ResponseContentRead })!;
            Check("the private channel is answered 200 through the app",
                (int)response.StatusCode == 200, ((int)response.StatusCode).ToString());
            if ((int)response.StatusCode != 200)
            {
                return;
            }
            var real = Updates.ReadRelease(await response.Content.ReadAsStringAsync(), new Version(1, 0, 0, 0));
            Check("a real release's JSON is read, and its .msix found",
                real.AssetName.EndsWith(".msix", StringComparison.OrdinalIgnoreCase) && real.Newer,
                $"{real.Latest} {real.AssetName}");

            // The first bytes of the download, asked for as DownloadAndInstallAsync does.
            using var download = await (Task<HttpResponseMessage>)get.Invoke(null,
                new object[] { real.AssetUrl, "application/octet-stream", HttpCompletionOption.ResponseHeadersRead })!;
            var length = download.Content.Headers.ContentLength ?? 0;
            var head = new byte[2];
            await using (var body = await download.Content.ReadAsStreamAsync())
            {
                await body.ReadExactlyAsync(head);
            }
            Check("the asset url streams the package (zip magic PK, a length)",
                (int)download.StatusCode == 200 && head[0] == (byte)'P' && head[1] == (byte)'K' && length > 1_000_000,
                $"HTTP {(int)download.StatusCode}, {length:N0} bytes");
        }
    }
}
