using System;
using System.Collections.Generic;
using System.IO;
using System.Net;
using System.Net.Http;
using System.Net.Http.Headers;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Threading;
using System.Threading.Tasks;

namespace Modellvisaren.Services;

/// <summary>
/// Read access to the private update channel, through the GitHub App
/// "Byggstyrning Releases" (Contents: read-only, installed on the developer's
/// catalog and *-releases repositories only - never the code). Ported from
/// BoomerHubb's Services\GitHubAccess.cs; claude-kit
/// library/tools/boomerhubb/boomerhubb.md has the background.
///
/// The app's id and private key are built into the package (github-app.json, an
/// embedded resource the csproj takes from %USERPROFILE%\keys - never from the
/// repository). With them the app signs a short JWT, asks GitHub for an
/// installation token (valid one hour) and sends the request with it. An asset
/// download answers with a redirect to signed storage, which is followed
/// WITHOUT the token: it must never leave api.github.com.
///
/// Without the resource (a developer's build) <see cref="Configured"/> is false
/// and the updater only asks openly. BOOMERHUBB_GITHUB_APP names a credentials
/// file instead, for tools\UpdatesCheck.
/// </summary>
public static class GitHubApp
{
    private sealed record Credentials(long AppId, string Owner, byte[] Key);

    private static readonly Lazy<Credentials?> Creds = new(LoadCredentials);
    private static readonly SemaphoreSlim TokenLock = new(1, 1);
    private static string? _token;
    private static DateTimeOffset _tokenExpires;
    private static long? _installation;

    private static HttpClient? _redirecting;
    private static HttpClient? _noRedirect;

    public static bool Configured => Creds.Value is not null;

    private static Credentials? LoadCredentials()
    {
        try
        {
            string? json = null;
            if (Environment.GetEnvironmentVariable("BOOMERHUBB_GITHUB_APP") is { Length: > 0 } file)
            {
                json = File.ReadAllText(file);
            }
            else
            {
                using var stream = typeof(GitHubApp).Assembly.GetManifestResourceStream("github-app.json");
                if (stream is not null)
                {
                    using var reader = new StreamReader(stream);
                    json = reader.ReadToEnd();
                }
            }
            if (json is null)
            {
                return null;
            }
            using var doc = JsonDocument.Parse(json);
            var root = doc.RootElement;
            return new Credentials(
                root.GetProperty("appId").GetInt64(),
                root.GetProperty("owner").GetString()!,
                Convert.FromBase64String(root.GetProperty("key").GetString()!));
        }
        catch (Exception error) when (error is IOException or JsonException or FormatException or KeyNotFoundException or InvalidOperationException)
        {
            return null;
        }
    }

    /// <summary>
    /// GET <paramref name="url"/> (an api.github.com address) with the
    /// installation token. A redirect is followed without the token; the caller
    /// disposes the response. <paramref name="userAgent"/> is the updater's own,
    /// since GitHub refuses requests without one.
    /// </summary>
    public static async Task<HttpResponseMessage> GetAsync(
        string url, string accept, HttpCompletionOption completion, ProductInfoHeaderValue userAgent)
    {
        _noRedirect ??= Make(new HttpClientHandler { AllowAutoRedirect = false }, userAgent);
        _redirecting ??= Make(new HttpClientHandler(), userAgent);
        for (var attempt = 1; ; attempt++)
        {
            using var request = new HttpRequestMessage(HttpMethod.Get, url);
            request.Headers.Accept.ParseAdd(accept);
            request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", await TokenAsync(attempt > 1));
            var response = await _noRedirect.SendAsync(request, completion);
            // A token revoked or expired early: one fresh token, then give up.
            if (response.StatusCode == HttpStatusCode.Unauthorized && attempt == 1)
            {
                response.Dispose();
                continue;
            }
            if (response.StatusCode is HttpStatusCode.Found or HttpStatusCode.MovedPermanently
                    or HttpStatusCode.TemporaryRedirect or HttpStatusCode.SeeOther
                && response.Headers.Location is { } location)
            {
                response.Dispose();
                // Signed storage URL: no token.
                return await _redirecting.GetAsync(location, completion);
            }
            return response;
        }
    }

    private static HttpClient Make(HttpMessageHandler handler, ProductInfoHeaderValue userAgent)
    {
        var client = new HttpClient(handler) { Timeout = TimeSpan.FromMinutes(5) };
        client.DefaultRequestHeaders.UserAgent.Add(userAgent);
        client.DefaultRequestHeaders.Add("X-GitHub-Api-Version", "2022-11-28");
        return client;
    }

    /// <summary>The installation token, minted again five minutes before it runs out.</summary>
    private static async Task<string> TokenAsync(bool fresh)
    {
        var c = Creds.Value ?? throw new InvalidOperationException("no GitHub app credentials");
        await TokenLock.WaitAsync();
        try
        {
            if (!fresh && _token is not null && DateTimeOffset.UtcNow < _tokenExpires - TimeSpan.FromMinutes(5))
            {
                return _token;
            }
            var jwt = Jwt(c);
            if (_installation is null)
            {
                using var found = await AppRequestAsync(HttpMethod.Get, $"https://api.github.com/users/{c.Owner}/installation", jwt);
                _installation = found.RootElement.GetProperty("id").GetInt64();
            }
            using var minted = await AppRequestAsync(HttpMethod.Post, $"https://api.github.com/app/installations/{_installation}/access_tokens", jwt);
            _token = minted.RootElement.GetProperty("token").GetString();
            _tokenExpires = minted.RootElement.GetProperty("expires_at").GetDateTimeOffset();
            return _token!;
        }
        finally
        {
            TokenLock.Release();
        }
    }

    private static async Task<JsonDocument> AppRequestAsync(HttpMethod method, string url, string jwt)
    {
        using var request = new HttpRequestMessage(method, url);
        request.Headers.Accept.ParseAdd("application/vnd.github+json");
        request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", jwt);
        using var response = await _noRedirect!.SendAsync(request);
        var body = await response.Content.ReadAsStringAsync();
        if (!response.IsSuccessStatusCode)
        {
            throw new HttpRequestException(
                $"the GitHub app was refused ({(int)response.StatusCode})", null, response.StatusCode);
        }
        return JsonDocument.Parse(body);
    }

    /// <summary>The app's JWT: RS256, issued a minute back for clock skew, valid nine minutes.</summary>
    private static string Jwt(Credentials c)
    {
        var now = DateTimeOffset.UtcNow.ToUnixTimeSeconds();
        var header = Base64Url(Encoding.UTF8.GetBytes("{\"alg\":\"RS256\",\"typ\":\"JWT\"}"));
        var payload = Base64Url(Encoding.UTF8.GetBytes($"{{\"iat\":{now - 60},\"exp\":{now + 540},\"iss\":\"{c.AppId}\"}}"));
        using var rsa = RSA.Create();
        rsa.ImportRSAPrivateKey(c.Key, out _);
        var signature = rsa.SignData(Encoding.ASCII.GetBytes(header + "." + payload), HashAlgorithmName.SHA256, RSASignaturePadding.Pkcs1);
        return header + "." + payload + "." + Base64Url(signature);
    }

    private static string Base64Url(byte[] bytes) =>
        Convert.ToBase64String(bytes).TrimEnd('=').Replace('+', '-').Replace('/', '_');
}
