# How the grids app test was run (builder, 2026-12-16)

The app was run from the worktree `C:\Users\vilhe\source\repos\Modellvisaren\.claude\worktrees\ifc-grids`,
branch `feat/ifc-grids`. The installed release (`Modellvisaren` 1.0.73) and the existing dev copy
(`Modellvisaren.Dev`, registered from the MAIN checkout's `dist\dev-copy`) were not touched.

**Not done on the final build.** The app run below was on the build before the cache rule and the per-storey
choice. Those two were checked in the bench and the canary only.

## 1. Build

```powershell
cd C:\Users\vilhe\source\repos\Modellvisaren\.claude\worktrees\ifc-grids\viewer
npm ci                       # the worktree's own node_modules (not junctions: they point into the main checkout)
npm run build                # viewer into ..\app\Assets\viewer\ and the library into dist\lib\
cd ..
dotnet build app\Modellvisaren.csproj -c Debug -p:Platform=x64 -nologo -v q
git restore app/Package.appxmanifest   # the build's XmlPoke rewrites its line endings; nothing else changes
```

## 2. Why not `tools\dev_copy.ps1`

`dev_copy.ps1` registers `Modellvisaren.Dev` from `<repo>\dist\dev-copy`. That identity is already registered
from the main checkout's folder, so from the worktree the script would either:
- start the old main build, or
- need that registration removed, and with it `Modellvisaren.Dev`'s data.

Instead the worktree's Debug layout was registered under an identity of its own, `Modellvisaren.GridsTest`. It
has a fresh `LocalState` of its own, and it sits beside the release and the dev copy.

## 3. `C:\rbp-scratch\grids-tools\app-test.ps1`

Run it from Windows PowerShell 5.1:
`powershell -NoProfile -File C:\rbp-scratch\grids-tools\app-test.ps1 <switch>`, or `& <path> <switch>` in the
PowerShell tool. One switch per call:

| Call | What it does |
|---|---|
| `-Register` | Finds the newest `AppxManifest.xml` under `app\bin\x64\Debug`. Mirrors that layout (robocopy /MIR) into the worktree's `dist\grids-copy` (git-ignored). Rewrites the copy's manifest: Identity Name `Modellvisaren.GridsTest`, DisplayName "Modellvisaren (grids test)", the `Extensions` element removed so it claims no `.ifc` / `.e57` association. Runs `Add-AppxPackage -Register` (needs developer mode, which is on). Writes `9341` into `%LOCALAPPDATA%\Packages\Modellvisaren.GridsTest_7d63e68yx885e\LocalState\devtools-port.txt`, so the Debug build's page listens for DevTools on 127.0.0.1:9341. It ends with exit code 1 because robocopy's code is left in `$LASTEXITCODE`; the line it prints says whether it registered. |
| `-Start <local file>` | Refuses a path that does not exist. Starts the app with `IApplicationActivationManager.ActivateApplication("<family>!App", "\"<file>\"")`: that file only, as a command-line argument. Waits for its main window, then moves it onto the second monitor (below). |
| `-Shot <png>` | Captures the app's own window with `PrintWindow(hwnd, PW_RENDERFULLCONTENT)`, wherever it lies. Scales it to 0.6 and saves the PNG. No screen capture, so nothing of the primary monitor is taken. |
| `-Stop` | Stops only the process whose exe lies under the worktree's `dist\grids-copy`. |
| `-Remove` | `-Stop`, then `Remove-AppxPackage` of `Modellvisaren.GridsTest`, which takes its LocalState with it. |

The page was driven through DevTools, with no mouse or keyboard, from the worktree's `viewer\`:

```bash
node tools/dev-page.mjs --port 9341 --page index wait "bench.stage === 'opened'" 600
node tools/dev-page.mjs --port 9341 --page index eval "({ grids: bench.grids?.grids?.length, hidden: document.querySelector('[data-mv=grid-toggle]').hidden, pressed: document.querySelector('[data-mv=grid-toggle]').getAttribute('aria-pressed'), mem: localStorage.getItem('mv-grids') })"
node tools/dev-page.mjs --port 9341 --page index click "[data-mv=grid-toggle]"
node tools/dev-page.mjs --port 9341 --page index eval "(() => { const b = bench.models().find(e => e.grids).grids.box(); const t = [(b.min.x+b.max.x)/2, (b.min.y+b.max.y)/2, (b.min.z+b.max.z)/2]; const d = Math.max(b.max.x-b.min.x, b.max.z-b.min.z)*0.45; bench.lookAt([t[0]+d*0.35, t[1]+d*0.55, t[2]+d*0.55], t); })()"
```

Use the box's middle in y. `box()` is built from bounding spheres, so its `min.y` lies far below the grids.

The sequence that was run:
1. `-Register`.
2. `-Start C:\Users\vilhe\Documents\UK0040208.ifc`, then wait for `opened`.
3. Check the state, take shots, click the # off, take shots.
4. `-Stop`, then `-Start` on the same file. It came from `cache`; checked that `pressed` is `false` and
   `mv-grids` is `off`.
5. `-Stop`, then `-Start ...\viewer\test\fixtures\canary.ifc`; checked that the # is hidden.
6. `-Remove`.

## 4. Second monitor only

- The script picks `[System.Windows.Forms.Screen]::AllScreens | ? { -not $_.Primary }` (here `\\.\DISPLAY1`, work
  area X=2560, Y=5, 2560x1392).
- It moves the window there with `SetWindowPos(hwnd, 0, X, Y, 0.75·W, 0.85·H, SWP_NOZORDER | SWP_NOACTIVATE)`, so it
  never takes the foreground.
- Captures were `PrintWindow` of that window only.
- Clicks were DevTools clicks inside the page, so the real mouse never moved.

## 5. No cloud file reopened

- **A fresh identity.** `Modellvisaren.GridsTest` had never run, so its LocalSettings were empty: no
  `SheetPagePdfs` / `SheetPageIfcs` / `SheetPageCurrent`, the keys the QTO page restores from. Its EBWebView
  profile was empty too.
- **The Model page restores nothing from LocalSettings in the code.** `Recall(` occurs only in
  `app/Views/SheetPage.xaml.cs`. The QTO tab was never opened.
- **One explicit local file per start.** `Documents\UK0040208.ifc`, or the canary fixture in the worktree, passed
  as the argument.
- **Checked afterwards.** `bench.models()` held only that one model.
- **Before starting, only the dev copy's settings were read, never the files they named.**
  `Modellvisaren.Dev`'s `Settings\settings.dat` was checked (strings in it, UTF-16 and Latin-1) for remembered
  paths: none. It turned out unnecessary, since a separate identity was used.

## 6. Clean-up

```powershell
& C:\rbp-scratch\grids-tools\app-test.ps1 -Remove
Get-AppxPackage Modellvisaren* | Select-Object Name, Version
```

Afterwards only `Modellvisaren.Dev 1.0.59.0` and `Modellvisaren 1.0.73.0` were listed. Left behind:
- the git-ignored `dist\grids-copy` folder in the worktree;
- `app\bin`;
- a frag-cache only if the package's LocalState survived removal. `Remove-AppxPackage` normally deletes it;
  that was not checked.

Shots from the run, in `.orchestrator\grids\shots\`:
- `app-UK0040208-on.png`
- `app-UK0040208-zoom-on.png`
- `app-UK0040208-zoom-off.png`
- `app-UK0040208-after-restart-off.png`
- `app-canary-no-grid-button-hidden.png`
