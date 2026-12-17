# Registers the worktree's Debug build as its own test app, "Modellvisaren (grids review)", identity
# Modellvisaren.GridsReview: its own LocalState (fresh: nothing remembered, so nothing restored), beside the
# release and the existing dev copy, neither touched. Then starts it on ONE explicit local file, on the
# second monitor, without activating it.
#   .\app-test.ps1 -Register      copy + register (+ page port 9341)
#   .\app-test.ps1 -Start <file>  start on a local file
#   .\app-test.ps1 -Stop
#   .\app-test.ps1 -Shot <png>
#   .\app-test.ps1 -Remove        stop and unregister (its data goes with it)
param([switch]$Register, [string]$Start, [switch]$Stop, [string]$Shot, [switch]$Remove)
$ErrorActionPreference = "Stop"
$repo = "C:\Users\vilhe\source\repos\Modellvisaren\.claude\worktrees\ifc-grids-review"
$copy = Join-Path $repo "dist\grids-review-copy"
$name = "Modellvisaren.GridsReview"
Add-Type -AssemblyName System.Windows.Forms, System.Drawing
if (-not ('GT.Native' -as [type])) {
Add-Type -Namespace GT -Name Native -MemberDefinition @'
[System.Runtime.InteropServices.DllImport("user32.dll")] public static extern bool SetWindowPos(System.IntPtr hwnd, System.IntPtr after, int x, int y, int cx, int cy, uint flags);
[System.Runtime.InteropServices.DllImport("user32.dll")] public static extern bool PrintWindow(System.IntPtr hwnd, System.IntPtr hdc, uint flags);
[System.Runtime.InteropServices.DllImport("user32.dll")] public static extern bool GetWindowRect(System.IntPtr hwnd, out RECT rect);
[System.Runtime.InteropServices.StructLayout(System.Runtime.InteropServices.LayoutKind.Sequential)] public struct RECT { public int Left, Top, Right, Bottom; }
'@
}
if (-not ('GT.Activate' -as [type])) {
Add-Type -TypeDefinition @'
using System; using System.Runtime.InteropServices;
namespace GT {
  [ComImport, Guid("2e941141-7f97-4756-ba1d-9decde894a3d"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IAAM { int ActivateApplication([MarshalAs(UnmanagedType.LPWStr)] string id, [MarshalAs(UnmanagedType.LPWStr)] string args, int options, out uint pid); }
  [ComImport, Guid("45BA127D-10A8-46EA-8AB7-56EA9078943C")] class AAM {}
  public static class Activate { public static uint Run(string id, string a) { uint p; ((IAAM)new AAM()).ActivateApplication(id, a, 0, out p); return p; } }
}
'@
}
function Get-Proc { Get-Process Modellvisaren -ErrorAction SilentlyContinue | Where-Object { $_.Path -and $_.Path.StartsWith($copy, [StringComparison]::OrdinalIgnoreCase) } | Select-Object -First 1 }

if ($Stop -or $Remove) { Get-Proc | Stop-Process -Force -Confirm:$false; Start-Sleep -Milliseconds 800; "stopped" }
if ($Remove) { Get-AppxPackage $name | Remove-AppxPackage; "unregistered $name"; return }
if ($Register) {
    $layout = Get-ChildItem (Join-Path $repo "app\bin\x64\Debug") -Recurse -Filter AppxManifest.xml | Sort-Object LastWriteTime -Descending | Select-Object -First 1
    & robocopy $layout.DirectoryName $copy /MIR /NFL /NDL /NJH /NJS /NP /R:2 /W:1 | Out-Null
    if ($LASTEXITCODE -ge 8) { throw "robocopy $LASTEXITCODE" }
    $manifestPath = Join-Path $copy "AppxManifest.xml"
    [xml]$m = Get-Content $manifestPath -Encoding utf8
    $m.Package.Identity.Name = $name
    $m.Package.Properties.DisplayName = "Modellvisaren (grids review)"
    $app = $m.Package.Applications.Application
    $app.VisualElements.DisplayName = "Modellvisaren (grids review)"
    $ext = $app.SelectSingleNode("*[local-name()='Extensions']"); if ($ext) { [void]$app.RemoveChild($ext) }
    $m.Save($manifestPath)
    if (-not (Get-AppxPackage $name)) { Add-AppxPackage -Register $manifestPath }
    $family = (Get-AppxPackage $name).PackageFamilyName
    $state = Join-Path $env:LOCALAPPDATA "Packages\$family\LocalState"
    New-Item -ItemType Directory -Force $state | Out-Null
    Set-Content -Path (Join-Path $state "devtools-port.txt") -Value 9342 -Encoding ascii
    "registered $family; page port 9341; LocalState $state"
}
if ($Start) {
    if (-not (Test-Path -LiteralPath $Start)) { throw "no such file $Start" }
    $family = (Get-AppxPackage $name).PackageFamilyName
    $pid0 = [GT.Activate]::Run("$family!App", "`"$Start`"")
    $p = $null
    for ($i = 0; $i -lt 300; $i++) { $p = Get-Proc; if ($p -and $p.MainWindowHandle -ne [IntPtr]::Zero) { break }; Start-Sleep -Milliseconds 100 }
    if (-not $p) { throw "did not start" }
    $screen = [System.Windows.Forms.Screen]::AllScreens | Where-Object { -not $_.Primary } | Select-Object -First 1
    $a = $screen.WorkingArea
    [GT.Native]::SetWindowPos($p.MainWindowHandle, [IntPtr]::Zero, $a.X, $a.Y, [int]($a.Width * 0.75), [int]($a.Height * 0.85), 0x0014) | Out-Null
    "started pid $($p.Id) at $($a.X),$($a.Y) on $($screen.DeviceName)"
}
if ($Shot) {
    $h = (Get-Proc).MainWindowHandle
    $r = New-Object GT.Native+RECT; [GT.Native]::GetWindowRect($h, [ref]$r) | Out-Null
    $w = $r.Right - $r.Left; $hh = $r.Bottom - $r.Top
    $b = New-Object System.Drawing.Bitmap $w, $hh; $g = [System.Drawing.Graphics]::FromImage($b); $dc = $g.GetHdc()
    $ok = [GT.Native]::PrintWindow($h, $dc, 2); $g.ReleaseHdc($dc)
    $s = New-Object System.Drawing.Bitmap $b, ([int]($w * 0.6)), ([int]($hh * 0.6)); $s.Save($Shot)
    $g.Dispose(); $b.Dispose(); $s.Dispose()
    "$Shot ($w x $hh at $($r.Left),$($r.Top), printed $ok)"
}
