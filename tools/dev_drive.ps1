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

    UI Automation does not reach INTO the page: the managed client sees the WebView2 as one element,
    not the page's controls. The page is driven through the DevTools protocol instead, which a Debug
    build listens for on the port Set-MvPagePort names (before Start-Mv):

        Set-MvPagePort 9339
        Start-Mv
        Select-Mv NavSheet
        Invoke-Mv OpenSheetModel; Complete-MvFileDialog C:\models\a.ifc      # the app's own file dialog
        node viewer\tools\dev-page.mjs select .sp-class IFCDOOR              # the page, from outside
        node viewer\tools\dev-page.mjs select .sp-export xlsx; Complete-MvFileDialog C:\out\doors.xlsx
        node viewer\tools\dev-page.mjs select .sp-export mall; Get-MvFileDialogName   # the name the app suggests

    Complete-MvFileDialog answers the open or save dialog the copy has up, and Get-MvFileDialogName reads
    what stands in its file name box (the name the app suggests, before it is answered): both with window
    messages to the dialog's own controls.

    Windows PowerShell 5.1.
#>

Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes, System.Windows.Forms, System.Drawing
if (-not ('Mv.Native' -as [type])) {
    Add-Type -Namespace Mv -Name Native -MemberDefinition @'
[System.Runtime.InteropServices.DllImport("user32.dll")] public static extern bool SetWindowPos(System.IntPtr hwnd, System.IntPtr after, int x, int y, int cx, int cy, uint flags);
[System.Runtime.InteropServices.DllImport("user32.dll")] public static extern bool PrintWindow(System.IntPtr hwnd, System.IntPtr hdc, uint flags);
[System.Runtime.InteropServices.DllImport("user32.dll")] public static extern bool GetWindowRect(System.IntPtr hwnd, out RECT rect);
[System.Runtime.InteropServices.DllImport("user32.dll")] public static extern System.IntPtr GetWindow(System.IntPtr hwnd, uint command);
public delegate bool EnumProc(System.IntPtr hwnd, System.IntPtr lparam);
[System.Runtime.InteropServices.DllImport("user32.dll")] public static extern bool EnumWindows(EnumProc callback, System.IntPtr lparam);
[System.Runtime.InteropServices.DllImport("user32.dll")] public static extern bool IsWindowVisible(System.IntPtr hwnd);
[System.Runtime.InteropServices.DllImport("user32.dll", CharSet = System.Runtime.InteropServices.CharSet.Unicode)] public static extern int GetClassName(System.IntPtr hwnd, System.Text.StringBuilder text, int max);
[System.Runtime.InteropServices.DllImport("user32.dll", CharSet = System.Runtime.InteropServices.CharSet.Unicode)] public static extern int GetWindowText(System.IntPtr hwnd, System.Text.StringBuilder text, int max);
[System.Runtime.InteropServices.DllImport("user32.dll")] public static extern bool EnumChildWindows(System.IntPtr parent, EnumProc callback, System.IntPtr lparam);
[System.Runtime.InteropServices.DllImport("user32.dll")] public static extern int GetDlgCtrlID(System.IntPtr hwnd);
[System.Runtime.InteropServices.DllImport("user32.dll")] public static extern System.IntPtr GetDlgItem(System.IntPtr dialog, int id);
[System.Runtime.InteropServices.DllImport("user32.dll", CharSet = System.Runtime.InteropServices.CharSet.Unicode)] public static extern System.IntPtr SendMessage(System.IntPtr hwnd, uint message, System.IntPtr wparam, string lparam);
[System.Runtime.InteropServices.DllImport("user32.dll")] public static extern bool PostMessage(System.IntPtr hwnd, uint message, System.IntPtr wparam, System.IntPtr lparam);
[System.Runtime.InteropServices.DllImport("user32.dll", CharSet = System.Runtime.InteropServices.CharSet.Unicode, EntryPoint = "SendMessageW")] public static extern System.IntPtr ReadText(System.IntPtr hwnd, uint message, System.IntPtr size, System.Text.StringBuilder text);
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

# The port a Debug build's browser listens on for the DevTools protocol (127.0.0.1 only), which is how
# the PAGE is driven: viewer\tools\dev-page.mjs. Written into the copy's LocalState, read when the copy
# starts (Views\ModelViewer.xaml.cs, Debug only), so set it before Start-Mv. 0 takes it away.
function Set-MvPagePort([int]$port = 9339) {
    $family = (Get-AppxPackage Modellvisaren.Dev).PackageFamilyName
    if (-not $family) { throw "the dev copy is not registered: .\tools\dev_copy.ps1" }
    $state = Join-Path $env:LOCALAPPDATA "Packages\$family\LocalState"
    $file = Join-Path $state "devtools-port.txt"
    if ($port -le 0) {
        if (Test-Path $file) { Remove-Item $file -Confirm:$false }
        return "the page port is off"
    }
    New-Item -ItemType Directory -Force $state | Out-Null
    Set-Content -Path $file -Value $port -Encoding ascii
    "the copy's pages listen on 127.0.0.1:$port from its next start"
}

# The file dialog the copy has up (Open IFC, Open sheet, the page's export): its window handle, or
# zero. A dialog of the copy's alone: the one whose OWNER is the copy's window, whatever other
# dialogs are open on the machine (the installed release's too). It is another process's window
# (PickerHost). UI Automation is no help with it: it does not list the dialog among the desktop's
# children (an owned window hangs under its owner there), and it sees the dialog's file name box and
# its buttons as bare panes without a pattern to drive them by. So it is found with EnumWindows.
function Get-MvFileDialog {
    $process = Get-MvProcess
    if (-not $process) { throw "the dev copy is not running" }
    $main = $process.MainWindowHandle
    $script:MvDialog = [IntPtr]::Zero
    $each = [Mv.Native+EnumProc]{
        param($hwnd, $unused)
        # 4 = GW_OWNER
        if ([Mv.Native]::IsWindowVisible($hwnd) -and [Mv.Native]::GetWindow($hwnd, 4) -eq $main) {
            $class = New-Object System.Text.StringBuilder 64
            [void][Mv.Native]::GetClassName($hwnd, $class, 64)
            if ("$class" -eq "#32770") { $script:MvDialog = $hwnd; return $false }
        }
        $true
    }
    [void][Mv.Native]::EnumWindows($each, [IntPtr]::Zero)
    $script:MvDialog
}

# Answers that dialog: puts $path in its file name box and presses its own button (Open or Save).
# With window messages to the dialog's own controls - the text set as typing sets it, the button's
# command posted as a click posts it - so no key is sent, the mouse stays where it is and the dialog
# need not be in front. Waits for the dialog to come and to go. A save over a file that is there
# asks once more, and this does not answer that: save to a name that is free.
function Wait-MvFileDialog([int]$seconds = 20) {
    $dialog = [IntPtr]::Zero
    for ($i = 0; $i -lt $seconds * 4 -and $dialog -eq [IntPtr]::Zero; $i++) {
        $dialog = Get-MvFileDialog
        if ($dialog -eq [IntPtr]::Zero) { Start-Sleep -Milliseconds 250 }
    }
    if ($dialog -eq [IntPtr]::Zero) { throw "the copy has no file dialog up" }
    $dialog
}

# What stands in that dialog's file name box: in a save dialog that has just come up, the name the app
# suggests - which for an export is the name the page gave the file. Read with WM_GETTEXT: the box is
# another process's, and GetWindowText does not reach into one. The dialog fills the box in a moment
# after it shows, so an empty box is asked again for a second.
function Get-MvFileDialogName([int]$seconds = 20) {
    $dialog = Wait-MvFileDialog $seconds
    $script:MvEdit = [IntPtr]::Zero
    $each = [Mv.Native+EnumProc]{
        param($hwnd, $unused)
        $id = [Mv.Native]::GetDlgCtrlID($hwnd)
        if ($id -eq 1148 -or $id -eq 1001) {
            $class = New-Object System.Text.StringBuilder 64
            [void][Mv.Native]::GetClassName($hwnd, $class, 64)
            if ("$class" -eq "Edit") { $script:MvEdit = $hwnd; return $false }
        }
        $true
    }
    [void][Mv.Native]::EnumChildWindows($dialog, $each, [IntPtr]::Zero)
    if ($script:MvEdit -eq [IntPtr]::Zero) { throw "the dialog has no file name box" }
    $name = New-Object System.Text.StringBuilder 1024
    for ($i = 0; $i -lt 5 -and $name.Length -eq 0; $i++) {
        if ($i -gt 0) { Start-Sleep -Milliseconds 250 }
        # 0x000D = WM_GETTEXT
        [void][Mv.Native]::ReadText($script:MvEdit, 0x000D, [IntPtr]1024, $name)
    }
    "$name"
}

function Complete-MvFileDialog([string]$path, [int]$seconds = 20) {
    $dialog = Wait-MvFileDialog $seconds
    $text = New-Object System.Text.StringBuilder 256
    [void][Mv.Native]::GetWindowText($dialog, $text, 256)
    $title = "$text"
    # The file name box: the Edit with the id 1148 (an open dialog) or 1001 (a save dialog).
    $script:MvEdit = [IntPtr]::Zero
    $each = [Mv.Native+EnumProc]{
        param($hwnd, $unused)
        $id = [Mv.Native]::GetDlgCtrlID($hwnd)
        if ($id -eq 1148 -or $id -eq 1001) {
            $class = New-Object System.Text.StringBuilder 64
            [void][Mv.Native]::GetClassName($hwnd, $class, 64)
            if ("$class" -eq "Edit") { $script:MvEdit = $hwnd; return $false }
        }
        $true
    }
    [void][Mv.Native]::EnumChildWindows($dialog, $each, [IntPtr]::Zero)
    if ($script:MvEdit -eq [IntPtr]::Zero) { throw "the dialog '$title' has no file name box" }
    # 0x000C = WM_SETTEXT
    [void][Mv.Native]::SendMessage($script:MvEdit, 0x000C, [IntPtr]::Zero, $path)
    Start-Sleep -Milliseconds 300
    # 0x0111 = WM_COMMAND with the id 1 (IDOK): the dialog's default button, Open or Save.
    $button = [Mv.Native]::GetDlgItem($dialog, 1)
    if ($button -eq [IntPtr]::Zero) { throw "the dialog '$title' has no button to press" }
    [void][Mv.Native]::PostMessage($dialog, 0x0111, [IntPtr]1, $button)
    for ($i = 0; $i -lt $seconds * 4; $i++) {
        Start-Sleep -Milliseconds 250
        if ((Get-MvFileDialog) -eq [IntPtr]::Zero) { return "'$title' answered with $path" }
    }
    throw "the dialog '$title' is still up after ${path}: it asked something more"
}
