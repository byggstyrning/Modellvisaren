<#
.SYNOPSIS
    Builds Modellvisaren into an MSIX package.

.DESCRIPTION
    Adapted from Koordinatverktyget's packaging/build_msix.ps1, by way of
    Taggverktyget's. The app is SINGLE-PROJECT MSIX: the manifest lives in
    the project (app/Package.appxmanifest) and `dotnet build` produces
    the package directly. There is no engine: the model is drawn and read by the
    JavaScript viewer (viewer/, That Open + web-ifc) in a WebView2, and that
    viewer is the one thing besides the C# that has to be built. This script
    does what MSBuild does not do by itself:

      0. Closes processes left behind by an earlier build, clears
         app\AppPackages\
      1. esbuild builds the model viewer into app\Assets\viewer\ (npm ci,
         npm run build in viewer\)
      2. dotnet build (Release) produces the .msix under app\AppPackages\
      3. The package is opened and read: the viewer must be in it
         (Assets/viewer/index.html), and no model, drawing, workbook or
         table may be
      4. signtool signs (only with -Sign)

    The version is read from version.txt at the repository root (x.y.z and a
    newline) and stamped into the manifest by the csproj's
    StampPackageVersion target, which reads the same file. The package and
    the exe can therefore never show different numbers.

    FRAMEWORK-DEPENDENT: the package declares Microsoft.WindowsAppRuntime.1.8;
    sideloading installs it from AppPackages\...\Dependencies\x64\ first.
    make_delivery.ps1 packs the zip a recipient installs from.

    THE SIGNING KEY. -Sign signs with the CN=Modellvisaren certificate (with
    its private key) in Cert:\CurrentUser\My, the newest one if there are
    several. The first signed package fixes the key every later update must
    be signed with, and every recipient trusts that one certificate as admin,
    once. So a build never makes a key as a side effect: with none in the
    store, -Sign stops and says so, and -CreateCertificate is the explicit
    way to make the first one (self-signed, valid five years) - which
    new_release.ps1 -CreateCertificate passes on for the very first release.
    On a second machine the key is IMPORTED as a .pfx, never created
    (Export-PfxCertificate on the machine that has it, Import-PfxCertificate
    into Cert:\CurrentUser\My here). The public half is exported to
    packaging\Modellvisaren.cer and copied next to the package; it travels in
    the sideload zip.

.PARAMETER Sign
    Sign the package for sideloading.

.PARAMETER CreateCertificate
    With -Sign: create the self-signed CN=Modellvisaren certificate in
    Cert:\CurrentUser\My when the store holds none. Does nothing when one is
    already there.

.PARAMETER SkipViewer
    Do not build the viewer: what lies in app\Assets\viewer\ is packaged. With
    nothing there the build stops - a package without the viewer shows no
    model.

.EXAMPLE
    .\packaging\build_msix.ps1
    .\packaging\build_msix.ps1 -SkipViewer
    .\packaging\build_msix.ps1 -Sign
    .\packaging\build_msix.ps1 -Sign -CreateCertificate
#>
[CmdletBinding()]
param(
    [switch]$Sign,
    [switch]$CreateCertificate,
    [switch]$SkipViewer,
    [string]$PublisherCN = "CN=Modellvisaren"
)

$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
$packagesDir = Join-Path $root "app\AppPackages"
$viewerOut = Join-Path $root "app\Assets\viewer"
$versionFile = Join-Path $root "version.txt"

function Invoke-Native {
    <#
      PowerShell 5.1 turns stderr from an external program into a terminating
      error under ErrorActionPreference Stop, even on exit code 0. npm, dotnet
      and signtool all write ordinary information to stderr; only the exit
      code counts. With -OnlyProblems the lines carrying a diagnostic code are
      kept (a build may be quiet about what went well, never about what
      creaked); on failure everything is printed.
    #>
    param([string]$Exe, [string[]]$Arguments, [string]$What, [switch]$OnlyProblems)
    $previous = $ErrorActionPreference
    $ErrorActionPreference = "Continue"
    try {
        if ($OnlyProblems) {
            $output = & $Exe @Arguments 2>&1
            if ($LASTEXITCODE -ne 0) {
                $output | ForEach-Object { Write-Host "   $_" }
                throw "$What failed (exit code $LASTEXITCODE)"
            }
            $problems = @($output | Where-Object { "$_" -match '(?i):\s+(warning|error)\s' } |
                ForEach-Object { "$_".Trim() } | Select-Object -Unique)
            if ($problems.Count -gt 0) {
                $problems | ForEach-Object { Write-Host "   $_" -ForegroundColor Yellow }
                Write-Host ("   {0} unique warning/error lines" -f $problems.Count) -ForegroundColor Yellow
            }
            else {
                Write-Host "   no warnings" -ForegroundColor DarkGray
            }
        }
        else {
            & $Exe @Arguments 2>&1 | ForEach-Object { Write-Host "   $_" }
            if ($LASTEXITCODE -ne 0) { throw "$What failed (exit code $LASTEXITCODE)" }
        }
    }
    finally { $ErrorActionPreference = $previous }
}

function Find-SdkTool([string]$name) {
    foreach ($base in @("${env:ProgramFiles(x86)}\Windows Kits\10\bin", "$env:ProgramFiles\Windows Kits\10\bin")) {
        if (-not (Test-Path $base)) { continue }
        $found = Get-ChildItem $base -Directory -ErrorAction SilentlyContinue |
            Sort-Object Name -Descending |
            ForEach-Object { Join-Path $_.FullName "x64\$name" } |
            Where-Object { Test-Path $_ } |
            Select-Object -First 1
        if ($found) { return $found }
    }
    return $null
}

function Find-SigningKey {
    # The same choice new_release.ps1 makes, so the two can never disagree
    # about which key signs: the publisher's certificate that HAS its private
    # key, the one valid longest if there are several.
    Get-ChildItem Cert:\CurrentUser\My |
        Where-Object { $_.Subject -eq $PublisherCN -and $_.HasPrivateKey } |
        Sort-Object NotAfter -Descending | Select-Object -First 1
}

function Test-PackageContents([string]$package) {
    <#
      An .msix is a zip. Read off the package itself rather than assumed from
      the build: the csproj packs everything under app\Assets\, so a file
      dropped there rides along - and models, drawings and workbooks are
      client data. The viewer must be there: without it the app opens a
      window with no model in it.
    #>
    Add-Type -AssemblyName System.IO.Compression.FileSystem
    $archive = [IO.Compression.ZipFile]::OpenRead($package)
    try { $names = @($archive.Entries | ForEach-Object { [uri]::UnescapeDataString($_.FullName) -replace '\\', '/' }) }
    finally { $archive.Dispose() }

    if ($names -notcontains "Assets/viewer/index.html") {
        throw "The package has no Assets\viewer\index.html - the model viewer is missing. Build again without -SkipViewer."
    }
    $data = @($names | Where-Object { $_ -match '(?i)\.(ifc|ifczip|rvt|dwg|pdf|xlsx|csv|e57|las|laz|mvpc)$' })
    if ($data.Count -gt 0) {
        $data | ForEach-Object { Write-Host "   $_" -ForegroundColor Red }
        throw "The package carries $($data.Count) model, scan, drawing, workbook or table file(s), listed above. Nothing of a project belongs in a package - find where they came from (app\Assets\ is packed whole) and build again."
    }
    $viewerCount = @($names | Where-Object { $_ -like "Assets/viewer/*" }).Count
    Write-Host ("   {0} files: Assets\viewer\ {1}, no project files" -f $names.Count, $viewerCount) -ForegroundColor DarkGray
}

# Fail before anything is deleted or built, not after.
$cert = $null
$signtool = $null
if ($CreateCertificate -and -not $Sign) { throw "-CreateCertificate only means something with -Sign." }
if ($Sign) {
    $signtool = Find-SdkTool "signtool.exe"
    if (-not $signtool) { throw "signtool.exe is missing. Run: winget install Microsoft.WindowsSDK.10.0.26100" }
    $cert = Find-SigningKey
    if (-not $cert -and -not $CreateCertificate) {
        throw "No signing key: Cert:\CurrentUser\My holds no $PublisherCN certificate with a private key. If the app has been released before, import the key (.pfx) from the machine that released it: Import-PfxCertificate -FilePath <file>.pfx -CertStoreLocation Cert:\CurrentUser\My. If this is the very first signed build, run again with -Sign -CreateCertificate."
    }
}
if ($SkipViewer -and -not (Test-Path (Join-Path $viewerOut "index.html"))) {
    throw "-SkipViewer, but there is no viewer in $viewerOut to reuse. Run without -SkipViewer."
}

if (-not (Test-Path $versionFile)) { throw "Cannot find $versionFile - the one source of the version." }
$versionHit = [regex]::Match((Get-Content -Raw $versionFile), '^\s*([0-9]+\.[0-9]+\.[0-9]+)\s*$')
if (-not $versionHit.Success) { throw "Cannot read a version from $versionFile - it should hold x.y.z and nothing else." }
$version = $versionHit.Groups[1].Value

Write-Host "== 0. Cleaning up the previous build ==" -ForegroundColor Cyan
# A process left behind locks its DLLs; the failure then shows up as
# "Access denied" in the middle of the build, far from the cause. Only
# processes running out of this repository's BUILD OUTPUT are closed: they are
# the only ones that lock what the build writes. The installed app runs from
# WindowsApps and locks nothing here, and closing it by name would take down
# whatever the user has open in it (claude-kit, build-kills-own-host.md).
$buildOutputs = @((Join-Path $root "app\"), (Join-Path $root "dist\"))
Get-Process -Name "Modellvisaren" -ErrorAction SilentlyContinue |
    Where-Object {
        $path = $_.Path
        $path -and ($buildOutputs | Where-Object { $path.StartsWith($_, [StringComparison]::OrdinalIgnoreCase) })
    } |
    ForEach-Object {
        Write-Host "   closing Modellvisaren, PID $($_.Id)"
        Stop-Process -Id $_.Id -Force
        Start-Sleep -Milliseconds 700
    }
if (Test-Path $packagesDir) { Remove-Item $packagesDir -Recurse -Force -ErrorAction SilentlyContinue }

if ($SkipViewer) {
    Write-Host "== 1. Viewer: skipping, reusing $viewerOut ==" -ForegroundColor DarkGray
}
else {
    Write-Host "== 1. Building the model viewer ==" -ForegroundColor Cyan
    $npm = (Get-Command npm -ErrorAction SilentlyContinue).Source
    if (-not $npm) { throw "npm is missing. Install Node, or pass -SkipViewer to package the viewer already in $viewerOut." }
    # npm ci, not npm install: the lock file pins exactly which That Open,
    # three.js and web-ifc ship in the package.
    Push-Location (Join-Path $root "viewer")
    try {
        Invoke-Native $npm @("ci", "--no-audit", "--no-fund") "npm ci"
        Invoke-Native $npm @("run", "build") "npm run build"
    }
    finally { Pop-Location }
    if (-not (Test-Path (Join-Path $viewerOut "index.html"))) { throw "The build produced no viewer in $viewerOut" }
}

# No personal update key ever goes into a package: the app reads its private
# channel through the GitHub App (app\Services\GitHubApp.cs, embedded by the
# csproj; claude-kit library/tools/boomerhubb/boomerhubb.md). Whatever lies in Assets is packed, so
# a stray copy is removed, and new_release.ps1 refuses a package that has one.
$staleKey = Join-Path $root "app\Assets\update-token.txt"
if (Test-Path $staleKey) {
    Remove-Item $staleKey -Force
    Write-Host "   removed an update key left in Assets" -ForegroundColor DarkGray
}

Write-Host "== 2. Building the app and the package ==" -ForegroundColor Cyan
$dotnet = (Get-Command dotnet -ErrorAction SilentlyContinue).Source
if (-not $dotnet) { throw "dotnet was not found. Run: winget install Microsoft.DotNet.SDK.10" }
Invoke-Native $dotnet @(
    "build", (Join-Path $root "app\Modellvisaren.csproj"),
    "-c", "Release", "-p:Platform=x64", "-p:GenerateAppxPackageOnBuild=true", "--nologo"
) "dotnet build" -OnlyProblems

$msix = Get-ChildItem $packagesDir -Recurse -Filter "Modellvisaren_*.msix" -ErrorAction SilentlyContinue | Select-Object -First 1
if (-not $msix) { throw "The build produced no .msix under $packagesDir" }
if ($msix.Name -ne "Modellvisaren_$version.0_x64.msix") {
    throw "The package is named $($msix.Name), the source says version $version."
}
Write-Host ("   {0}  {1:N1} MB" -f $msix.Name, ($msix.Length / 1MB)) -ForegroundColor Green

$dependency = Get-ChildItem $packagesDir -Recurse -Filter "Microsoft.WindowsAppRuntime.*.msix" -ErrorAction SilentlyContinue |
    Where-Object { $_.FullName -match '\\x64\\' } | Select-Object -First 1

Write-Host "== 3. Reading the package ==" -ForegroundColor Cyan
Test-PackageContents $msix.FullName

if (-not $Sign) {
    Write-Host @"

Done. The package is UNSIGNED.
  $($msix.FullName)

  An unsigned package installs on no machine. For sideloading, run again with
  -Sign; for a finished delivery, .\packaging\make_delivery.ps1.
"@
    exit 0
}

Write-Host "== 4. Signing ==" -ForegroundColor Cyan
if (-not $cert) {
    # Only reached with -CreateCertificate (checked before step 0). Five years,
    # not New-SelfSignedCertificate's one: when this certificate expires, every
    # recipient has to trust a new one as admin, and nothing is gained by
    # making that an annual event.
    Write-Host "   creating a self-signed certificate for $PublisherCN"
    $cert = New-SelfSignedCertificate -Type Custom -Subject $PublisherCN `
        -KeyUsage DigitalSignature -FriendlyName "Modellvisaren sideload" `
        -CertStoreLocation "Cert:\CurrentUser\My" `
        -NotAfter (Get-Date).AddYears(5) `
        -TextExtension @("2.5.29.37={text}1.3.6.1.5.5.7.3.3", "2.5.29.19={text}")
}
Write-Host "   key: $($cert.Thumbprint) (valid to $($cert.NotAfter.ToString('yyyy-MM-dd')))"
Invoke-Native $signtool @("sign", "/fd", "SHA256", "/sha1", $cert.Thumbprint, $msix.FullName) "signtool"

# The public half, exported to packaging\ (gitignored: *.cer). Step 0 deletes
# the whole of AppPackages on every build, so a certificate that lived only
# there would be gone after a rebuild without -Sign. The copy next to the
# package is what make_delivery.ps1 picks up for the zip.
$cerPath = Join-Path $PSScriptRoot "Modellvisaren.cer"
Export-Certificate -Cert $cert -FilePath $cerPath | Out-Null
$cerCopy = Join-Path $msix.DirectoryName "Modellvisaren.cer"
Copy-Item $cerPath $cerCopy -Force

Write-Host @"

Done and signed.
  Package     : $($msix.FullName)
  Framework   : $(if ($dependency) { $dependency.FullName } else { "(not found)" })
  Certificate : $cerPath
                $cerCopy (copy next to the package)

Nothing was installed. To install it on this or any other machine, pack the
delivery and run its Install.cmd:
  .\packaging\make_delivery.ps1 -SkipBuild
"@ -ForegroundColor Green
