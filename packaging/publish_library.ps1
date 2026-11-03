<#
.SYNOPSIS
    Publishes the viewer library, @byggstyrning/viewer, as a git tag in this
    repository: viewer-v<version>.

.DESCRIPTION
    Apps install the library straight from git (viewer\lib\README.md):

      npm install "git+https://github.com/byggstyrning/Modellvisaren.git#viewer-v1.0.12"

    so the tag has to point at a commit whose ROOT is the package: package.json,
    index.js, assets\ and the rest of the .tgz the release built and scanned.
    This script makes that commit from the .tgz itself - unpacked, never rebuilt,
    so what is tagged is byte for byte what the release gate passed - with no
    parent and no branch: it shares nothing with the app's history and is
    reached through its tag only. A .gitattributes of "* -text" goes in with it,
    so no checkout anywhere converts line endings in the bundle.

    It is not GitHub Packages: private packages on the organisation are refused
    for billing (docs\BESLUT.md 18). A tag needs nothing but the push access the
    release already has, and an app reads it with the same git access it clones
    with.

    new_release.ps1 runs it after publishing the release. Run it by hand to
    publish a release's library again, from the .tgz attached to the release.

.PARAMETER Tgz
    The library as npm pack made it: dist\byggstyrning-viewer-<version>.tgz.

.PARAMETER DryRun
    Makes the commit and says what it would tag and push; tags and pushes nothing.

.EXAMPLE
    .\packaging\publish_library.ps1 -Tgz .\dist\byggstyrning-viewer-1.0.12.tgz
#>
[CmdletBinding()]
param(
    [Parameter(Mandatory = $true)][string]$Tgz,
    [switch]$DryRun
)

$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
$gitDir = Join-Path $root ".git"

function Invoke-GitHere {
    # git writes progress to stderr, which Windows PowerShell turns into errors
    # under Stop even on exit code 0: the exit code is what counts.
    $previous = $ErrorActionPreference
    $ErrorActionPreference = "Continue"
    try {
        $out = & git @args 2>&1
        if ($LASTEXITCODE -ne 0) { throw "git $($args -join ' ') failed (exit code $LASTEXITCODE): $out" }
        return ($out | Where-Object { $_ -is [string] })
    }
    finally { $ErrorActionPreference = $previous }
}

$Tgz = (Resolve-Path $Tgz).Path
$work = Join-Path ([IO.Path]::GetTempPath()) ("byggstyrning-viewer-" + [guid]::NewGuid().ToString("N"))
New-Item -ItemType Directory -Path $work | Out-Null
try {
    # Windows' own tar (bsdtar) reads the .tgz npm pack makes; it lands in package\.
    # By its full path: Git's tar, first on PATH under Git Bash, takes C:\ for a remote host.
    & (Join-Path $env:SystemRoot "System32\tar.exe") -xzf $Tgz -C $work
    if ($LASTEXITCODE -ne 0) { throw "tar could not unpack $Tgz." }
    $package = Join-Path $work "package"
    $manifest = Get-Content -Raw (Join-Path $package "package.json") | ConvertFrom-Json
    if ($manifest.name -ne "@byggstyrning/viewer") { throw "$Tgz is $($manifest.name), not @byggstyrning/viewer." }
    $version = $manifest.version
    $tag = "viewer-v$version"

    if (Invoke-GitHere -C $root ls-remote --tags origin "refs/tags/$tag") {
        throw "$tag is already on origin. A published version is never replaced: apps pinned to it would change under them."
    }
    $source = Invoke-GitHere -C $root rev-parse --verify --quiet "refs/tags/v$version^{commit}"
    if (-not $source) { throw "There is no tag v$version here: the library is published for a released version only." }

    [IO.File]::WriteAllText((Join-Path $package ".gitattributes"), "* -text`n", (New-Object System.Text.UTF8Encoding $false))

    # A throwaway index, so neither the app's index nor its working tree is
    # touched. core.autocrlf off: the blobs are the files as packed.
    $env:GIT_INDEX_FILE = Join-Path $work "index"
    try {
        Invoke-GitHere --git-dir $gitDir --work-tree $package -C $package -c core.autocrlf=false -c core.safecrlf=false add --all --force . | Out-Null
        $tree = Invoke-GitHere --git-dir $gitDir write-tree
    }
    finally { Remove-Item Env:\GIT_INDEX_FILE -ErrorAction SilentlyContinue }

    $message = "@byggstyrning/viewer $version`n`nThe viewer library as Modellvisaren v$version built it ($source), unpacked from $(Split-Path -Leaf $Tgz)."
    $commit = Invoke-GitHere -C $root commit-tree $tree -m $message
    $files = @(Invoke-GitHere -C $root ls-tree -r --name-only $commit)
    Write-Host "  $tag -> $commit ($($files.Count) files, from v$version $source)"

    if ($DryRun) {
        Write-Host "  -DryRun: not tagged, not pushed. The commit is unreachable and goes with git's next gc." -ForegroundColor DarkGray
        return
    }
    Invoke-GitHere -C $root tag -a $tag $commit -m "@byggstyrning/viewer $version" | Out-Null
    Invoke-GitHere -C $root push origin "refs/tags/$tag" | Out-Null
    Write-Host "  pushed $tag. Apps install it with:" -ForegroundColor Green
    Write-Host "    npm install `"git+https://github.com/byggstyrning/Modellvisaren.git#$tag`""
}
finally {
    Remove-Item -Recurse -Force $work -ErrorAction SilentlyContinue
}
