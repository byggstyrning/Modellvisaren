<#
.SYNOPSIS
    Installs Modellvisaren on this machine. Run Install.cmd instead.

.DESCRIPTION
    Modellvisaren opens IFC models and shows the properties of the element
    you click. It is one app: the model view runs inside it, and nothing
    else is installed beside it but the framework below.

    This script does all three steps sideloading requires, in the order that
    matters:

      1. Trusts the certificate the package is signed with (needs admin, once
         per machine)
      2. Installs the Microsoft.WindowsAppRuntime framework
      3. Installs the app itself

    Step 1 is the whole reason this script needs admin. Windows will not install
    a package whose signature it does not recognise, and this certificate is
    self-signed - there is no authority Windows already trusts. A purchased code
    signing certificate or the Microsoft Store removes the step; nothing else
    does.

    All three steps run from here, so nothing has to be typed into an elevated
    terminal first.

    An older installed version is updated in place, and keeps its settings. The
    SAME or a newer installed version has to be removed first (Windows refuses
    to lay a package over one with the same version number), and that removal
    takes the app's data folder with it - so the folder is set aside and put
    back around it.
#>
[CmdletBinding()]
param(
    # Set by the relaunch below. Stops an endless chain of UAC prompts if the
    # elevation somehow does not grant admin.
    [switch]$Elevated,

    # Run without the "press Enter" stops. Forwarded across the elevation so an
    # unattended run does not leave an invisible window waiting for a keypress.
    [switch]$NoPause,

    # Where the elevated run reports its verdict back to the one that started it.
    # See the handshake in the elevation section.
    [string]$ResultPath
)

$ErrorActionPreference = "Stop"
$here = Split-Path -Parent $PSCommandPath
$quiet = $NoPause -or $env:MODELLVISAREN_NO_PAUSE

# Backstop. Expected failures go through Stop-With; anything that gets past the
# try/catch blocks lands here, so the script can never end quietly on an empty
# screen.
trap {
    Write-Host ""
    Write-Host "  UNEXPECTED ERROR: $($_.Exception.Message)" -ForegroundColor Red
    Write-Host ""
    if (-not ($NoPause -or $env:MODELLVISAREN_NO_PAUSE)) { Read-Host "  Press Enter to close" | Out-Null }
    exit 1
}

function Say([string]$text, [string]$color = "Gray") { Write-Host $text -ForegroundColor $color }

function Stop-With([string]$text) {
    # The elevated run reports its verdict through the file, not through its exit
    # code - see the handshake below. That is also what puts the message on the
    # screen the user is actually looking at: the elevated window is a second
    # console, and without this the reason would be written only there.
    if ($ResultPath) {
        try { Set-Content -LiteralPath $ResultPath -Value "FAIL $text" -Encoding UTF8 -Force } catch { }
    }
    Say ""
    Say "  ERROR: $text" Red
    Say ""
    # The elevated window stops here so the message can be read. Without -NoPause
    # it never closes on its own, which is why no log file is needed to carry the
    # reason back out of it.
    if (-not $quiet) { Read-Host "  Press Enter to close" | Out-Null }
    exit 1
}

Say ""
Say "  Modellvisaren - installation" Cyan
Say "  ----------------------------" Cyan
Say ""

# ------------------------------------------------------------- prerequisites

# x64 only. The package is built for x64.
if ($env:PROCESSOR_ARCHITECTURE -notin @("AMD64", "x86")) {
    Stop-With "This machine is $env:PROCESSOR_ARCHITECTURE. The package is built for x64."
}

# Windows 10 2004 (build 19041) is the floor for Windows App SDK 1.8.
$build = [int](Get-ItemProperty "HKLM:\SOFTWARE\Microsoft\Windows NT\CurrentVersion").CurrentBuildNumber
if ($build -lt 19041) {
    Stop-With "Windows is too old (build $build). Requires at least build 19041, that is Windows 10 version 2004."
}

# ------------------------------------------------------------- find the parts

# BEFORE the elevation, deliberately. Running from inside the zip viewer, or
# extracting only the .msix, is the mistake a recipient actually makes - and if
# the check sat after the elevation they would get a UAC prompt first and the
# explanation second, in a window that closes on exit. A question the user has
# to answer should never come before the answer we already have.

$msix = Get-ChildItem $here -Filter "Modellvisaren_*.msix" -File | Select-Object -First 1
if (-not $msix) { Stop-With "No Modellvisaren_*.msix found next to this script. Did you extract the WHOLE zip file?" }

$cer = Get-ChildItem $here -Filter "*.cer" -File | Select-Object -First 1
if (-not $cer) { Stop-With "No certificate (*.cer) found next to this script. Did you extract the WHOLE zip file?" }

$runtime = Get-ChildItem (Join-Path $here "Dependencies") -Recurse -Filter "Microsoft.WindowsAppRuntime.*.msix" -File -ErrorAction SilentlyContinue |
    Select-Object -First 1
if (-not $runtime) { Stop-With "The framework was not found under Dependencies\. Did you extract the WHOLE zip file?" }

# ----------------------------------------------------------- elevate to admin

$identity = [Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()
$isAdmin = $identity.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)

if (-not $isAdmin) {
    if ($Elevated) {
        Stop-With "Could not obtain administrator rights. Right-click Install.cmd and choose 'Run as administrator'."
    }
    Say "  Windows will ask for administrator rights." Yellow
    Say "  That is to trust the certificate the app is signed with - once per machine." DarkGray
    Say ""
    $arguments = @(
        "-NoProfile", "-ExecutionPolicy", "Bypass",
        "-File", "`"$PSCommandPath`"", "-Elevated"
    )
    # Forwarded explicitly rather than left to the environment: an elevated
    # process is created by the AppInfo service, and inheriting the caller's
    # environment across that boundary is not something to rely on.
    if ($quiet) { $arguments += "-NoPause" }

    # The handshake. The elevated run writes its verdict to this file, and the
    # absence of the file is itself the answer.
    #
    # Neither obvious signal can be trusted. An elevated window that never
    # started can still return a process object with exit code 0, and checking
    # "is the app installed" afterwards passes on a machine where it already
    # was - a green light for a step that never ran. A file only the elevated
    # run can write has neither failure mode.
    $resultFile = Join-Path $env:TEMP ("modellvisaren-install-" + [guid]::NewGuid().ToString("N").Substring(0, 8) + ".txt")
    Remove-Item -LiteralPath $resultFile -Force -ErrorAction SilentlyContinue
    $arguments += @("-ResultPath", "`"$resultFile`"")

    $process = $null
    try {
        $process = Start-Process powershell.exe -ArgumentList $arguments -Verb RunAs -PassThru -Wait
    }
    catch {
        Stop-With "Could not start the elevated step: $($_.Exception.Message) - without admin the certificate cannot be trusted, and Windows then refuses to install the app."
    }

    # A declined UAC prompt leaves `$process` unset, and `exit $process.ExitCode`
    # on an unset variable is `exit $null` - which is exit code ZERO, a failure
    # that reports success. Both ways out are closed here.
    if (-not $process) {
        Stop-With "The administrator prompt was not accepted, so nothing was installed. Answer Yes on the Windows prompt, or right-click Install.cmd and choose 'Run as administrator'."
    }

    $verdict = $null
    if (Test-Path -LiteralPath $resultFile) {
        $verdict = (Get-Content -LiteralPath $resultFile -Raw).Trim()
        Remove-Item -LiteralPath $resultFile -Force -ErrorAction SilentlyContinue
    }

    if (-not $verdict) {
        Stop-With "The elevated step never ran, so nothing was installed. If an administrator prompt appeared, it was not accepted - run Install.cmd again and answer Yes. If no prompt appeared at all, right-click Install.cmd and choose 'Run as administrator'."
    }
    if ($verdict -notmatch '^OK') {
        Stop-With ($verdict -replace '^FAIL\s*', '')
    }

    Say ""
    Say "  $($verdict -replace '^OK\s*', '')" Green
    Say ""
    exit 0
}

# ------------------------------------------------------------ unblock files

# A downloaded zip is marked with the Mark of the Web, and the mark follows every
# file extracted from it. PowerShell refuses to run a marked .ps1, and
# Add-AppxPackage can object to a marked .msix. It surfaces as a permission error
# far from the cause, so the mark is removed first.
Get-ChildItem $here -Recurse -File | Unblock-File -ErrorAction SilentlyContinue

# ---------------------------------------------------- 1. trust the certificate

Say "  [1/3] Trusting the certificate" Cyan
$thumbprint = (New-Object Security.Cryptography.X509Certificates.X509Certificate2 $cer.FullName).Thumbprint
if (Get-ChildItem Cert:\LocalMachine\Root | Where-Object { $_.Thumbprint -eq $thumbprint }) {
    Say "        already trusted" DarkGray
}
else {
    try {
        Import-Certificate -FilePath $cer.FullName -CertStoreLocation Cert:\LocalMachine\Root | Out-Null
        Say "        imported" Green
    }
    catch {
        Stop-With "The certificate could not be imported: $($_.Exception.Message)"
    }
}

# ------------------------------------------------------------- 2. framework

Say "  [2/3] Installing the framework (Windows App SDK)" Cyan
try {
    Add-AppxPackage -Path $runtime.FullName -ErrorAction Stop
    Say "        installed" Green
}
catch {
    $message = "$($_.Exception.Message)"
    if ($message -match "0x80073D06") {
        # The machine already has a NEWER version. The package requires 1.8 as a
        # minimum, and a higher version satisfies that - so this is not an error.
        Say "        a newer version was already present" DarkGray
    }
    elseif ($message -match "0x80073D02") {
        Stop-With "The framework is in use by an app running right now. Close open apps and run again. Windows said: $message"
    }
    else {
        Stop-With "The framework could not be installed: $message"
    }
}

# ------------------------------------------------------------------- 3. app

Say "  [3/3] Installing Modellvisaren" Cyan

# The version this package carries, from its file name
# (Modellvisaren_1.2.3.0_x64.msix) - the name the build gives it.
$incoming = $null
$nameHit = [regex]::Match($msix.Name, '_([0-9]+\.[0-9]+\.[0-9]+\.[0-9]+)_')
if ($nameHit.Success) { $incoming = [version]$nameHit.Groups[1].Value }

# An OLDER installed version is simply updated: Windows lays the new package
# over it and the settings and the data folder stay where they are.
#
# The SAME version with different content, or a newer one, cannot be laid over -
# Windows answers 0x80073CFB or 0x80073D06. The installed one has to go first,
# and that removal takes the data folder with it. Aside before, back after: the
# whole of LocalState except the WebView2 cache the model view keeps there
# (EBWebView), which is large, rebuilt on the next start and may be held open.
$existing = Get-AppxPackage -Name "Modellvisaren" -ErrorAction SilentlyContinue
$stash = $null
if ($existing -and (-not $incoming -or [version]$existing.Version -ge $incoming)) {
    Say "        version $($existing.Version) is already installed - replacing it" DarkGray
    $before = Join-Path $env:LOCALAPPDATA "Packages\$($existing.PackageFamilyName)\LocalState"
    $keep = @(Get-ChildItem $before -Force -ErrorAction SilentlyContinue | Where-Object { $_.Name -ne "EBWebView" })
    if ($keep.Count -gt 0) {
        $stash = Join-Path ([IO.Path]::GetTempPath()) ("modellvisaren-localstate-" + [guid]::NewGuid().ToString("N").Substring(0, 8))
        New-Item -ItemType Directory -Force -Path $stash | Out-Null
        try {
            $keep | ForEach-Object { Copy-Item -LiteralPath $_.FullName -Destination $stash -Recurse -Force }
            Say "        the app's data folder set aside" DarkGray
        }
        catch { Stop-With "The app's data folder could not be set aside (is the app running? close it and run again): $($_.Exception.Message)" }
    }
    try { $existing | Remove-AppxPackage -ErrorAction Stop }
    catch { Stop-With "The installed version could not be removed: $($_.Exception.Message)" }
}
elseif ($existing) {
    Say "        version $($existing.Version) is installed - updating it" DarkGray
}

try {
    # -ForceApplicationShutdown: an update over a RUNNING app is otherwise
    # refused with 0x80073D02.
    Add-AppxPackage -Path $msix.FullName -ForceApplicationShutdown -ErrorAction Stop
}
catch {
    if ($stash) {
        Say ""
        Say "        The app's data folder is still in: $stash" Yellow
    }
    Stop-With "The app could not be installed: $($_.Exception.Message)"
}

$installed = Get-AppxPackage -Name "Modellvisaren"
if (-not $installed) { Stop-With "Windows reported no error, but the app is not installed." }
if ($stash) {
    $after = Join-Path $env:LOCALAPPDATA "Packages\$($installed.PackageFamilyName)\LocalState"
    New-Item -ItemType Directory -Force -Path $after | Out-Null
    Copy-Item (Join-Path $stash "*") $after -Recurse -Force
    Remove-Item $stash -Recurse -Force -ErrorAction SilentlyContinue
    Say "        the app's data folder restored" DarkGray
}
Say "        done - version $($installed.Version)" Green

Say ""
Say "  Installed. Search for 'Modellvisaren' in the Start menu." Green
Say ""

# The receipt. Only this run - the elevated one, having actually installed - can
# write it, which is what makes it worth anything to the run waiting outside.
if ($ResultPath) {
    try {
        Set-Content -LiteralPath $ResultPath -Encoding UTF8 -Force `
            -Value "OK Installed and verified: Modellvisaren $($installed.Version)"
    } catch { }
}

if (-not $quiet) {
    $answer = Read-Host "  Start the app now? (Y/n)"
    if ($answer -notmatch '^[nN]') {
        Start-Process "shell:AppsFolder\$($installed.PackageFamilyName)!App"
    }
}
