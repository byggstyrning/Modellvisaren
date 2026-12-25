# What the inventory says about Modellvisaren's look

Counted 2026-12-25 on `claude/design-system` at 35f4aad (version 1.0.76). Nothing in the app was changed. This is a
description, not a proposal. The numbers come from [INVENTORY.md](INVENTORY.md), which a script writes; this file is written by hand.

## In short

The Windows shell (XAML) is consistent: it writes out no colour of its own and follows Windows. The web pages inside it
are three designs that grew side by side. The 3D viewer, the Ritning page and the DWG page each have their own set of
variables for the same things, and the 3D viewer looks different depending on which tab it is in. Most controls are
close to each other (13 px text, 4 px corners, thin grey line), so the page rarely looks broken; it looks unfinished.

The three pages have 11 text sizes, 14 corner values, 11 shadows and 12 control heights. Among 34 buttons, icon
buttons and toggles there are 26 looks (31 with the viewer's second look in the Ritning tab). The three web pages share no part:
all 82 `<button>` are made by hand, while the stylesheets write out only 15 colours (279 reads go through a variable) and the shell
none. The scripts write out 43, of which 24 are the colours groups get. So colours are the small problem here; parts, sizes and
states are the big one.

**The ten worst, by what a person sees:**

1. **The 3D viewer has two looks.** In *Modell* its buttons are flat with 6 px corners. In *Ritning* the same buttons
   have a border, a grey ground and 4 px corners, X/Y/Z lose their colours, and every right-click menu item gets a box.
   One rule does it: `sheet.css:202` styles every button in `.sp-root`, and the viewer sits inside it. [Table](INVENTORY.md#the-3d-viewer-in-two-tabs)
2. **Two accents in one window.** The shell uses the person's Windows accent (blue on a new PC); the web pages are
   always orange. The page is never told the accent (`ModelViewer.xaml.cs:666` sends only the theme). There
   *Öppna* is blue, and the button lit right below it is orange.
3. **Orange means everything.** On the Ritning page it is: chosen tab, filter on, main button, a query that failed,
   warning on a tab, property already in the table, sum sign, drop target. A failed rule is red, though, and a
   failed query orange.
4. **White boxes in the dark.** The format field in the columns panel is a plain white browser field
   (`sheet.css:271` sets no ground or border), one on every row. Unticked checkboxes are white too, and so is the list a
   select opens. The two pages never tell the browser that they are dark (`color-scheme` is only in `drawing.css:9`).
5. **Checkboxes and buttons that are on look different everywhere.** Ticks are orange in the 3D viewer, blue in
   Ritning, light blue in DWG. "On" is filled orange, orange outline, turquoise outline, inverted, or an axis colour.
   Two buttons show nothing at all: **Lager** on the rail (left out of `viewer.css:311-314`) and **Färga** in the
   table's bar (`sheet.css:245` no longer reaches it: the bar was moved out of `.tb-root`, `table.js:242`).
6. **The main action has three looks.** Filled in the accent in the shell (*Öppna*), a thin orange outline in dialogs
   (*Spara*, too weak in dark: 4.07), and a grey block of 110 x 56 px in the filter (*Använd*).
7. **Properties are shown in three ways**: the viewer's own panel, the Ritning page's panel, and a native Windows
   panel on DWG. The panels stand on three different greys, and the DWG page has its own text colours.
8. **Closing has six sizes and four signs**, from 24 x 24 down to **13 x 11** px (DWG). 21 controls are lower or
   narrower than 24 px; the header's icons are 18 x 15.
9. **Some signs are hard to see.** Row eye 2.90 / 2.28 and header icon 2.65 / 2.09 (dark / light, 3 is needed),
   failed rule in dark 2.52, measured area in light 2.35 (4.5 is needed).
10. **Keyboard focus is three things**: an orange ring on the viewer's rail and section tool, the browser's own ring on
    most others, and nothing on the table header's icons and the property set headings.

Close behind: the DWG page remembers its own light/dark and can start opposite to the app; three different menus; two
gears; four browser message boxes (`alert`, `confirm`, `prompt`) among the page's own dialogs.

## Is the count right

Checked 2026-12-25 by other means than the script's own:

| Number | Script | Other method | Result |
|---|---|---|---|
| Variables defined | 30 | Edge's own CSS parser | 30 |
| Hover / focus rules | 40 / 5 | Edge | 40 / 5 |
| `!important` | 5 | Edge | 5 (grep finds 6: one is in a comment) |
| Font sizes | 11 | Edge | 11, and `inherit` |
| Corners / shadows / z-index | 14 / 11 / 7 | Edge | the same, each plus the `unset` that `all: unset` gives |
| Style rules | 461 | Edge | 460: the script also counts the step in `@keyframes` |
| `<button>` | 82 | grep | 80 in markup + 2 made in code |
| `<select>` | 12 | grep | 12 |
| Inputs and textareas | 31 | grep | 32: one `<input>` is in a comment |
| Colours written out in the stylesheets | 29 | grep and reading the lines | 29 |
| Reads of `--sp-muted` / `--sp-accent` / `--_mv-shadow` | 50 / 44 / 5 | grep | 50 / 44 / 5 |
| Theme colours in XAML | 25 | grep | 25 |
| Everything counted in scripts | - | a second, hand-written reader against TypeScript's parser | the same to the line |

## 1 · Every surface

| Surface | Where | Made with | Its look comes from |
|---|---|---|---|
| Window, menu, title bar, update toast | `app/MainWindow.xaml` | WinUI | Windows |
| Modell: bar, frame, empty state, progress | `app/Views/ModelPage.xaml` | WinUI | Windows |
| Ritning: bar with panel switches, frame, empty state | `app/Views/SheetPage.xaml` | WinUI | Windows |
| DWG: bar, frame, empty state, properties | `app/Views/DwgPage.xaml` (+ `.cs` builds the rows) | WinUI | Windows |
| Inställningar, Om | `app/Views/SettingsPage.xaml`, `AboutPage.xaml` | WinUI SettingsCards | Windows |
| The web view's host | `app/Views/ModelViewer.xaml` | WinUI | Windows |
| 3D viewer: rail, section tool, filter panel, Lager, info panel, right-click menu, progress, measured length | `viewer/viewer.css`, `src/markup.js`, `src/viewer.js` | web | `--mv-*` |
| On the model: cut arrow, box handles, selection, measuring, grid lines, annotations | `src/gizmo.js`, `viewer.js`, `grids.js`, `annotation-view.js` | WebGL | `--mv-accent`, `--mv-selection`, the rest written out |
| Ritning page: sheet, table, columns, properties, tabs, filter, Modellkontroll, Mät yta, menus, dialogs | `viewer/sheet.css`, `src/sheet/*.js` | web | `--sp-*` |
| DWG page: moon button, drawings and layers | `viewer/drawing.css`, `src/drawing-page.js` | web | `--dw-*` |
| Test page (`harness.mjs`) | `viewer/` | web | no styles of its own; the sheet page paints a ground outside the app (`sheet-page.js:3019`) |

## 2 · Counted

### The web pages, part by part

Table: [INVENTORY.md](INVENTORY.md#the-stylesheets-part-by-part).

The Ritning page has no hover rule of its own for most buttons: they inherit `sheet.css:207`. Of the five focus rules, one
draws a ring (`viewer.css:319`), two remove it (the menus), and two change a field.

### The scales in use

Table: [INVENTORY.md](INVENTORY.md#scales).

- 11, 11.5, 12, 13 and 14 px are all used for the same job, a label in a panel. Rail buttons do not inherit the page's font and
  fall back to the browser's 13.33 px Arial; it shows only if a text is put in one.
- Transitions: 120 ms in the 3D viewer, none in Ritning and DWG. Nothing heeds *reduce motion* or Windows' high contrast.
- Stacking (`z-index`) is by hand: 1-4 in panels, 30 for the viewer's menu, 50 for Ritning's menus, 60 for dialogs.

### Colours written out in the stylesheets

Table: [INVENTORY.md](INVENTORY.md#written-out-in-the-stylesheets).

### Colours and styles set from JavaScript

Table: [INVENTORY.md](INVENTORY.md#in-scripts).

- The 24 in `table.js:38-40` are the colours groups are given and belong in code.
- The accent's fallback `#e8735a` is written in `gizmo.js:174,201,356` and `viewer.js:1630,3049,3139`, and the axis colours in
  both `viewer.css:213-221` and `gizmo.js:83`.
- The grid's teal is three decimal numbers (`grids.js:534`) and is not in the count.
- Blue `#2f80ff` marks what is picked in *Modell* and DWG; in Ritning the same thing is amber `#f59e0b`
  (`sheet-page.js:92`, a decision, see section 6).

### Variables

Table: [INVENTORY.md](INVENTORY.md#variables).

The numbers after the names are how many times each is read. None is defined twice with different values, because no name is
shared: the same *role* has three names.

Table: [INVENTORY.md](INVENTORY.md#one-role-three-names).

Dark / light. `--sp-accent` is the same as `--mv-accent` by copying, not by a link: a host that changes one does not change the
other. `--mv-scroll` is missing from the list at the top of `viewer.css`, and `--mv-axis` is internal in spite of its public name.

### The XAML

Table: [INVENTORY.md](INVENTORY.md#the-shell-xaml).

- No colour is written out. The three work pages draw their frame by hand (`Border CornerRadius="8"`, `ModelPage.xaml:59`,
  `SheetPage.xaml:97`, `DwgPage.xaml:59`) instead of `CardBorderStyle` from `App.xaml:17`.
- Work pages have 16,8,16,16 around them, Inställningar and Om 28,16,28,20.
- `DwgPage.xaml.cs:244` takes a brush once from the app's resources, so the property names keep the old colour if the theme
  changes while the panel is open. Read in the code, not tried.

## 3 · Each kind of control

Table: [INVENTORY.md](INVENTORY.md#looks).

"Looks" are different combinations of height, padding, font, corner, border, ground, colour, shadow and opacity.

### The 3D viewer in two tabs

Table: [INVENTORY.md](INVENTORY.md#the-3d-viewer-in-two-tabs).

The first column is what a portal shows too. A button that is lit also loses its accent under the pointer in Ritning.

### States

Table: [INVENTORY.md](INVENTORY.md#states).

- **Pressed** has no look of its own anywhere on the web pages. WinUI's buttons have one.
- **On, nothing seen:** Lager (rail, both tabs) and Färga.
- **No focus seen:** the header's icons (`sheet.css:306`, `all: unset`) and property set headings (`sheet.css:117`).
- **Disabled, nothing seen:** rail, panel and DWG buttons have no rule. They are never disabled today, so nobody
  sees it. Where there is a look it is opacity .45, .5 or a muted colour.
- Filter and Lager on the rail do not tell a screen reader that they are on (no `aria-pressed`).

### What differs, kind by kind

| Kind | The looks, and where |
|---|---|
| Main button | Filled accent: `AccentButtonStyle` (`ModelPage.xaml:26`, `SheetPage.xaml:29`, `DwgPage.xaml:30`). Outline: *Spara* in dialogs. Grey 56 px: *Använd* in the filter |
| Button | 26 px (bars, dialogs), 22 px (rules, Mät yta), 21 px (DWG), 20 and 19 px (filter groups, *och*). Filled 5 % in Ritning, see-through in the viewer and DWG |
| Icon button | 32 px on the rail, 30 in the section tool, 32 x 26 for the table's gear, 18 for the eye, 18 x 15 in headers |
| Toggle | Filled (`viewer.css:132`, `:311`), outline (`sheet.css:419`), turquoise (`sheet.css:90`), axis colour (`viewer.css:228`), inverted (`.dw-theme`), text colour only (`sheet.css:362`) |
| Close | `viewer.css:618`, `sheet.css:140`, filter, condition, rule, `drawing.css:135`; signs `×`, `✕`, a drawn cross and Windows' E711 |
| Field | 26 px filled in Ritning, 27 px see-through in DWG, 24 px on solid ground in the filter, invisible until hover for a rule's name, white for column format |
| Select | 28 px in the viewer, 27 in the bar, 24 in the filter; only Ritning's react to the pointer |
| Checkbox | The browser's, 13 px; orange in the viewer (`accent-color`, `viewer.css:420,443`), the browser's blue in Ritning and DWG |
| Slider | The browser's; orange in the viewer. None elsewhere |
| Menu | Viewer: see-through with blur, corner 8 (`.mv-menu`). Column: solid, corner 6 (`sheet.css:322`). Template: solid, corner 8, other shadow (`sheet.css:428`) |
| Panel | Floating, see-through, corner 8 (viewer, DWG, with two different greys); docked, solid, no corner (Ritning); popped, corner 6 (Mät yta) |
| List row | Filter row, column row, layer row, table row, rule: eight looks in ten measured |
| Tab | Only the template tabs, 27 px, orange line on top. The app's own tabs are the WinUI menu |
| Dialog | One look for the page's own; the browser's at `sheet-page.js:365,1784,2678,2683` |
| Toast | Only the shell's update message (`MainWindow.xaml:87`). The web pages write a line of text instead |
| Empty | Shell: icon 40, heading, text. Web: one grey line, with three different paddings |
| Loading | Thin bar in the shell's toolbar (DWG: a bar that only runs), a pill at the top of the viewer in portals, a ring in Inställningar. The sheet view sets the class `sv-loading` (`sheet-view.js:449`), which no stylesheet knows |
| Error | Orange text (query), red text (rule), grey text (dialog, `sheet.css:343`), an orange badge (tab) |
| Tooltip | The browser's own on the web, WinUI's in the shell |

Every measured control: [INVENTORY.md](INVENTORY.md#every-control-dark).

### Icons

Table: [INVENTORY.md](INVENTORY.md#icons).

The first 24-grid line (18 px, 1.6) is one template that all but one of the rail's and half the section tool's icons are made from. So there are
two drawn families in the viewer (24-grid with a 1.6 line, 16-grid with a 1.3 line) side by side in the section tool, a third
in the table with lines from 1.2 to 1.6, a moon with 1.8, and Windows' font in the shell. The gear is drawn twice. In the shell
E8A5 stands for both Ritning and the licence, and E81E for both DWG and the point cloud cache.

### Words

Only the glaring: closing is *Stäng modell* on Modell and *Stäng* on the other two; *Lager* means models in the 3D viewer and CAD
layers on DWG.

## 4 · Can it be seen and hit

### Too weak

Bold is below what is needed. "Rest" is without the pointer.

Table: [INVENTORY.md](INVENTORY.md#contrast-below-what-is-needed).

Muted text is fine everywhere (5 or more). Floating panels are see-through, but hold over any model:

Table: [INVENTORY.md](INVENTORY.md#contrast-below-what-is-needed).

Table: [INVENTORY.md](INVENTORY.md#contrast-below-what-is-needed).

The thin outlines are weak by design, as WinUI's are. It matters for empty fields and unlit toggles, where little else shows the control.

### Smaller than 24 px

Table: [INVENTORY.md](INVENTORY.md#smaller-than-24-px).

A checkbox's label can be clicked too, so those are larger in practice. In the shell everything is WinUI's 32 px.

## 5 · How a look reaches the pages

### From the app

- The shell sends the theme in the address and in the `settings` message (`ModelViewer.xaml.cs:666,740`), light or dark, also
  when Windows changes. It sends no accent and no colours. Koordinatverktyget sends its page the colours, Rumsdata the accent.
- The DWG page has a theme of its own: the moon stores it (`drawing-page.js:29-38,77`) and it wins over the app's at start; the
  next message from the app wins over it.
- 3D viewer and Ritning are see-through and show the app's ground. DWG has an opaque one, `#1b1b1b` / `#ffffff`.

### From a portal

A host can set **twelve variables** on or around `.mv-root`: `--mv-surface`, `-border`, `-text`, `-muted`, `-hover`, `-scroll`,
`-accent`, `-on-accent`, `-selection`, `-shadow`, `-radius`, `-font`; the options `theme`, `info`, `grids`, `progress`,
`contextMenu`, `lighting`, `drawSelection`, `annotationInk`, `home`; and call `setTheme("light" | "dark")` (`viewer.js:4021`). Sizes, spacing,
text size, control corners and status colours cannot be set. The Ritning page takes only `?theme=`, `?embed` and the `settings`
message; its variables sit on `.sp-root` itself, so a value set outside never reaches in.

**The guide's font line does not work.** `viewer/lib/README.md` tells a host to write `--mv-font: inherit`. That inherits the *variable*, which is
not set, so the viewer falls back to Segoe UI. Tried in Edge on a page in Georgia: `inherit` gave Segoe UI, `Georgia` gave
Georgia. Two portals use it.

| Host (`origin/main`) | Viewer | What it sets | What it reaches into |
|---|---|---|---|
| **Operan** 44a37454 | 1.0.76 | `src/components/model-viewer/ModelViewer.tsx:41-47`: surface, border, text, muted, hover from its own theme, selection `#f59e0b`, font `inherit`. Accent stays orange. Always `theme: "light"`; `dark-mode.ts:16-20` sets five dark values by hand | `.mv-root` (`dark-mode.ts:42`); `[data-mv="section-box"]` and its parent (`Rumsdata3D.tsx:348`, `IfcViewerPage.tsx:164`) |
| **Byggstyrning Portalen** 7d85678 | 1.0.74 | `src/components/viewer/ModelViewer.tsx:27-35`: slate, accent `#0f172a`, selection `#f59e0b`, font `inherit`; `:45` a night theme. The start page keeps the viewer's orange | `styles.css:150-182` hides `.mv-rail`, `.mv-tool`, moves `.mv-info`, and reads the private `--_mv-border` (`:165`); copies our default values as `--shell-*`; `Home.tsx:149-187` puts its own row into `[data-mv="filter"]` with `.mv-panel-head`, `.mv-panel-subhead`, `.mv-filter-row`, `.mv-filter-name`; `scripts/viewer-overlays/check.mjs` looks for `.mv-rail`, `.mv-panel`, `.mv-section`, `.mv-tool-title`, `.mv-filter-list` |
| **nobel-project-hub** e63e7640 | 1.0.74 | No variables; `theme`, `info: false`, `progress: false` (`src/lib/viewer/mv/mv-fragments-viewer.ts:114-126`) | hides `.mv-rail,.mv-tool,.mv-panel` (`DoorViewer.tsx:58`); lists those and `.mv-menu`, `.mv-progress` (`overlay-events.ts:10-14`); tests use `.mv-stage.measuring` |

Operan also carries two copies that no longer follow us: the built Ritning page in `public/ritning/` (1.0.73, from another branch)
and an old look with our class names in `src/legacy/viewer/`.

**A rename of any of these breaks a host**, whatever the documentation says is public:

- the twelve `--mv-*`, `--_mv-border`, `.mv-root[data-theme]`
- `.mv-rail` `.mv-tool` `.mv-section` `.mv-tool-title` `.mv-panel` `.mv-panel-head` `.mv-panel-subhead` `.mv-filter-row`
  `.mv-filter-name` `.mv-filter-list` `.mv-info` `.mv-menu` `.mv-progress` `.mv-stage.measuring`
- `data-mv="filter"`, `data-mv="section-box"`
- the sizes the portal places its own things by: the info panel's 66 px from the top, the section tool's 76 px from the bottom on a
  phone

`--sp-*`, `--dw-*` and their classes are used by no host's own code (Operan has its own copy of the page).

## 6 · What is already decided

These stand. Numbers are `docs/BESLUT.md`.

| Decision | Binds |
|---|---|
| 1 | The shell is the sister apps': same window, menu, cards and settings |
| 4 | Properties are the viewer's own panel |
| 5 | Works offline: no font or icon from the web |
| 9 | The section tool shows no measure in metres; no logo (2026-12-03) |
| 12 | The cut has an outline and an arrow in the accent, lighter under the pointer |
| 18 | The theme is `--mv-*`, set by the host; the rules read private copies; a published version is never changed |
| 19 | No grid floor; cut and selection take their colours from the theme; progress top centre unless the host shows it |
| 21 | No pen lines on edges; the section tool has *Plan* and *Klicka yta* |
| 22 | A host may give any CSS colour |
| 23 | The section box; its cut faces get no colour of their own |
| 24 | Ritning's top bar is WinUI |
| 28 | The right-click menu's content; `contextMenu: false` turns it off |
| 30, 31 | Grouping is an icon in each header; no grouping bar |
| 32 | Grid lines are teal; the `#` button; off in the library |
| README | Found = amber, checked = green, in sheet, model and table; the globe is lit while orbiting |
| `sheet.css` comment | A property's value may take two lines (2026-11-16) |
| `.claude/CLAUDE.md` | A push that changes the app is released; the library follows |
| claude-kit | New apps look like the sisters; a small control has a 4 px corner, since 6 px looks uneven at 125 and 150 %; give the page `color-scheme` and solid select lists |

Two of today's looks go against these: the viewer's 6 px button corners, and the missing `color-scheme` (item 4 at the top).

## 7 · The family

**The shell against winui-mall**, the template new apps start from (`winui-mall/template/app`): the window, menu, title bar, update
message and `CardBorderStyle` are the same line for line, apart from names and menu items. One thing is behind: the mall wraps the column on *Inställningar* and *Om* in a `Grid`,
since a `StackPanel` with `MaxWidth` straight in a `ScrollViewer` sits right of centre; ours lack it (`SettingsPage.xaml:10`,
`AboutPage.xaml:10`). It shows only in a wide window, and was read, not seen. The mall has no web page and no stylesheet, so it gives
the three web pages nothing to start from.

The sisters' shells are alike too: Mica, the same title bar and menu, "no colours of our own", the same update message and 8 px cards. The menu
is 220 px wide (Koordinatverktyget 248; Ritningsvisaren starts folded). The web parts are not alike:

| | Modellvisaren 3D | Ritning | DWG | Taggverktyget 51d458b | Koordinatverktyget c960d3f | Rumsdata c767374 | Portal's new set 053f227 |
|---|---|---|---|---|---|---|---|
| Accent (dark / light) | `#e8735a` / `#c24e35` | same | none | `#4cc2ff` / `#0067c0` | the app's | **Windows' own** | ink `oklch(.22 .035 265)`; start page our orange |
| Ground | see-through | see-through | `#1b1b1b` / `#fff` | `#1c1c1c` / `#e9e9e9` | the app's | Fluent greys | light only, `oklch(.972 .005 250)` |
| Text | `#fff` / `#1a1a1a` | same | `#e8e8e8` / `#1b1b1b` | `#f0f0f0` / `#1a1a1a` | the app's | Fluent | `oklch(.22 .035 265)` |
| Muted | 62 % / 60 % | same | `#9a9a9a` / `#666` | `#b4b4b4` / `#5c5c5c` | the app's | Fluent | `oklch(.49 .035 257)` |
| Line | 8 % / 10 % | 10 % / 12 % | 10 % / 12 % | `#3d3d3d` / `#d0d0d0` | the app's | Fluent | 11 % ink |
| Font, size | Segoe UI Variable 13 | same | same | same 13 | Segoe UI Variable | Segoe UI Variable 14 | **Archivo**, 11 / 13 |
| Control corner | 6 and 4 | 4 | 4 | 4 | 4 | 8 | 4 |
| Panel corner | 8 | 0, 6, 8 | 8 | - | 8 | 8 | from 4 up |
| Right / wrong | - | `#16a34a` / `#dc2626` | - | `#107c10` / `#c42b1c` | - | Fluent | own, with soft, line and mark |
| `color-scheme` | no | no | yes | - | - | yes | - |

`-` means not looked up or not there. For comparison WinUI's own: success `#6ccb5f` / `#0f7b0f`, critical `#ff99a4` / `#c42b1c`,
card line 10 % / 6 %, control height 32, corner 4 and 8, text 14.

Common ground in the family: Segoe UI Variable, 13-14 px, 4 px controls, 8 px panels, grey lines about 10 %. We are alone in a fixed orange.
The new portal set differs from all desktop apps in font and is light only, but its `--mv-font: var(--font-sans)` is the right way to write it.

## What the count adds to the mall's questions

- **Dead rules:** seven styled classes nothing writes (`tb-chip`, `tb-chips`, `tb-add`, `tb-open`, `tb-shut`, `tb-value`, `tb-label`; left
  from the grouping bar that BESLUT 31 took away). Two more rules are dead without the count seeing it: `sheet.css:244-245`, the gear's and
  *Färga*'s, since their bar moved out of `.tb-root`.
- **Classes nobody styles:** six, of which `mv-section` must stay (portals use it) and `sv-loading` looks like a loading state never drawn.
- **The biggest files** are where the parts are: `viewer.js` 4,255 lines, `sheet-page.js` 3,067, `table.js` 1,517. All of `sheet-page.js`'s
  buttons are markup in strings, so a shared part here is a class and a small function, not a component.
- **Copied code** is small: five short functions written twice, four of them vector maths.

## Not verified

- The shell was read, not run; no XAML control was measured.
- The web pages were measured in Edge, not in the app's WebView2 (same engine).
- Windows' high contrast mode, screen readers and scaling other than 100 % were not tried.
- The portals were read at `origin/main`, not opened.
