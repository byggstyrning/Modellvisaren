<#
.SYNOPSIS
    Puts a release's sideload zip into the shared folder - the OneDrive folder
    colleagues open - under its own name and under the fixed name
    Modellvisaren-latest.zip.

.DESCRIPTION
    Ported from Koordinatverktyget's packaging/share_release.ps1, and ON by
    default, the same as there: new_release.ps1 calls it as soon as the
    release is published on GitHub, unless it is given -NoShare. Installed
    apps update themselves from the private update channel (read through
    the GitHub App); this folder is how
    a colleague without a GitHub login gets the zip for a first install. Run
    on its own, it fills the folder from what GitHub already holds.

    The default folder is $env:OneDriveCommercial\Modellvisaren. It is created
    on first use, and a folder created that way is shared with nobody until
    someone shares it in OneDrive - until then the copy reaches no colleague.

    What ends up in the folder:

      Modellvisaren-latest.zip               the fixed name, overwritten every release
      Modellvisaren-1.0.3-sidladdning.zip    the archive copy; the newest five are kept

    Colleagues bookmark the first, and the link never changes. The versioned
    copy beside it is what you go back to when somebody reports a fault in an
    older version - by then the fixed name has been overwritten. Older copies
    are deleted as the tail moves on; GitHub keeps every release. Files in the
    folder that are not a versioned zip or the fixed name are never touched.

    The folder is one the OneDrive client syncs, so the client does the
    uploading. Nothing here talks to SharePoint, nothing polls and nothing
    runs in the background: the file is written once, by the machine that has
    it.

    The zip is staged under TEMP and MOVED into place, so the sync client sees
    a finished file appear rather than one growing under the name colleagues
    have bookmarked. The size is checked after the move: a copy that came out
    short would otherwise sit there looking complete and unpack to nothing at
    a colleague's desk.

.PARAMETER Zip
    The sideload zip to share, dist\Modellvisaren-<version>-sidladdning.zip.
    Without it, the newest release's zip is downloaded from GitHub (gh must be
    logged in) - how a folder is filled from a machine that did not cut the
    release, or after this step failed once.

.PARAMETER TargetFolder
    The shared folder. Default: Modellvisaren under the business OneDrive
    root, $env:OneDriveCommercial\Modellvisaren. The OneDrive client sets the
    variable on every machine the account is signed in on. The folder is
    created when it does not exist - and is then shared with nobody until
    somebody shares it.

.PARAMETER StableName
    The fixed name. Default Modellvisaren-latest.zip.

.PARAMETER KeepVersions
    How many versioned copies to keep beside the fixed name. Default 5.

.PARAMETER Force
    Write even when the folder already holds this exact file.

.EXAMPLE
    .\packaging\share_release.ps1
    .\packaging\share_release.ps1 -Zip dist\Modellvisaren-1.0.3-sidladdning.zip
    .\packaging\share_release.ps1 -TargetFolder "D:\Delat\Modellvisaren"
#>
[CmdletBinding()]
param(
    [string]$Zip,
    [string]$TargetFolder,
    [string]$StableName = "Modellvisaren-latest.zip",
    [ValidateRange(1, 100)]
    [int]$KeepVersions = 5,
    [switch]$Force
)

$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
# Anchored and versioned: only the sideload zip belongs in the folder. The
# unsigned .msix beside it on the release installs on no machine at all.
$pattern = '^Modellvisaren-([0-9]+\.[0-9]+\.[0-9]+)-sidladdning\.zip$'

# ------------------------------------------------------------------ the folder

if (-not $TargetFolder) {
    if ([string]::IsNullOrWhiteSpace($env:OneDriveCommercial)) {
        throw "No business OneDrive is signed in on this machine (OneDriveCommercial is not set). Pass -TargetFolder to say where the shared folder is."
    }
    $TargetFolder = Join-Path $env:OneDriveCommercial "Modellvisaren"
}
if (-not (Test-Path -LiteralPath $TargetFolder)) {
    New-Item -ItemType Directory -Force -Path $TargetFolder | Out-Null
    Write-Host "Created $TargetFolder - it is shared with nobody until someone shares it in OneDrive." -ForegroundColor Yellow
}
$TargetFolder = (Resolve-Path -LiteralPath $TargetFolder).Path

if (-not (Get-Process OneDrive -ErrorAction SilentlyContinue)) {
    # A warning and not an error: the file is written either way, and the client
    # uploads it when it next starts. But nobody else sees it until then, which
    # is worth one line now rather than a question next week.
    Write-Warning "OneDrive is not running. The file is written, but it reaches nobody until the client starts."
}

# -------------------------------------------------------------------- helpers

function Invoke-Gh {
    <#
      From where this script lies, not the current directory: gh reads the
      repository off the folder it is run in. PowerShell 5.1 turns a native
      program's stderr into errors; all that is decided here is the exit code.
    #>
    param([string[]]$Arguments)
    Push-Location $root
    $previous = $ErrorActionPreference
    $ErrorActionPreference = "Continue"
    try {
        $output = & gh @Arguments 2>&1 | ForEach-Object { "$_" }
        if ($LASTEXITCODE -ne 0) { throw "gh $($Arguments -join ' ') failed: $($output -join ' ')" }
        return $output
    }
    finally {
        $ErrorActionPreference = $previous
        Pop-Location
    }
}

function Test-InPlace {
    <#
      Both files, by SIZE and not by name alone. A copy that failed halfway has
      the right name and the wrong contents, and "it is already there" would be
      the wrong answer forever. The fixed name is checked on its own: replaced
      or deleted by hand, the versioned copy would still say all is well and the
      bookmark would stay broken.
    #>
    param([string]$Name, [long]$Size)
    foreach ($leaf in @($Name, $StableName)) {
        $path = Join-Path $TargetFolder $leaf
        if (-not (Test-Path -LiteralPath $path)) { return $false }
        if ((Get-Item -LiteralPath $path).Length -ne $Size) { return $false }
    }
    return $true
}

function Remove-OldVersions {
    <#
      Keeps the newest -KeepVersions versioned copies and deletes the rest.
      Matched by pattern and sorted as a VERSION, not as text: as text, 1.0.10
      comes before 1.0.9 and the newest build is the one deleted. Deleting here
      deletes for everybody sharing the folder, which is the intention - what
      is kept is a short tail, not an archive. GitHub keeps every release.
    #>
    $copies = Get-ChildItem -LiteralPath $TargetFolder -File |
        ForEach-Object {
            $hit = [regex]::Match($_.Name, $pattern)
            if ($hit.Success) {
                [PSCustomObject]@{ File = $_; Version = [version]$hit.Groups[1].Value }
            }
        } |
        Sort-Object Version -Descending

    foreach ($old in @($copies | Select-Object -Skip $KeepVersions)) {
        try {
            Remove-Item -LiteralPath $old.File.FullName -Force
            Write-Host "   removed the old copy $($old.File.Name)" -ForegroundColor DarkGray
        }
        catch {
            # Tidying is not worth failing a release over. The file that matters
            # is already in place; this one is a copy somebody may have open.
            Write-Warning "Could not remove $($old.File.Name): $($_.Exception.Message)"
        }
    }
}

$staging = Join-Path ([IO.Path]::GetTempPath()) ("modellvisaren-share-" + [guid]::NewGuid().ToString("N").Substring(0, 8))

function Publish-File {
    <#
      Staged under TEMP, then MOVED. On the same volume a move is a rename, and
      the finished file appears in the synced folder in one step - the client
      never uploads a half-written file under a name somebody has bookmarked.
      (Across volumes Move-Item copies and the guarantee is weaker; TEMP and
      OneDrive normally share C:.)
    #>
    param([string]$Source, [string]$Destination, [long]$Expected)
    $staged = Join-Path $staging ([IO.Path]::GetRandomFileName())
    Copy-Item -LiteralPath $Source -Destination $staged
    for ($attempt = 1; ; $attempt++) {
        try {
            if (Test-Path -LiteralPath $Destination) { Remove-Item -LiteralPath $Destination -Force }
            Move-Item -LiteralPath $staged -Destination $Destination
            break
        }
        catch {
            # The sync client holds a file open for a moment while it scans or
            # uploads it. Three tries two seconds apart cover that; anything
            # longer is a real problem and is reported as one.
            if ($attempt -ge 3) { throw "Cannot replace $Destination after $attempt attempts: $($_.Exception.Message)" }
            Start-Sleep -Seconds 2
        }
    }
    $written = Get-Item -LiteralPath $Destination
    if ($written.Length -ne $Expected) {
        throw "$($written.Name) is $($written.Length) bytes in the folder, the zip is $Expected. Not the same file."
    }
    Write-Host "   $($written.Name)" -ForegroundColor Green
}

# --------------------------------------------------------------------- the zip

if ($Zip) {
    $source = Get-Item -LiteralPath $Zip
    if ($source.Name -notmatch $pattern) {
        throw "$($source.Name) is not a Modellvisaren-<version>-sidladdning.zip. Only the sideload zip goes in the shared folder."
    }
    $name = $source.Name
    $size = $source.Length
    $label = $name
}
else {
    if (-not (Get-Command gh -ErrorAction SilentlyContinue)) {
        throw "gh (GitHub CLI) is missing, and without -Zip the file comes from the newest release. winget install GitHub.cli, then gh auth login."
    }
    $json = Invoke-Gh @("release", "view", "--json", "tagName,assets")
    $release = ($json -join "`n") | ConvertFrom-Json
    $asset = $release.assets | Where-Object { $_.name -match $pattern } | Select-Object -First 1
    if (-not $asset) { throw "The release $($release.tagName) has no Modellvisaren-<version>-sidladdning.zip." }
    $name = $asset.name
    $size = [long]$asset.size
    $label = "$($release.tagName) ($name)"
}

if (-not $Force -and (Test-InPlace $name $size)) {
    Write-Host "$label is already in $TargetFolder, as $StableName too. Nothing to do." -ForegroundColor DarkGray
    Remove-OldVersions
    exit 0
}

New-Item -ItemType Directory -Force -Path $staging | Out-Null
try {
    if (-not $Zip) {
        Write-Host ("Downloading {0} from the release {1} ({2:N0} MB)" -f $name, $release.tagName, ($size / 1MB))
        Invoke-Gh @("release", "download", $release.tagName, "--pattern", $name, "--dir", $staging, "--clobber") | Out-Null
        $source = Get-Item -LiteralPath (Join-Path $staging $name)
        if ($source.Length -ne $size) {
            throw "The downloaded file is $($source.Length) bytes, the release says $size. Not the same file."
        }
    }

    Write-Host "Writing to $TargetFolder"
    foreach ($leaf in @($name, $StableName)) {
        Publish-File -Source $source.FullName -Destination (Join-Path $TargetFolder $leaf) -Expected $size
    }
    # After the write, never before: the new copy counts towards the tail, and
    # pruning first would keep one too many and then delete it next time.
    Remove-OldVersions
}
finally {
    Remove-Item -LiteralPath $staging -Recurse -Force -ErrorAction SilentlyContinue
}

Write-Host ""
Write-Host "Shared. The folder now holds:" -ForegroundColor Green
Get-ChildItem -LiteralPath $TargetFolder -File |
    Where-Object { $_.Name -eq $StableName -or $_.Name -match $pattern } |
    Sort-Object Name |
    ForEach-Object { Write-Host ("   {0,-46} {1,6:N0} MB   {2:yyyy-MM-dd HH:mm}" -f $_.Name, ($_.Length / 1MB), $_.LastWriteTime) }
