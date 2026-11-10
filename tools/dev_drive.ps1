<#
.SYNOPSIS
    Drives the dev copy (tools\dev_copy.ps1) without the mouse, the keyboard or the foreground.

.DESCRIPTION
    Dot-source it, then call its functions:

        . .\tools\dev_drive.ps1
        Start-Mv                        # starts "Modellvisaren (dev)", on the second monitor when there is one
        Select-Mv NavSheet              # the Ritning tab (AutomationIds are in the XAML)
        Switch-Mv PaneModel             # a ToggleButton
        Choose-Mv SheetChoice SheetChoiceModel
        Invoke-Mv CloseSheet            # a Button
        Save-MvWindow C:\somewhere\window.png

    The native controls are driven through UI Automation, which needs no focus: the person at the
    machine keeps the mouse and the keyboard, and the window can lie behind theirs. Save-MvWindow
    captures the copy's OWN window with PrintWindow (full content, so the WebView2's page is in it),
    whatever covers it, and nothing of any other window.

    What it cannot do: reach INTO the page. The managed UI Automation client sees the WebView2 as one
    element, not the page's controls. The page's own choices are preset instead (its state file,
    LocalState\state\sheet.json, written by a process started in the package: Invoke-CommandInDesktopPackage),
    and so are the files the Ritning tab opens (LocalSettings SheetPagePdfs and SheetPageIfcs, written by a
    small .NET exe run the same way; PowerShell cannot write a package's LocalSettings).

    Windows PowerShell 5.1.
#>

Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes, System.Windows.Forms, System.Drawing
if (-not ('Mv.Native' -as [type])) {
    Add-Type -Namespace Mv -Name Native -MemberDefinition @'
[System.Runtime.InteropServices.DllImport("user32.dll")] public static extern bool SetWindowPos(System.IntPtr hwnd, System.IntPtr after, int x, int y, int cx, int cy, uint flags);
[System.Runtime.InteropServices.DllImport("user32.dll")] public static extern bool PrintWindow(System.IntPtr hwnd, System.IntPtr hdc, uint flags);
[System.Runtime.InteropServices.DllImport("user32.dll")] public static extern bool GetWindowRect(System.IntPtr hwnd, out RECT rect);
[System.Runtime.InteropServices.StructLayout(System.Runtime.InteropServices.LayoutKind.Sequential)] public struct RECT { public int Left, Top, Right, Bottom; }
'@
}

$script:MvCopy = Join-Path (Split-Path -Parent $PSScriptRoot) "dist\dev-copy"
$script:MvElement = [System.Windows.Automation.AutomationElement]
$script:MvScope = [System.Windows.Automation.TreeScope]

function Get-MvProcess {
    Get-Process Modellvisaren -ErrorAction SilentlyContinue |
        Where-Object { $_.Path -and $_.Path.StartsWith($MvCopy, [StringComparison]::OrdinalIgnoreCase) } |
        Select-Object -First 1
}

# Starts the copy and lays its window over the second monitor's work area (the first when there is
# only one), WITHOUT activating it: whoever is at the machine keeps the foreground.
function Start-Mv {
    $family = (Get-AppxPackage Modellvisaren.Dev).PackageFamilyName
    if (-not $family) { throw "the dev copy is not registered: .\tools\dev_copy.ps1" }
    Start-Process "shell:AppsFolder\$family!App"
    $process = $null
    for ($i = 0; $i -lt 200; $i++) {
        $process = Get-MvProcess
        if ($process -and $process.MainWindowHandle -ne [IntPtr]::Zero) { break }
        Start-Sleep -Milliseconds 50
    }
    if (-not $process) { throw "the dev copy did not start" }
    $screens = [System.Windows.Forms.Screen]::AllScreens
    $screen = $screens | Where-Object { -not $_.Primary } | Select-Object -First 1
    if (-not $screen) { $screen = $screens[0] }
    $area = $screen.WorkingArea
    # 0x0014 = SWP_NOZORDER | SWP_NOACTIVATE
    [Mv.Native]::SetWindowPos($process.MainWindowHandle, [IntPtr]::Zero, $area.X, $area.Y, $area.Width, $area.Height, 0x0014) | Out-Null
    "started $($process.Id) '$($process.MainWindowTitle)' at $($area.X),$($area.Y) $($area.Width)x$($area.Height)"
}

function Stop-Mv { Get-MvProcess | Stop-Process -Force -Confirm:$false }

function Find-Mv([string]$id) {
    $process = Get-MvProcess
    if (-not $process) { throw "the dev copy is not running" }
    $condition = New-Object System.Windows.Automation.PropertyCondition($MvElement::AutomationIdProperty, $id)
    $found = $MvElement::FromHandle($process.MainWindowHandle).FindFirst($MvScope::Descendants, $condition)
    if (-not $found) {
        # An open ComboBox's list is a window of its own, beside the app's.
        $mine = New-Object System.Windows.Automation.PropertyCondition($MvElement::ProcessIdProperty, $process.Id)
        foreach ($window in $MvElement::RootElement.FindAll($MvScope::Children, $mine)) {
            $found = $window.FindFirst($MvScope::Descendants, $condition)
            if ($found) { break }
        }
    }
    if (-not $found) { throw "no element '$id'" }
    $found
}

function Select-Mv([string]$id) { (Find-Mv $id).GetCurrentPattern([System.Windows.Automation.SelectionItemPattern]::Pattern).Select() }
function Invoke-Mv([string]$id) { (Find-Mv $id).GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern).Invoke() }
function Get-MvName([string]$id) { (Find-Mv $id).Current.Name }
function Get-MvEnabled([string]$id) { (Find-Mv $id).Current.IsEnabled }
function Get-MvToggle([string]$id) { "$((Find-Mv $id).GetCurrentPattern([System.Windows.Automation.TogglePattern]::Pattern).Current.ToggleState)" }

function Switch-Mv([string]$id) {
    $pattern = (Find-Mv $id).GetCurrentPattern([System.Windows.Automation.TogglePattern]::Pattern)
    $pattern.Toggle()
    Start-Sleep -Milliseconds 300
    "$id -> $($pattern.Current.ToggleState)"
}

function Get-MvSelection([string]$comboId) {
    $selection = (Find-Mv $comboId).GetCurrentPattern([System.Windows.Automation.SelectionPattern]::Pattern).Current.GetSelection()
    ($selection | ForEach-Object { $_.Current.Name }) -join ", "
}

# Chooses an item of a ComboBox by the ITEM's AutomationId: opens the list, waits for the item (the
# list opens in its own time, and its items do not exist before), selects it, closes the list.
function Choose-Mv([string]$comboId, [string]$itemId) {
    $expand = (Find-Mv $comboId).GetCurrentPattern([System.Windows.Automation.ExpandCollapsePattern]::Pattern)
    $expand.Expand()
    try {
        $item = $null
        for ($i = 0; $i -lt 20 -and -not $item; $i++) {
            Start-Sleep -Milliseconds 250
            try { $item = Find-Mv $itemId } catch { $item = $null }
        }
        if (-not $item) { throw "no item '$itemId' in '$comboId'" }
        $item.GetCurrentPattern([System.Windows.Automation.SelectionItemPattern]::Pattern).Select()
    } finally {
        Start-Sleep -Milliseconds 300
        try { $expand.Collapse() } catch { }
    }
    Start-Sleep -Milliseconds 300
    "chosen: $(Get-MvSelection $comboId)"
}

# The copy's own window to a PNG, wherever it lies and whatever covers it.
function Save-MvWindow([string]$path, [double]$scale = 0.5) {
    $handle = (Get-MvProcess).MainWindowHandle
    $rect = New-Object Mv.Native+RECT
    [Mv.Native]::GetWindowRect($handle, [ref]$rect) | Out-Null
    $width = $rect.Right - $rect.Left
    $height = $rect.Bottom - $rect.Top
    $bitmap = New-Object System.Drawing.Bitmap $width, $height
    $graphics = [System.Drawing.Graphics]::FromImage($bitmap)
    $hdc = $graphics.GetHdc()
    # 2 = PW_RENDERFULLCONTENT: what the compositor draws, the WebView2's page with it.
    $printed = [Mv.Native]::PrintWindow($handle, $hdc, 2)
    $graphics.ReleaseHdc($hdc)
    $small = New-Object System.Drawing.Bitmap $bitmap, ([int]($width * $scale)), ([int]($height * $scale))
    $small.Save($path)
    $graphics.Dispose(); $bitmap.Dispose(); $small.Dispose()
    "$path ($width x $height, printed: $printed)"
}
