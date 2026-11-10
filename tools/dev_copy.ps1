<#
.SYNOPSIS
    Registers the Debug build as a second app, "Modellvisaren (dev)", beside the installed release.

.DESCRIPTION
    On a machine that has a release of Modellvisaren installed, the Debug layout cannot be registered:
    Windows refuses a loose registration over a packaged install (0x80073CFB, "An unpackaged version
    cannot replace this"), and removing the release first throws away its data. So the Debug layout is
    copied to dist\dev-copy\ and registered under an identity of its own, Modellvisaren.Dev. It
    installs side by side: its own Start-menu entry, its own LocalState (settings, the frag cache, the
    page's state), and the release is not touched and need not be closed.

    Run it again after a change: it builds, closes the copy if it runs, syncs the files and registers
    the copy when it is not registered yet. An unchanged manifest needs no new registration.

    The copy declares no file type: it does not offer itself for .ifc files beside the release.

    Needs developer mode (Settings, System, For developers). Remove the copy with -Remove.

.PARAMETER SkipBuild
    Do not build: what lies in the Debug layout is copied. (Build the viewer first when it changed:
    npm run build in viewer\.)

.PARAMETER Start
    Start the copy afterwards.

.PARAMETER Remove
    Unregister the copy and delete dist\dev-copy\. Its data goes with it.

.EXAMPLE
    .\tools\dev_copy.ps1 -Start
#>
[CmdletBinding()]
param(
    [switch]$SkipBuild,
    [switch]$Start,
    [switch]$Remove
)

Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"

$repo = Split-Path -Parent $PSScriptRoot
$project = Join-Path $repo "app\Modellvisaren.csproj"
$copy = Join-Path $repo "dist\dev-copy"
$name = "Modellvisaren.Dev"

function Stop-Copy {
    Get-Process Modellvisaren -ErrorAction SilentlyContinue |
        Where-Object { $_.Path -and $_.Path.StartsWith($copy, [StringComparison]::OrdinalIgnoreCase) } |
        Stop-Process -Force -Confirm:$false
    Start-Sleep -Milliseconds 800
}

if ($Remove) {
    Stop-Copy
    Get-AppxPackage $name | Remove-AppxPackage
    if (Test-Path $copy) { Remove-Item $copy -Recurse -Force -Confirm:$false }
    Write-Host "removed $name"
    return
}

if (-not $SkipBuild) {
    Push-Location (Join-Path $repo "viewer")
    try {
        & npm run build | Out-Null
        if ($LASTEXITCODE -ne 0) { throw "the viewer did not build (npm run build in viewer\)" }
    } finally {
        Pop-Location
    }
    & dotnet build $project -c Debug -p:Platform=x64 -nologo -v q | Select-Object -Last 3
    if ($LASTEXITCODE -ne 0) { throw "the app did not build" }
}

$layout = Get-ChildItem (Join-Path $repo "app\bin\x64\Debug") -Recurse -Filter AppxManifest.xml -ErrorAction SilentlyContinue |
    Sort-Object LastWriteTime -Descending | Select-Object -First 1
if (-not $layout) { throw "no Debug layout under app\bin\x64\Debug: build first" }

Stop-Copy
& robocopy $layout.DirectoryName $copy /MIR /NFL /NDL /NJH /NJS /NP /R:2 /W:1 | Out-Null
if ($LASTEXITCODE -ge 8) { throw "copying the layout failed (robocopy $LASTEXITCODE)" }
$global:LASTEXITCODE = 0

# The copy's own identity and name. Everything else is the build's.
$manifestPath = Join-Path $copy "AppxManifest.xml"
[xml]$manifest = Get-Content $manifestPath -Encoding utf8
$manifest.Package.Identity.Name = $name
$manifest.Package.Properties.DisplayName = "Modellvisaren (dev)"
$application = $manifest.Package.Applications.Application
$application.VisualElements.DisplayName = "Modellvisaren (dev)"
$extensions = $application.SelectSingleNode("*[local-name()='Extensions']")
if ($extensions) { [void]$application.RemoveChild($extensions) }
$manifest.Save($manifestPath)

$registered = Get-AppxPackage $name
if (-not $registered) {
    Add-AppxPackage -Register $manifestPath
    $registered = Get-AppxPackage $name
}
Write-Host "$($registered.Name) $($registered.Version)  ($($registered.PackageFamilyName))  from $copy"

if ($Start) {
    Start-Process "shell:AppsFolder\$($registered.PackageFamilyName)!App"
}
