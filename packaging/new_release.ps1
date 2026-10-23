<#
.SYNOPSIS
    Cuts a release: tests, bumps the version, tags, pushes, builds here,
    publishes the two files on GitHub, mirrors them to the update channel and
    copies the zip into the shared OneDrive folder.

.DESCRIPTION
    Adapted step for step from Koordinatverktyget's packaging/new_release.ps1,
    by way of Taggverktyget's. Everything a release is, on this machine.
    Nothing runs on GitHub: Actions is not paid for on the organisation
    (refused for billing since 2026-09-11), so the runner is the developer's
    own PC. A release is three assets and a package, in three places:

      Modellvisaren-<version>-sidladdning.zip   signed app + framework + certificate + Install.cmd
      Modellvisaren_<version>.0_x64.msix        the package on its own
      byggstyrning-viewer-<version>.tgz         the viewer as the library other apps embed,
                                                @byggstyrning/viewer (viewer\lib\README.md)

      byggstyrning/Modellvisaren (private)          the zip, the UNSIGNED package (for a Store upload later)
                                                    and the library's .tgz
      VilhelmH-git/Modellvisaren-releases (private) the zip and the SIGNED package - the update channel,
                                                    what the installed apps ask for their next version
                                                    (they take the .msix and nothing else)
      GitHub Packages, byggstyrning (private)       @byggstyrning/viewer at the same version

    The steps, in order, each refusing to go on when the one before failed:

      1. The tree is clean, on main, not behind origin; gh, dotnet, npm and
         a system python (python, or the py launcher) are there; the signing
         key is in CurrentUser\My, or -CreateCertificate is given and there
         is none (see below); the release gate is found; the GitHub App's
         credentials are there (%USERPROFILE%\keys\boomerhubb-github-app.json,
         or GitHubAppFile); the update channel (private, read through the
         GitHub App) is reachable; gh's token may publish packages (unless
         -NoPackage); no release with the next version exists
         in either repository. (No line in this block may begin with a dot:
         PowerShell reads a dot-word at the start of a line as a help
         keyword and silently voids the whole block.)
      2. What CI would do, BEFORE a tag exists so that a failure costs
         nothing: the viewer's npm ci and npm test, the library's types, its
         build and the canary checks (the built viewer and library in a
         headless Edge on a test IFC: the That Open behaviours it leans on,
         viewer\UPGRADING.md), and tools\UpdatesCheck -
         the updater's version comparison and choice of asset, because a
         release with a broken updater strands every installation on it.
      3. The version is bumped in version.txt and stamped into
         app/Package.appxmanifest with the csproj's own StampPackageVersion
         target, then committed, tagged (annotated) and pushed - main first,
         the tag after it, so the tag never points at a commit that is not on
         the server. The manifest goes into the commit because the build
         stamps it anyway: left out, every release would leave the file
         modified behind it, and the next one would refuse the dirty tree.
      4. build_msix.ps1: the model viewer (npm ci and npm run build in
         viewer\, into app\Assets\viewer\ and the library into
         viewer\dist\lib\) and the package - UNSIGNED. It is
         set aside under dist\store\ before the next step wipes
         app\AppPackages.
      5. build_msix.ps1 -Sign -SkipViewer: the same viewer, the package
         built again and signed with CN=Modellvisaren (with
         -CreateCertificate as well on the first release, see below).
      6. make_delivery.ps1 -SkipBuild: the zip under dist\. It checks by
         itself that the package is signed and that the certificate
         travelling with it is the one it was signed with. Then the library
         the packages were built with, viewer\dist\lib\, packed by npm pack
         as dist\byggstyrning-viewer-<version>.tgz.
      7. The last stop before anything is published: neither package may
         carry a personal update key (Assets\update-token.txt), the signed
         one must carry the GitHub App (github-app.json in Modellvisaren.dll),
         and the zip and both packages pass the release gate, run on the
         system python. The library's .tgz passes it too, with
         viewer\lib\gate-allow.txt: it goes only to private places, under the
         organisation's name.
      8. gh release create on the code repository, with the zip, the
         unsigned package and the library's .tgz.
      9. The same version on the update channel, with the zip and the SIGNED
         package. An empty channel repository gets its README first: GitHub
         cannot create a release in a repository without a commit.
     10. npm publish of the .tgz to GitHub Packages: @byggstyrning/viewer at
         this version. A failure does not sink the release; the command to
         run is printed. -NoPackage skips it.
     11. share_release.ps1 copies the zip into the shared OneDrive folder,
         under its own name and as Modellvisaren-latest.zip, the newest five
         kept - on by default, the same as Koordinatverktyget. -NoShare skips
         it, -ShareFolder points it elsewhere. After GitHub, never before:
         the folder is a copy of what is published.

    THE SIGNING KEY. build_msix.ps1 -Sign signs with the CN=Modellvisaren
    certificate in CurrentUser\My. A release signed with another key than
    the previous one installs on no machine that trusts the old one; every
    recipient repeats the admin import, and the in-app update is refused. So
    this script refuses to start without the key, refuses a key whose
    thumbprint differs from the CN=Modellvisaren certificate this machine
    itself trusts unless -NewCertificate says that is intended, and checks
    after signing that the package carries the key it checked. The key lives
    on the machine that cut the previous release and moves as a .pfx:
    Export-PfxCertificate there, Import-PfxCertificate into
    Cert:\CurrentUser\My here. -DryRun reports the key's state instead of
    failing on it.

    THE FIRST RELEASE has no key to import, and is the one run that makes
    it: -CreateCertificate passes the same switch on to the signing build,
    which creates a self-signed CN=Modellvisaren certificate valid five
    years. It is refused when CurrentUser\My already holds a CN=Modellvisaren
    key (the release then signs with that one - drop the switch), and when
    this machine already trusts a CN=Modellvisaren certificate and
    -NewCertificate is not given (the app has been released before, so the
    key exists somewhere: import it). A -Rehearse with -CreateCertificate
    creates the key for real, and the release after it runs without the
    switch. Whichever run creates the key, export it with its private key
    at once and keep the .pfx somewhere safe: every later release has to be
    signed with it.

    -DryRun says what would happen and changes nothing: seconds, and the way
    to read off whether this machine can release. -Rehearse is the other
    half: it runs every check, test and build for real - the viewer, both
    packages, the signature, the zip, the release gate - at the version the
    source already has, and stops before anything is committed, tagged,
    pushed, published or shared. What it leaves is dist\ as a release would.

    -OnlyPublish starts at step 2 for a tag that is already on origin: when a
    build failed halfway, or a release has to be re-cut for an existing tag.

    The version has ONE source, version.txt at the repository root (x.y.z
    and a newline). The csproj reads it, and the tag is made from it, never
    the other way round, so a release can never be named after a version
    that exists in no file. The first digit is never 0: the Store rejects
    that. The source starts at 0.1.0, so the first release names its number:
    -Version 1.0.0 -CreateCertificate.

.PARAMETER Bump
    patch (default), minor or major. Ignored if -Version is given.

.PARAMETER Version
    An explicit version, "1.2.0".

.PARAMETER Notes
    A Markdown file with what is new. Appended to the standard sideloading
    notes on the release page. It is published on the update channel too.

.PARAMETER OnlyPublish
    Skip the bump, the commit and the tag: build and publish the version
    version.txt already says, whose tag must be on origin.

.PARAMETER NoShare
    Publish on GitHub only; do not copy the zip into the shared folder.
    share_release.ps1 -Zip <the zip> does it later.

.PARAMETER ShareFolder
    Where the zip is copied for colleagues. Default: share_release.ps1's own,
    $env:OneDriveCommercial\Modellvisaren.

.PARAMETER CreateCertificate
    Only for the very first release: the signing build creates the
    CN=Modellvisaren key, since there is none to import. Refused when the
    key already exists (see THE FIRST RELEASE above).

.PARAMETER NewCertificate
    Sign with a CN=Modellvisaren key that is not the one this machine
    trusts. Every recipient will have to import the new certificate; say so
    in -Notes.

.PARAMETER SkipReleaseGate
    Publish without running the release gate over the packages. The packages
    go to every colleague's PC, with the GitHub App's key in them. The gate
    (claude-kit\tools\release-scan\scan_package.py, run on the system python)
    searches the zip and both packages for the names on the kit's denylist,
    for tokens and webhooks, and for model or project files nobody has
    looked at, and a finding stops the release with nothing published. This
    switch is for a gate that is broken, and the reason belongs in the
    commit that follows.

.PARAMETER NoPackage
    Do not publish @byggstyrning/viewer to GitHub Packages (the .tgz is still
    built, scanned and attached to the release). For a release that has to go
    out before gh's token may publish packages; publish it afterwards with the
    command the release prints.

.PARAMETER DryRun
    Says what it would do and changes nothing.

.PARAMETER Rehearse
    Every check, test and build for real, at the current version; no commit,
    tag, push, publication or shared copy.

.EXAMPLE
    .\packaging\new_release.ps1 -Version 1.0.0 -CreateCertificate
    .\packaging\new_release.ps1
    .\packaging\new_release.ps1 -Bump minor -Notes .\whats-new.md
    .\packaging\new_release.ps1 -NoShare
    .\packaging\new_release.ps1 -OnlyPublish
    .\packaging\new_release.ps1 -DryRun
    .\packaging\new_release.ps1 -Rehearse
#>
[CmdletBinding()]
param(
    [ValidateSet("patch", "minor", "major")]
    [string]$Bump = "patch",
    [string]$Version,
    [string]$Notes,
    [switch]$OnlyPublish,
    [switch]$NoShare,
    [string]$ShareFolder,
    [switch]$CreateCertificate,
    [switch]$NewCertificate,
    [switch]$SkipReleaseGate,
    [switch]$NoPackage,
    [switch]$DryRun,
    [switch]$Rehearse
)

$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
$versionFile = Join-Path $root "version.txt"
$csproj = Join-Path $root "app\Modellvisaren.csproj"
$packagesDir = Join-Path $root "app\AppPackages"
$distDir = Join-Path $root "dist"
$storeDir = Join-Path $distDir "store"
$viewerDir = Join-Path $root "viewer"
$publisher = "CN=Modellvisaren"
# The update channel: what app\Services\Updates.cs asks. NOT the code
# repository - that one is private and the org's; this one is private too
# (since 2026-10-21, read through the GitHub App), holds nothing but releases,
# and sits under the developer's own account.
$channel = "VilhelmH-git/Modellvisaren-releases"

if ($Rehearse -and $OnlyPublish) { throw "-Rehearse and -OnlyPublish do not go together: a rehearsal publishes nothing." }
if ($NoShare -and $ShareFolder) { throw "-NoShare and -ShareFolder do not go together: the one says where to copy the zip, the other not to." }

function Invoke-Git {
    param([string[]]$Arguments, [switch]$Quiet)
    $previous = $ErrorActionPreference
    $ErrorActionPreference = "Continue"
    try {
        # Stringified INSIDE the pipeline: git writes ordinary information to
        # stderr, and Windows PowerShell 5.1 turns every such line into an
        # ErrorRecord otherwise. All that is decided here is the exit code.
        $output = & git -C $root @Arguments 2>&1 | ForEach-Object { "$_" }
        if ($LASTEXITCODE -ne 0) {
            $output | ForEach-Object { Write-Host "   $_" }
            throw "git $($Arguments -join ' ') failed (exit code $LASTEXITCODE)"
        }
        if ($Quiet) { return $output }
        $output | ForEach-Object { Write-Host "   $_" }
    }
    finally { $ErrorActionPreference = $previous }
}

function Find-ReleaseGate {
    # The gate lives in the private kit, beside the denylist it reads - real
    # names do not belong in this repository. CLAUDE_KIT overrides the place.
    $kit = if ($env:CLAUDE_KIT) { $env:CLAUDE_KIT } else { Join-Path (Split-Path $root -Parent) "claude-kit" }
    return Join-Path $kit "tools\release-scan\scan_package.py"
}

function Find-Python {
    <#
      The python the release gate runs on: the system one, since this app has
      no Python of its own (and so no venv). scan_package.py needs nothing but
      the standard library. `python` first, else the py launcher as `py -3`.
      Each candidate is asked to run once before it is chosen: on a machine
      without Python, `python` can still resolve - to the Microsoft Store
      alias under WindowsApps, which runs nothing. Returns @{ Exe; Args;
      Label }, or $null when neither works.
    #>
    $candidates = @()
    $command = Get-Command python -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
    if ($command) { $candidates += @{ Exe = $command.Source; Args = @(); Label = $command.Source } }
    $launcher = Get-Command py -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
    if ($launcher) { $candidates += @{ Exe = $launcher.Source; Args = @("-3"); Label = "$($launcher.Source) -3" } }
    foreach ($candidate in $candidates) {
        $previous = $ErrorActionPreference
        $ErrorActionPreference = "Continue"
        try {
            $exeArgs = $candidate.Args
            & $candidate.Exe @exeArgs -c "import sys; sys.exit(0 if sys.version_info[0] >= 3 else 1)" 2>$null | Out-Null
            if ($LASTEXITCODE -eq 0) { return $candidate }
        }
        catch { }
        finally {
            $ErrorActionPreference = $previous
            $global:LASTEXITCODE = 0
        }
    }
    return $null
}

function Test-PackageCarriesUpdateKey([string]$package) {
    # An .msix is a zip, and a key would be one file in it: Assets\update-token.txt.
    Add-Type -AssemblyName System.IO.Compression.FileSystem
    $archive = [IO.Compression.ZipFile]::OpenRead($package)
    try { return [bool]($archive.Entries | Where-Object { $_.FullName -match '(^|[\\/])update-token\.txt$' }) }
    finally { $archive.Dispose() }
}

function Test-PackageCarriesGitHubApp([string]$package) {
    # The credentials are an embedded resource of the app's own assembly: its
    # name and the JSON's "appId" are both plain bytes in the .dll.
    Add-Type -AssemblyName System.IO.Compression.FileSystem
    $archive = [IO.Compression.ZipFile]::OpenRead($package)
    try {
        $entry = $archive.Entries | Where-Object { $_.FullName -eq "Modellvisaren.dll" } | Select-Object -First 1
        if (-not $entry) { return $false }
        $memory = New-Object IO.MemoryStream
        $stream = $entry.Open()
        try { $stream.CopyTo($memory) } finally { $stream.Dispose() }
        $text = [Text.Encoding]::ASCII.GetString($memory.ToArray())
        return $text.Contains("github-app.json") -and $text.Contains('"appId"')
    }
    finally { $archive.Dispose() }
}

function Invoke-Gh {
    # From the repository root whatever the current directory is: gh reads the
    # repository off the folder it runs in.
    param([string[]]$Arguments)
    Push-Location $root
    try { & gh @Arguments }
    finally { Pop-Location }
}

function Invoke-GhQuiet {
    <#
      gh for a question: the answer as text, or $null when gh says no. Neither
      its stderr nor its exit code is allowed to stop the script - "no such
      release" is an answer here, not a failure.
    #>
    param([string[]]$Arguments)
    $previous = $ErrorActionPreference
    $ErrorActionPreference = "Continue"
    Push-Location $root
    try {
        $output = & gh @Arguments 2>$null | ForEach-Object { "$_" }
        if ($LASTEXITCODE -ne 0) { return $null }
        return ($output -join "`n")
    }
    finally {
        Pop-Location
        $ErrorActionPreference = $previous
        $global:LASTEXITCODE = 0
    }
}

function Invoke-Step {
    <#
      One step of the release: a script or a program. Runs with
      ErrorActionPreference Continue, since PowerShell 5.1 turns a native
      program's stderr into errors otherwise, and stops on a non-zero exit code.
      A throw inside a called script still terminates, as it should.
    #>
    param([string]$What, [scriptblock]$Body)
    Write-Host ""
    Write-Host "== $What ==" -ForegroundColor Cyan
    $previous = $ErrorActionPreference
    $ErrorActionPreference = "Continue"
    $global:LASTEXITCODE = 0
    try {
        & $Body
        if ($LASTEXITCODE -ne 0) { throw "$What failed (exit code $LASTEXITCODE)" }
    }
    finally { $ErrorActionPreference = $previous }
}

function Test-ReleaseExists([string]$tag, [string]$repository) {
    $arguments = @("release", "view", $tag, "--json", "url")
    if ($repository) { $arguments += @("--repo", $repository) }
    return [bool](Invoke-GhQuiet $arguments)
}

function Initialize-Channel {
    <#
      The first commit of the channel repository: its README, through the
      contents API. GitHub cannot create a release in a repository that has
      no commit (there is nothing for the tag to point at). The commit is
      made with the account's noreply address - the address a commit carries
      should not leak, whoever reads the repository.
    #>
    $me = (Invoke-GhQuiet @("api", "user")) | ConvertFrom-Json
    if (-not $me.login) { throw "gh could not say who is logged in; the channel's first commit needs a name." }
    $address = "$($me.id)+$($me.login)@users.noreply.github.com"
    $readme = "# Modellvisaren-releases`n`nSigned Modellvisaren releases - the in-app update channel. Mirrored by packaging/new_release.ps1 in the main repo.`n`nTo install: download the newest ``Modellvisaren-<version>-sidladdning.zip`` under Releases, unpack the WHOLE zip and double-click ``Install.cmd``.`n"
    $encoded = [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($readme))
    Invoke-Gh @("api", "-X", "PUT", "repos/$channel/contents/README.md", "--silent",
        "-f", "message=Initial commit", "-f", "content=$encoded",
        "-f", "author[name]=$($me.login)", "-f", "author[email]=$address",
        "-f", "committer[name]=$($me.login)", "-f", "committer[email]=$address")
}

# ------------------------------------------------------------- the working tree

function Get-TreeChanges {
    <#
      What differs from HEAD, by CONTENT: changed tracked files, staged or not,
      and untracked ones. Not `git status --porcelain`: the csproj's version
      stamp rewrites app\Package.appxmanifest with its own line endings, and
      status then calls the file modified although `git diff` has nothing to
      show and `git add` stages nothing. Seen in a fresh Taggverktyget clone
      on 2026-09-30 (the same stamp target as here), where it would have made
      the next release refuse a clean tree.
    #>
    $changed = @(Invoke-Git @("diff", "--name-only", "HEAD") -Quiet | Where-Object { $_ -and $_ -notmatch '^warning: ' } |
        ForEach-Object { " M $_" })
    $untracked = @(Invoke-Git @("ls-files", "--others", "--exclude-standard") -Quiet | Where-Object { $_ } |
        ForEach-Object { "?? $_" })
    return @($changed + $untracked)
}

$dirty = Get-TreeChanges
if ($dirty) {
    Write-Host "Uncommitted changes:" -ForegroundColor Yellow
    $dirty | ForEach-Object { Write-Host "   $_" }
    throw "Commit or stash first. What is not committed does not go into the release."
}

$branch = (Invoke-Git @("rev-parse", "--abbrev-ref", "HEAD") -Quiet) | Select-Object -First 1
if ($branch -ne "main") {
    throw "You are on '$branch'. A release is cut from main."
}

Invoke-Git @("fetch", "--tags", "origin", "main") -Quiet | Out-Null
$behind = ((Invoke-Git @("rev-list", "--count", "HEAD..origin/main") -Quiet) | Select-Object -First 1).Trim()
if ($behind -ne "0") {
    throw "main is $behind commit(s) behind origin. Pull first."
}

# ------------------------------------------------------------------- the tools

if (-not (Get-Command gh -ErrorAction SilentlyContinue)) {
    throw "gh (GitHub CLI) is missing; it publishes the release. winget install GitHub.cli, then gh auth login."
}
if (-not (Get-Command dotnet -ErrorAction SilentlyContinue)) {
    throw "dotnet is missing. Run: winget install Microsoft.DotNet.SDK.10"
}
if (-not (Get-Command npm -ErrorAction SilentlyContinue)) {
    throw "npm is missing, and a package must not be built without the model viewer. Install Node."
}

# The python the release gate runs on - the system one, found now rather than
# after the build. Not needed with -SkipReleaseGate; in a dry run reported
# rather than fatal, like the gate itself below.
$python = $null
$pythonProblem = $null
if (-not $SkipReleaseGate) {
    $python = Find-Python
    if (-not $python) {
        $pythonProblem = "No python to run the release gate on: neither 'python' nor the py launcher ('py -3') answered. Install Python 3 (winget install Python.Python.3.13), open a new terminal, and run again."
    }
}
if ($pythonProblem -and -not $DryRun) { throw $pythonProblem }

# The key that signs. Checked before anything is bumped, tagged or built; in a
# dry run it is reported rather than fatal, so the state of a machine can be
# read off. The same choice as build_msix.ps1 (Find-SigningKey).
$signer = Get-ChildItem Cert:\CurrentUser\My |
    Where-Object { $_.Subject -eq $publisher -and $_.HasPrivateKey } |
    Sort-Object NotAfter -Descending | Select-Object -First 1
$trusted = @(Get-ChildItem Cert:\LocalMachine\Root, Cert:\CurrentUser\Root -ErrorAction SilentlyContinue |
    Where-Object { $_.Subject -eq $publisher })
$trustedPrints = @($trusted | ForEach-Object { $_.Thumbprint } | Select-Object -Unique)
$keyProblem = $null
if ($CreateCertificate) {
    # The first release only: there is no key, and the signing build makes it.
    if ($signer) {
        $keyProblem = "-CreateCertificate is for the very first release, when no key exists - but CurrentUser\My already holds a $publisher key ($($signer.Thumbprint), valid to $($signer.NotAfter.ToString('yyyy-MM-dd'))). Run again without -CreateCertificate: the release signs with that key."
    }
    elseif ($trustedPrints.Count -gt 0 -and -not $NewCertificate) {
        $keyProblem = "-CreateCertificate would make a new key, but this machine already trusts a $publisher certificate ($($trustedPrints -join ', ')): the app has been signed before, and recipients trust that key. Import its .pfx into Cert:\CurrentUser\My and run without -CreateCertificate. Only if a new key is really intended: add -NewCertificate, and say so in -Notes."
    }
}
elseif (-not $signer) {
    $keyProblem = "No signing key: CurrentUser\My holds no $publisher certificate with a private key. A release signed with a fresh key installs on no machine that trusts the old one. Import the .pfx from the machine that cut the previous release: Import-PfxCertificate -FilePath <file>.pfx -CertStoreLocation Cert:\CurrentUser\My. Only for the very first release, when no key exists anywhere: add -CreateCertificate."
}
else {
    if ($trustedPrints.Count -gt 0 -and $trustedPrints -notcontains $signer.Thumbprint -and -not $NewCertificate) {
        $keyProblem = "The signing key ($($signer.Thumbprint)) is not the $publisher certificate this machine trusts ($($trustedPrints -join ', ')), so it is not the one recipients trust either. Pass -NewCertificate if a new key is intended, and say so in -Notes."
    }
    elseif ($signer.NotAfter -lt (Get-Date).AddDays(30)) {
        Write-Warning "The signing certificate expires $($signer.NotAfter.ToString('yyyy-MM-dd'))."
    }
}
if ($keyProblem -and -not $DryRun) { throw $keyProblem }

# The release gate, found before a version number is spent. See -SkipReleaseGate.
# It runs on the system python found above.
$gate = Find-ReleaseGate
$gateProblem = $null
if (-not $SkipReleaseGate -and -not (Test-Path $gate)) {
    $gateProblem = "The release gate is not at $gate. Nothing is published unchecked: clone claude-kit beside this repository, or set CLAUDE_KIT."
}
if ($gateProblem -and -not $DryRun) { throw $gateProblem }

# The GitHub App credentials (app\Services\GitHubApp.cs), embedded by the
# csproj. The update channel is private, so a package built without them never
# hears of another version. The key travels in the package on purpose (base64
# DER, read-only, on the releases repositories only), as it does in BoomerHubb.
$githubApp = if ($env:GitHubAppFile) { $env:GitHubAppFile } else { Join-Path $env:USERPROFILE "keys\boomerhubb-github-app.json" }
$githubAppProblem = $null
if (-not (Test-Path $githubApp)) {
    $githubAppProblem = "No GitHub App credentials at $githubApp. Without them the app cannot read its private update channel. Copy them from the machine that has them, or make them with BoomerHubb's tools\github_app_credentials.ps1 (claude-kit library/tools/boomerhubb/boomerhubb.md)."
}
if ($githubAppProblem -and -not $DryRun) { throw $githubAppProblem }

# The update channel, asked before a version number is spent: a release the
# installed apps never hear of has reached no one. It is PRIVATE (since
# 2026-10-21) and read through the GitHub App, which must be installed on it.
# An empty one is not a problem; it gets its first commit at the mirror step.
$channelProblem = $null
$channelEmpty = $false
$channelState = Invoke-GhQuiet @("repo", "view", $channel, "--json", "isEmpty,visibility")
if (-not $channelState) {
    $channelProblem = "The update channel $channel cannot be reached with gh (does it exist, and is gh logged in to an account that can write to it?)."
}
else {
    $channelState = $channelState | ConvertFrom-Json
    $channelEmpty = [bool]$channelState.isEmpty
    if ($channelState.visibility -eq "PUBLIC") {
        Write-Warning "The update channel $channel is PUBLIC. Every releases repository is meant to be private (claude-kit library/tools/boomerhubb/boomerhubb.md)."
    }
}
if ($channelProblem -and -not $DryRun -and -not $Rehearse) { throw $channelProblem }

# The library, @byggstyrning/viewer, goes to the organisation's GitHub Packages
# registry with gh's own token, which needs the write:packages scope. Asked
# now, before a version number is spent: an app release without its library
# leaves every app that embeds the viewer a version behind.
$packageProblem = $null
if (-not $NoPackage) {
    $authStatus = (& gh auth status --hostname github.com 2>&1) -join "`n"
    if ($authStatus -notmatch "write:packages") {
        $packageProblem = "gh's token may not publish packages (no write:packages scope), so @byggstyrning/viewer could not be published. Run: gh auth refresh --hostname github.com --scopes write:packages,read:packages  - or release with -NoPackage and publish later."
    }
}
if ($packageProblem -and -not $DryRun -and -not $Rehearse) { throw $packageProblem }

# ----------------------------------------------------------------- the version

# version.txt holds the number and nothing else: x.y.z and a newline. Anything
# more is refused rather than guessed at - the csproj reads the same file, and
# the two must never disagree about what it says.
if (-not (Test-Path $versionFile)) { throw "Cannot find $versionFile - the one source of the version." }
$text = Get-Content -Raw $versionFile
$hit = [regex]::Match($text, '^\s*([0-9]+\.[0-9]+\.[0-9]+)\s*$')
if (-not $hit.Success) { throw "Cannot read a version from $versionFile - it should hold x.y.z and nothing else." }
$current = $hit.Groups[1].Value

if ($Rehearse) {
    # The version the source already has. Nothing is spent: no tag, no release.
    $next = $current
    $tag = "v$next"
}
elseif ($OnlyPublish) {
    $next = $current
    $tag = "v$next"
    $onOrigin = Invoke-Git @("ls-remote", "--tags", "origin", "refs/tags/$tag") -Quiet
    if (-not $onOrigin) {
        throw "The tag $tag is not on origin. Run without -OnlyPublish to cut $next."
    }
}
else {
    if ($Version) {
        if ($Version -notmatch '^[0-9]+\.[0-9]+\.[0-9]+$') { throw "-Version must read x.y.z, not '$Version'" }
        $next = $Version
    }
    else {
        $parts = $current.Split(".") | ForEach-Object { [int]$_ }
        switch ($Bump) {
            "major" { $next = "$($parts[0] + 1).0.0" }
            "minor" { $next = "$($parts[0]).$($parts[1] + 1).0" }
            "patch" { $next = "$($parts[0]).$($parts[1]).$($parts[2] + 1)" }
        }
    }

    # The first digit must NEVER be 0 - Microsoft Store rejects a package whose
    # first version segment is zero, however finished the code is.
    if ($next.StartsWith("0.")) { throw "'$next' starts with 0. Microsoft Store rejects that; the first release is -Version 1.0.0." }

    if ([version]$next -le [version]$current) {
        throw "'$next' is not later than the current $current. A version number only goes forwards."
    }

    $tag = "v$next"
    $existing = Invoke-Git @("tag", "--list", $tag) -Quiet
    if ($existing) { throw "The tag $tag already exists. Pick another version, or -OnlyPublish to release it." }
}

if (-not $Rehearse) {
    if (Test-ReleaseExists $tag) {
        throw "A release $tag already exists on GitHub. Delete it first (gh release delete $tag) or pick another version."
    }
    if (-not $channelProblem -and -not $channelEmpty -and (Test-ReleaseExists $tag $channel)) {
        throw "A release $tag already exists on the update channel $channel. Pick another version: what is there has been offered to installed apps."
    }
}

if ($Notes) {
    if (-not (Test-Path $Notes)) { throw "No such notes file: $Notes" }
    $Notes = (Resolve-Path $Notes).Path
}

Write-Host ""
if ($Rehearse) {
    Write-Host "  $next   (rehearsal: nothing is committed, tagged, pushed, published or shared)" -ForegroundColor Cyan
}
elseif ($OnlyPublish) {
    Write-Host "  $next   (tag $tag, already on origin)" -ForegroundColor Cyan
}
else {
    Write-Host "  $current  ->  $next   (tag $tag)" -ForegroundColor Cyan
}
Write-Host ""

if ($DryRun) {
    Write-Host "-DryRun: nothing changed. It would have:" -ForegroundColor DarkGray
    Write-Host "   run the viewer's npm ci, npm test, npm run typecheck, npm run build and npm run canary, and tools\UpdatesCheck"
    if (-not $OnlyPublish -and -not $Rehearse) {
        Write-Host "   written $next to version.txt, stamped app\Package.appxmanifest, committed, tagged $tag, pushed main and the tag"
    }
    Write-Host "   built the viewer and the unsigned package with packaging\build_msix.ps1, set aside under dist\store\"
    if ($keyProblem) {
        Write-Host "   FAILED before that: $keyProblem" -ForegroundColor Yellow
    }
    elseif ($CreateCertificate) {
        Write-Host "   created a self-signed $publisher key (valid five years) in Cert:\CurrentUser\My and signed with it via packaging\build_msix.ps1 -Sign -SkipViewer -CreateCertificate"
    }
    else {
        Write-Host "   signed with $($signer.Thumbprint) (valid to $($signer.NotAfter.ToString('yyyy-MM-dd'))) via packaging\build_msix.ps1 -Sign -SkipViewer"
    }
    Write-Host "   packed dist\Modellvisaren-$next-sidladdning.zip with packaging\make_delivery.ps1 -SkipBuild"
    Write-Host "   packed the library viewer\dist\lib as dist\byggstyrning-viewer-$next.tgz"
    Write-Host "   read both packages for an update key: neither may carry one"
    if ($githubAppProblem) { Write-Host "   FAILED before any of it: $githubAppProblem" -ForegroundColor Yellow }
    else { Write-Host "   read the signed package's Modellvisaren.dll for the GitHub App credentials (github-app.json from $githubApp)" }
    if ($SkipReleaseGate) { Write-Host "   SKIPPED the release gate (-SkipReleaseGate)" -ForegroundColor Yellow }
    elseif ($pythonProblem) { Write-Host "   FAILED before publishing: $pythonProblem" -ForegroundColor Yellow }
    elseif ($gateProblem) { Write-Host "   FAILED before publishing: $gateProblem" -ForegroundColor Yellow }
    else { Write-Host "   run the release gate over the zip and both packages, and over the library's .tgz with viewer\lib\gate-allow.txt: $($python.Label) $gate" }
    if ($Rehearse) {
        Write-Host "   stopped there (-Rehearse): nothing published, nothing copied into the shared folder"
    }
    else {
        $withNotes = if ($Notes) { " and the notes in $Notes" } else { "" }
        Write-Host "   published $tag on GitHub with the zip, the unsigned package and the library's .tgz$withNotes"
        if ($channelProblem) { Write-Host "   FAILED before any of it: $channelProblem" -ForegroundColor Yellow }
        else {
            if ($channelEmpty) { Write-Host "   put a README in $channel, which is empty - a release needs a commit to tag" }
            Write-Host "   mirrored $tag to $channel with the zip and the signed package - the in-app update channel"
        }
        if ($NoPackage) { Write-Host "   not published @byggstyrning/viewer $next (-NoPackage)" }
        elseif ($packageProblem) { Write-Host "   FAILED before any of it: $packageProblem" -ForegroundColor Yellow }
        else { Write-Host "   published @byggstyrning/viewer $next to GitHub Packages (npm publish of the .tgz)" }
        if ($NoShare) {
            Write-Host "   not copied into the shared folder (-NoShare)"
        }
        else {
            # The same default as share_release.ps1, which does the copying.
            $folder = if ($ShareFolder) { $ShareFolder }
                      elseif ($env:OneDriveCommercial) { Join-Path $env:OneDriveCommercial "Modellvisaren" }
                      else { $null }
            if (-not $folder) {
                Write-Host "   FAILED at the shared folder: no business OneDrive on this machine and no -ShareFolder (the release on GitHub would stand)" -ForegroundColor Yellow
            }
            else {
                $created = if (Test-Path -LiteralPath $folder) { "" } else { " - creating the folder first: it does not exist yet, and is shared with nobody until someone shares it" }
                Write-Host "   copied the zip into $folder as Modellvisaren-latest.zip and Modellvisaren-$next-sidladdning.zip, the newest five versioned copies kept$created"
            }
        }
    }
    exit 0
}

# ------------------------------------------------ what CI would do, before the tag

# Everything that can fail cheaply fails here, before a tag exists. A tag with no
# release behind it is what a failed build after the push leaves.
Invoke-Step "Checking the viewer (npm ci, npm test, npm run typecheck, npm run canary)" {
    # Plain JavaScript: there is no typecheck to run. The tests under
    # viewer\test\ (node --test) check the viewer's own arithmetic; the canary
    # checks (viewer\test\canary\run.mjs) check the built viewer in the
    # installed Edge, on a test IFC, for every That Open behaviour it leans on.
    # This build is thrown away: build_msix.ps1 builds the viewer again.
    Push-Location $viewerDir
    try {
        & npm ci --no-audit --no-fund
        if ($LASTEXITCODE -eq 0) { & npm test }
        if ($LASTEXITCODE -eq 0) { & npm run typecheck }
        if ($LASTEXITCODE -eq 0) { & npm run build }
        if ($LASTEXITCODE -eq 0) { & npm run canary }
    }
    finally { Pop-Location }
}

Invoke-Step "Checking the updater (tools\UpdatesCheck)" {
    # The app's own Updates.cs against made-up release JSON. Offline: a release
    # must not fail on GitHub's uptime or on the 60 open requests an hour.
    & dotnet run --project (Join-Path $root "tools\UpdatesCheck") -c Release --nologo -v q
}

# --------------------------------------------------------------- bump, tag, push

if (-not $Rehearse) {
    if (-not $OnlyPublish) {
        # The whole file is the number, so it is written whole: x.y.z and a
        # newline. No BOM: the csproj and this script both read the file, and
        # three invisible bytes in front of the number are the kind of fault
        # that only shows on the machine you do not have.
        [IO.File]::WriteAllText($versionFile, "$next`n", [Text.UTF8Encoding]::new($false))
        Invoke-Git @("add", "--", "version.txt")
    }

    # The manifest carries the same number, written by the csproj's own target so
    # that the build afterwards finds nothing left to change. With -OnlyPublish
    # the stamp is committed on its own when the committed manifest had fallen
    # behind.
    Invoke-Step "Stamping $next into app\Package.appxmanifest" {
        & dotnet msbuild $csproj -t:StampPackageVersion -nologo -v:q
    }
    # Staged first, asked afterwards: only the index knows whether the stamp
    # changed the content or merely the line endings (see Get-TreeChanges), and
    # a commit of the latter would fail with "nothing to commit".
    Invoke-Git @("add", "--", "app/Package.appxmanifest") -Quiet | Out-Null
    $manifestChanged = Invoke-Git @("diff", "--cached", "--name-only", "--", "app/Package.appxmanifest") -Quiet |
        Where-Object { $_ -and $_ -notmatch '^warning: ' }

    if (-not $OnlyPublish) {
        Invoke-Git @("commit", "-m", "chore: version $next")
        # Annotated, not lightweight: an annotated tag carries who made the release
        # and when, and that is the whole point of being able to trace a delivered
        # file back.
        Invoke-Git @("tag", "-a", $tag, "-m", "Modellvisaren $next")
        Invoke-Git @("push", "origin", "main")
        # The tag last, and as its own push: it must not exist before the commit it
        # points at is on the server.
        Invoke-Git @("push", "origin", $tag)
    }
    elseif ($manifestChanged) {
        Invoke-Git @("commit", "-m", "chore: the manifest says $next")
        Invoke-Git @("push", "origin", "main")
    }
}

# ------------------------------------------------------------------- the build

Invoke-Step "Building the viewer and the unsigned package" {
    & (Join-Path $PSScriptRoot "build_msix.ps1")
}
$unsigned = Get-ChildItem $packagesDir -Recurse -Filter "Modellvisaren_$next.0_x64.msix" -ErrorAction SilentlyContinue |
    Select-Object -First 1
if (-not $unsigned) { throw "No Modellvisaren_$next.0_x64.msix under $packagesDir after the build." }
if ((Get-AuthenticodeSignature $unsigned.FullName).Status -ne "NotSigned") {
    throw "The first package must be unsigned, but $($unsigned.Name) is signed."
}
# Set aside NOW: the signing pass below starts by deleting app\AppPackages.
New-Item -ItemType Directory -Force -Path $storeDir | Out-Null
$msix = Copy-Item $unsigned.FullName $storeDir -Force -PassThru

Invoke-Step "Building and signing $next" {
    # -SkipViewer: the viewer was built a moment ago, and building it again
    # could only make the two packages differ. What is rebuilt is the C# side
    # plus the package, so that signtool signs a package whose contents are
    # identical to the one set aside above.
    $signArgs = @{ Sign = $true; SkipViewer = $true }
    if ($CreateCertificate) { $signArgs.CreateCertificate = $true }
    & (Join-Path $PSScriptRoot "build_msix.ps1") @signArgs
}
if ($CreateCertificate) {
    # The key did not exist when it was checked at the start; the signing build
    # has just made it. From here on it is the key, checked like any other.
    $signer = Get-ChildItem Cert:\CurrentUser\My |
        Where-Object { $_.Subject -eq $publisher -and $_.HasPrivateKey } |
        Sort-Object NotAfter -Descending | Select-Object -First 1
    if (-not $signer) { throw "build_msix.ps1 -CreateCertificate finished, but Cert:\CurrentUser\My holds no $publisher key." }
}
$signed = Get-ChildItem $packagesDir -Recurse -Filter "Modellvisaren_$next.0_x64.msix" -ErrorAction SilentlyContinue |
    Select-Object -First 1
if (-not $signed) { throw "No signed Modellvisaren_$next.0_x64.msix under $packagesDir after the signing build." }
$signature = Get-AuthenticodeSignature $signed.FullName
if (-not $signature.SignerCertificate -or $signature.SignerCertificate.Thumbprint -ne $signer.Thumbprint) {
    throw "The package is signed with '$($signature.SignerCertificate.Thumbprint)', not the key checked at the start ($($signer.Thumbprint))."
}

Invoke-Step "Packing the sideload zip" {
    & (Join-Path $PSScriptRoot "make_delivery.ps1") -SkipBuild -OutputDir $distDir
}
$zip = Get-Item (Join-Path $distDir "Modellvisaren-$next-sidladdning.zip")

# The viewer as the library other apps embed, @byggstyrning/viewer: viewer\dist\lib
# as the unsigned build above made it, from the same sources as the app's
# viewer, at this version (build.mjs reads version.txt). Packed once here; the
# same .tgz is scanned, attached to the release and published.
$libraryDir = Join-Path $viewerDir "dist\lib"
$libraryPath = Join-Path $distDir "byggstyrning-viewer-$next.tgz"
Invoke-Step "Packing the library (@byggstyrning/viewer)" {
    $manifest = Get-Content -Raw (Join-Path $libraryDir "package.json") | ConvertFrom-Json
    if ($manifest.version -ne $next) {
        throw "$libraryDir is version $($manifest.version), not ${next}: the library was not built by this release."
    }
    Remove-Item $libraryPath -ErrorAction SilentlyContinue
    & npm pack $libraryDir --pack-destination $distDir
}
$library = Get-Item $libraryPath

# No package carries an update key - read off the packages themselves, before
# anything is published.
foreach ($package in @($msix, $signed)) {
    if (Test-PackageCarriesUpdateKey $package.FullName) {
        throw "$($package.Name) carries an update key (Assets\update-token.txt). Nothing was published: the app reads its channel through the GitHub App, and no personal token belongs in a package. Delete app\Assets\update-token.txt and app\bin, then -OnlyPublish."
    }
}
# ...and the signed one, the package the channel hands out, carries the GitHub
# App: without it the installed app never finds another version.
if (-not (Test-PackageCarriesGitHubApp $signed.FullName)) {
    throw "$($signed.Name) has no github-app.json resource in Modellvisaren.dll. Nothing was published: installed from it, the app could never read its private update channel. Check GitHubAppFile in app\Modellvisaren.csproj, delete app\bin and app\obj, then -OnlyPublish."
}

# The release gate: the last thing that can stop the release with nothing
# published. See -SkipReleaseGate.
if ($SkipReleaseGate) {
    Write-Warning "The release gate was skipped (-SkipReleaseGate). What is published next was not checked."
}
else {
    Invoke-Step "Release gate" {
        $env:PYTHONIOENCODING = "utf-8"
        $pythonArgs = $python.Args
        & $python.Exe @pythonArgs $gate $zip.FullName $signed.FullName $msix.FullName | ForEach-Object { Write-Host "   $_" }
        if ($LASTEXITCODE -ne 0) {
            throw "The release gate stopped the release (see above). Nothing was published. Fix the cause, then -OnlyPublish."
        }
        # The library goes only to private places, under the organisation's
        # name (its npm scope): that name, and nothing else, is allowed in it.
        & $python.Exe @pythonArgs $gate --allow (Join-Path $viewerDir "lib\gate-allow.txt") $library.FullName | ForEach-Object { Write-Host "   $_" }
        if ($LASTEXITCODE -ne 0) {
            throw "The release gate stopped the release at the library (see above). Nothing was published. Fix the cause, then -OnlyPublish."
        }
    }
}

# A build that changes a tracked file is a build that leaves the next release
# refusing to start. The stamp above is meant to be the only writer; anything
# else is worth a look, though not worth failing a finished build over.
$leftover = Get-TreeChanges
if ($leftover) {
    Write-Warning "The build changed tracked files - look before the next release:"
    $leftover | ForEach-Object { Write-Host "   $_" -ForegroundColor Yellow }
}

if ($Rehearse) {
    Write-Host ""
    Write-Host "Rehearsal of $next done. Nothing was committed, tagged, pushed, published or shared." -ForegroundColor Green
    Write-Host ("  {0}  {1:N0} MB" -f $zip.FullName, ($zip.Length / 1MB))
    Write-Host ("  {0}  {1:N0} MB  (signed with {2})" -f $signed.FullName, ($signed.Length / 1MB), $signer.Thumbprint)
    Write-Host ("  {0}  {1:N0} MB  (unsigned)" -f $msix.FullName, ($msix.Length / 1MB))
    Write-Host ("  {0}  {1:N0} MB  (the library, @byggstyrning/viewer)" -f $library.FullName, ($library.Length / 1MB))
    if ($channelProblem) { Write-Warning "A real release would have stopped at the start: $channelProblem" }
    if ($packageProblem) { Write-Warning "A real release would have stopped at the start: $packageProblem" }
    elseif ($channelEmpty) { Write-Host "  The update channel $channel is empty; the first release puts a README there before it mirrors." }
    exit 0
}

# ----------------------------------------------------------------- the release

$standard = @"
**Sideloading** - download ``Modellvisaren-$next-sidladdning.zip``, unpack the WHOLE zip and double-click ``Install.cmd``. It imports the certificate, installs the framework and installs the app, in that order, with a single UAC prompt. Admin is required once per machine. An installed app then updates itself from its update channel.

**Requirements** - Windows 10 2004 or later, x64.

The ``.msix`` beside it is unsigned and is meant for a Microsoft Store upload, not for installation.

``byggstyrning-viewer-$next.tgz`` is the model viewer as the library other apps embed, ``@byggstyrning/viewer`` $next on GitHub Packages; it is not an installer.
"@
if ($Notes) {
    $standard += "`n" + (Get-Content -Raw -Encoding UTF8 $Notes)
}
$notesFile = Join-Path ([IO.Path]::GetTempPath()) "modellvisaren-release-$next.md"
[IO.File]::WriteAllText($notesFile, $standard, (New-Object System.Text.UTF8Encoding $false))
$channelNotesFile = $null
$mirrored = $false
try {
    Invoke-Step "Publishing $tag on GitHub" {
        Invoke-Gh @("release", "create", $tag, $zip.FullName, $msix.FullName, $library.FullName,
            "--title", "Modellvisaren $next", "--notes-file", $notesFile, "--verify-tag")
    }

    # The update channel. No tag in the code repository is involved (gh creates
    # the release's own tag on the mirror's default branch). A mirror failure
    # must not sink the release - the release stands, the message says what to
    # run.
    #
    # The msix here is the SIGNED one, not the unsigned copy the org release
    # carries. The update button hands the download straight to Windows'
    # deployment service, and an unsigned package is refused with 0x800B0100.
    #
    # Notes of its own, for the same reason: the org release's notes call the
    # .msix beside them unsigned, which on this page is untrue - and this page
    # names no organisation. Nor does the library go here: it carries the
    # organisation's name, and this channel is not where apps get it.
    $channelNotesFile = Join-Path ([IO.Path]::GetTempPath()) "modellvisaren-channel-$next.md"
    $channelNotes = "The in-app update channel for Modellvisaren $next. The ``.msix`` here is the SIGNED package the app's own update button installs; the ``-sidladdning`` zip is the whole sideload delivery - unpack all of it and double-click ``Install.cmd``. Windows 10 2004 or later, x64."
    if ($Notes) { $channelNotes += "`n`n" + (Get-Content -Raw -Encoding UTF8 $Notes) }
    [IO.File]::WriteAllText($channelNotesFile, $channelNotes, (New-Object System.Text.UTF8Encoding $false))
    try {
        if ($channelEmpty) {
            Invoke-Step "Putting a README in the empty update channel" { Initialize-Channel }
        }
        Invoke-Step "Mirroring $tag to the update channel" {
            Invoke-Gh @("release", "create", $tag, $zip.FullName, $signed.FullName,
                "--repo", $channel,
                "--title", "Modellvisaren $next", "--notes-file", $channelNotesFile, "--latest")
        }
        $mirrored = $true
    }
    catch {
        Write-Host "   $($_.Exception.Message)" -ForegroundColor Yellow
        Write-Host "   The update channel did not get $tag - the in-app button will not see this version." -ForegroundColor Yellow
        Write-Host "   When fixed: gh release create $tag `"$($zip.FullName)`" `"$($signed.FullName)`" --repo $channel --title `"Modellvisaren $next`" --latest" -ForegroundColor Yellow
    }
}
finally {
    Remove-Item $notesFile -ErrorAction SilentlyContinue
    if ($channelNotesFile) { Remove-Item $channelNotesFile -ErrorAction SilentlyContinue }
}

# ---------------------------------------------------------------- the library

# @byggstyrning/viewer on the organisation's GitHub Packages registry, the very
# .tgz attached above. npm is given gh's token through a userconfig of its own
# for this one command, so no token is written anywhere that outlives it. Never
# sinks the release - it stands, and the command to run again is printed.
$published = $false
$publishHint = "npm publish `"$($library.FullName)`" --registry https://npm.pkg.github.com  (with //npm.pkg.github.com/:_authToken in your .npmrc)"
if ($NoPackage) {
    Write-Host ""
    Write-Host "@byggstyrning/viewer $next was not published (-NoPackage). Later: $publishHint" -ForegroundColor Yellow
}
else {
    $npmrc = Join-Path ([IO.Path]::GetTempPath()) "modellvisaren-publish-$next.npmrc"
    try {
        [IO.File]::WriteAllText($npmrc, "//npm.pkg.github.com/:_authToken=`${NODE_AUTH_TOKEN}`n", (New-Object System.Text.UTF8Encoding $false))
        $env:NODE_AUTH_TOKEN = (& gh auth token --hostname github.com).Trim()
        Invoke-Step "Publishing @byggstyrning/viewer $next" {
            & npm publish $library.FullName --registry https://npm.pkg.github.com --userconfig $npmrc
        }
        $published = $true
    }
    catch {
        Write-Host "   $($_.Exception.Message)" -ForegroundColor Yellow
        Write-Host "   @byggstyrning/viewer $next was not published - apps that embed the viewer stay on the previous version." -ForegroundColor Yellow
        Write-Host "   When fixed: $publishHint" -ForegroundColor Yellow
    }
    finally {
        Remove-Item Env:\NODE_AUTH_TOKEN -ErrorAction SilentlyContinue
        Remove-Item $npmrc -ErrorAction SilentlyContinue
    }
}

# ------------------------------------------------------- the BoomerHubb catalog

# BoomerHubb (VilhelmH-git/BoomerHubb) installs and updates the team's apps from
# VilhelmH-git/catalog. Point this app's entry there at the release just
# mirrored: claude-kit\tools\catalog\set_entry.py, beside the release gate,
# does it through the GitHub API. Never sinks the release - it stands, and the
# command to run again is printed.
if ($mirrored) {
    $setEntry = Join-Path (Split-Path (Split-Path (Find-ReleaseGate) -Parent) -Parent) "catalog\set_entry.py"
    $catalogArgs = @($setEntry, "--id", "modellvisaren", "--repo", $channel, "--tag", $tag)
    if ($signer) { $catalogArgs += @("--cert-thumbprint", $signer.Thumbprint) }
    $previous = $ErrorActionPreference
    $ErrorActionPreference = "Continue"
    Write-Host ""
    Write-Host "== The BoomerHubb catalog ==" -ForegroundColor Cyan
    & python @catalogArgs 2>&1 | ForEach-Object { Write-Host "   $_" }
    $catalogOk = $LASTEXITCODE -eq 0
    $ErrorActionPreference = $previous
    if (-not $catalogOk) {
        Write-Host "   The catalog was not updated - BoomerHubb keeps offering the previous version." -ForegroundColor Yellow
        Write-Host "   When fixed: python $($catalogArgs -join ' ')" -ForegroundColor Yellow
    }
}

$url = (Invoke-GhQuiet @("release", "view", $tag, "--json", "url", "--jq", ".url"))

Write-Host ""
Write-Host "$tag is published." -ForegroundColor Green
Write-Host "  $url"
Write-Host ("  {0}  {1:N0} MB" -f $zip.Name, ($zip.Length / 1MB))
Write-Host ("  {0}  {1:N0} MB  (unsigned)" -f $msix.Name, ($msix.Length / 1MB))
Write-Host ("  {0}  {1:N0} MB  (the library)" -f $library.Name, ($library.Length / 1MB))
if ($mirrored) { Write-Host "  https://github.com/$channel/releases/tag/$tag  (the update channel: the zip and the signed package)" }
if ($published) { Write-Host "  @byggstyrning/viewer $next on GitHub Packages" }

if ($CreateCertificate) {
    # Said before the shared folder, which may throw: this is the one message
    # of a first release that must not get lost.
    Write-Host ""
    Write-Host "A NEW SIGNING KEY was created: $publisher, $($signer.Thumbprint), valid to $($signer.NotAfter.ToString('yyyy-MM-dd'))." -ForegroundColor Yellow
    Write-Host "Every later release must be signed with it. Export it with its private key now and keep the .pfx somewhere safe:" -ForegroundColor Yellow
    Write-Host "  Export-PfxCertificate -Cert Cert:\CurrentUser\My\$($signer.Thumbprint) -FilePath Modellvisaren-signing.pfx -Password (Read-Host -AsSecureString 'pfx password')" -ForegroundColor Yellow
}

# ----------------------------------------------------------- the shared folder

if ($NoShare) {
    Write-Host ""
    Write-Host "Not copied into the shared folder (-NoShare). Later: .\packaging\share_release.ps1 -Zip `"$($zip.FullName)`"" -ForegroundColor Yellow
}
else {
    # After GitHub, never before: the folder is a copy of what is published, and
    # a colleague must never hold a version that has no release behind it. If
    # this step fails the release still stands, and the message says what to
    # run once the folder is reachable again.
    try {
        Invoke-Step "Copying into the shared folder" {
            $shareArgs = @{ Zip = $zip.FullName }
            if ($ShareFolder) { $shareArgs.TargetFolder = $ShareFolder }
            & (Join-Path $PSScriptRoot "share_release.ps1") @shareArgs
        }
    }
    catch {
        throw "$tag is published on GitHub, but the copy into the shared folder failed: $($_.Exception.Message)`nWhen that is fixed: .\packaging\share_release.ps1 -Zip `"$($zip.FullName)`""
    }
}

Write-Host ""
Write-Host "This machine still runs whatever it had installed. To install or update it like a recipient, unpack the zip and run Install.cmd; the signed package is also at"
Write-Host "  $($signed.FullName)"
