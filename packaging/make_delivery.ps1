<#
.SYNOPSIS
    Packs a FINISHED delivery to send to a recipient - a single zip.

.DESCRIPTION
    Adapted from Koordinatverktyget's packaging/make_delivery.ps1, by way of
    Taggverktyget's.

    `build_msix.ps1 -Sign` leaves behind a folder shaped by Visual Studio: the
    package, the framework for four architectures, the certificate, and Visual
    Studio's own `Install.ps1` with its 17 language resources. That folder can be
    sent, but it is not ready to be received:

      * `Install.ps1` does only TWO of the three steps. The certificate import -
        the step that requires admin, and without which Windows refuses to
        install - is left for the recipient to work out.
      * Three of the four framework packages are for architectures the package
        is not built for.
      * Nothing states what the app requires.

    This delivery is instead: the app, the framework for x64, the certificate,
    ONE script that does all three steps with a single UAC prompt, and a README.

        dist\Modellvisaren-<version>-sidladdning.zip

    The contents of `packaging\delivery\` are handwritten and under version
    control - the script copies them, it does not generate them.

.PARAMETER SkipBuild
    Reuse a finished build under app\AppPackages. Without the switch everything
    is rebuilt and re-signed, so the delivery can never contain old code.

.PARAMETER OutputDir
    Where the zip file ends up. Default: dist\.

.EXAMPLE
    .\packaging\make_delivery.ps1
    .\packaging\make_delivery.ps1 -SkipBuild
#>
[CmdletBinding()]
param(
    [switch]$SkipBuild,
    [string]$OutputDir
)

$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
$packagesDir = Join-Path $root "app\AppPackages"
$sourceDir = Join-Path $PSScriptRoot "delivery"
if (-not $OutputDir) { $OutputDir = Join-Path $root "dist" }

# ---------------------------------------------------------------------- build

if ($SkipBuild) {
    Write-Host "== Build: skipping ==" -ForegroundColor DarkGray
}
else {
    Write-Host "== Building and signing ==" -ForegroundColor Cyan
    & (Join-Path $PSScriptRoot "build_msix.ps1") -Sign
    if ($LASTEXITCODE -ne 0) { throw "build_msix.ps1 failed (exit code $LASTEXITCODE)" }
}

# -------------------------------------------------------------------- version

# version.txt at the repository root: x.y.z and a newline, the one source the
# csproj and the release script read too.
$versionFile = Join-Path $root "version.txt"
if (-not (Test-Path $versionFile)) { throw "Cannot find $versionFile - the one source of the version." }
$version = [regex]::Match((Get-Content -Raw $versionFile), '^\s*([0-9]+\.[0-9]+\.[0-9]+)\s*$').Groups[1].Value
if (-not $version) { throw "Cannot read a version from $versionFile - it should hold x.y.z and nothing else." }
$name = "Modellvisaren-$version-sidladdning"

# The package of THIS version, by its exact name: with -SkipBuild, a package
# left from before a version bump must not be zipped under the new number.
$msix = Get-ChildItem $packagesDir -Recurse -Filter "Modellvisaren_$version.0_x64.msix" -ErrorAction SilentlyContinue |
    Select-Object -First 1
if (-not $msix) { throw "Cannot find Modellvisaren_$version.0_x64.msix under $packagesDir. Run without -SkipBuild." }

# An UNSIGNED .msix can be installed on exactly zero recipient machines. That is
# the whole point of the delivery, so it is checked here rather than discovered
# at the recipient.
#
# The status is not asked to be "Valid": that word means the chain ends in a
# root THIS machine trusts, and a self-signed certificate is trusted only where
# Install.cmd has been run - which a machine that merely builds has no reason
# to have done. What is asked is that the package is signed, that it has not
# been changed since (HashMismatch), and - below - that it is signed with the
# very certificate that travels beside it.
$signature = Get-AuthenticodeSignature $msix.FullName
if ($signature.Status -notin @("Valid", "UnknownError") -or -not $signature.SignerCertificate) {
    throw "The package is not signed, or has changed since it was signed (status: $($signature.Status)). Run again without -SkipBuild."
}
if ($signature.SignerCertificate.NotAfter -lt (Get-Date)) {
    throw "The package is signed with a certificate that expired $($signature.SignerCertificate.NotAfter.ToString('yyyy-MM-dd')). Windows will not install it."
}

$cer = Get-ChildItem $packagesDir -Recurse -Filter "*.cer" -ErrorAction SilentlyContinue | Select-Object -First 1
if (-not $cer) { $cer = Get-Item (Join-Path $PSScriptRoot "Modellvisaren.cer") -ErrorAction SilentlyContinue }
if (-not $cer) { throw "Cannot find a certificate to send along." }

# The certificate in the delivery MUST be the one the package is actually signed
# with. A re-signed package next to an old .cer gives the recipient an error that
# sounds like every other error ("could not be installed") and takes an evening
# to track down.
$signerThumbprint = $signature.SignerCertificate.Thumbprint
$cerThumbprint = (New-Object Security.Cryptography.X509Certificates.X509Certificate2 $cer.FullName).Thumbprint
if ($signerThumbprint -ne $cerThumbprint) {
    throw "The certificate ($cerThumbprint) is not the one the package was signed with ($signerThumbprint)."
}

$runtime = Get-ChildItem $packagesDir -Recurse -Filter "Microsoft.WindowsAppRuntime.*.msix" -ErrorAction SilentlyContinue |
    Where-Object { $_.FullName -match '\\x64\\' } | Select-Object -First 1
if (-not $runtime) { throw "Cannot find the x64 framework under $packagesDir." }

Write-Host "== Assembling the delivery ==" -ForegroundColor Cyan

$staging = Join-Path ([IO.Path]::GetTempPath()) ("modellvisaren-delivery-" + [guid]::NewGuid().ToString("N").Substring(0, 8))
$stage = Join-Path $staging $name
New-Item -ItemType Directory -Force -Path (Join-Path $stage "Dependencies\x64") | Out-Null

try {
    Copy-Item $msix.FullName $stage
    Copy-Item $cer.FullName (Join-Path $stage "Modellvisaren.cer")
    Copy-Item $runtime.FullName (Join-Path $stage "Dependencies\x64")
    Get-ChildItem $sourceDir -File | ForEach-Object { Copy-Item $_.FullName $stage }

    foreach ($required in @("Install.cmd", "Install.ps1", "README.txt")) {
        if (-not (Test-Path (Join-Path $stage $required))) {
            throw "$required is missing from $sourceDir - the delivery would be unusable."
        }
    }

    New-Item -ItemType Directory -Force -Path $OutputDir | Out-Null
    $zip = Join-Path $OutputDir "$name.zip"
    if (Test-Path $zip) { Remove-Item $zip -Force }
    Compress-Archive -Path $stage -DestinationPath $zip -CompressionLevel Optimal
}
finally {
    Remove-Item $staging -Recurse -Force -ErrorAction SilentlyContinue
}

$zipItem = Get-Item $zip
Write-Host ""
Write-Host "  $($zipItem.FullName)" -ForegroundColor Green
Write-Host ("  {0:N0} MB" -f ($zipItem.Length / 1MB)) -ForegroundColor Green
Write-Host ""
Write-Host @"
Contents (the recipient's files are in ENGLISH - the delivery leaves the house):
  Modellvisaren_$($version).0_x64.msix        the app, signed with $signerThumbprint
  Dependencies\x64\...WindowsAppRuntime...    the framework
  Modellvisaren.cer                           the certificate
  Install.cmd                                 what the recipient double-clicks
  Install.ps1                                 does all three steps
  README.txt                                  requirements and troubleshooting

The file is too large for e-mail. Put it on OneDrive/Teams and share the link.

The recipient: unpack the WHOLE zip file, double-click Install.cmd, answer yes to
the UAC prompt. The certificate requires admin once per machine - there is no way
around that with a self-signed package.
"@
