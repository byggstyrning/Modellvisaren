# Modellvisaren's look: what there is, and where it disagrees with itself

Counted 2026-12-25 on `claude/design-system` at 35f4aad (version 1.0.76). Nothing in the app was changed. This is a
description, not a proposal.

## In short

The Windows shell (XAML) is consistent: it writes out no colour of its own and follows Windows. The web pages inside it
are three designs that grew side by side. The 3D viewer, the Ritning page and the DWG page each have their own set of
variables for the same things, and the 3D viewer looks different depending on which tab it is in. Most controls are
close to each other (13 px text, 4 px corners, thin grey line), so the page rarely looks broken; it looks unfinished.

The three pages have 11 text sizes, 14 corner values, 11 shadows and 12 control heights. Among 34 buttons, icon
buttons and toggles there are 26 looks (31 with the viewer's second look in the Ritning tab).

**The ten worst, by what a person sees:**

1. **The 3D viewer has two looks.** In *Modell* its buttons are flat with 6 px corners. In *Ritning* the same buttons
   have a border, a grey ground and 4 px corners, X/Y/Z lose their colours, and every right-click menu item gets a box.
   One rule does it: `sheet.css:202` styles every button in `.sp-root`, and the viewer sits inside it. [Table](#the-3d-viewer-in-two-tabs)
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
gears; three browser message boxes (`alert`, `confirm`) among the page's own dialogs.

## How it was counted

```
node tools/design-system/looks.mjs             measures 118 controls in Edge, dark and light, in every state (about 8 s)
node tools/design-system/inventory.mjs         counts the source files and fills the tables below (about 1 s)
node tools/design-system/inventory.mjs --check  fails when the code and this document no longer agree
```

- The tables between `count:` marks are written by the script; the text around them by hand. Every value with every
  place it stands is in `inventory.json`, every measured control in `looks.json`.
- `looks.mjs` uses the app's real stylesheets and the viewer's real markup. The Ritning and DWG markup is copied by hand
  into `fixtures.mjs`, so a control added there later must be added to the fixture too.
- Sizes are real pixels at 100 %. "Colours written out" are those that do not go through a variable. In a stylesheet a
  variable's own definition is not counted.
- Contrast is computed (WCAG): 4.5 for text, 3 for icons. The ground is the app's own (`#282828` / `#f9f9f9`), without the
  tint Mica adds from the wallpaper.
- XAML is read, not measured: sizes there are WinUI's defaults (button 32 px high, corner 4, panels 8, text 14).

### Key figures

A baseline for the work to come.

<!-- count:figures -->

| Figure | Now |
|---|---|
| `colours.fixed.css` | 29 |
| `colours.fixed.css.different` | 15 |
| `colours.fixed.js` | 65 |
| `colours.fixed.js.different` | 43 |
| `colours.fixed.xaml` | 0 |
| `colours.byVariable.css` | 279 |
| `looks.button` | 31 |
| `looks.field` | 12 |
| `looks.menu` | 3 |
| `looks.panel` | 9 |
| `scale.fontSize` | 11 |
| `scale.radius` | 14 |
| `scale.shadow` | 11 |
| `scale.spacing` | 20 |
| `scale.height` | 12 |
| `scale.zIndex` | 7 |
| `css.important` | 5 |
| `targets.under24` | 21 |
| `contrast.weak` | 13 |
| `variables.defined` | 30 |
| `variables.unused` | 0 |

<!-- /count -->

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

<!-- count:surfaces -->

| Part | Rules | Colours by variable | Colours written out | Font sizes | Corners | Shadows | Spacings | Heights | z-index | Hover / focus / disabled rules |
|---|---|---|---|---|---|---|---|---|---|---|
| 3D: frame | 11 | 0 | 0 | - | - | 0 | 0 | - | - | 0 / 0 / 0 |
| 3D: section tool | 27 | 15 | 1 | 13px, 15px | 8px (var), 6px | 1 | 6 | 30px | - | 1 / 0 / 1 |
| 3D: rail | 7 | 9 | 0 | - | 8px (var), 6px, 50% | 1 | 2 | 32px | - | 1 / 1 / 0 |
| 3D: filter panel | 20 | 16 | 0 | 13px | 8px (var), 4px | 1 | 6 | 26px, 28px | - | 2 / 0 / 0 |
| 3D: layers panel | 2 | 1 | 0 | - | - | 0 | 0 | - | - | 0 / 0 / 0 |
| 3D: progress | 4 | 5 | 0 | 12px | 2px, 999px | 1 | 3 | - | - | 0 / 0 / 0 |
| 3D: right-click menu | 6 | 6 | 0 | 13px | 8px (var), 4px | 1 | 3 | 28px | 30 | 1 / 1 / 1 |
| 3D: measured length | 1 | 3 | 0 | 12px | 4px | 0 | 2 | - | 4 | 0 / 0 / 0 |
| 3D: info panel | 19 | 6 | 0 | 12px, 14px | 4px | 0 | 8 | 24px | - | 1 / 0 / 0 |
| 3D: scrollbars | 7 | 3 | 0 | - | 999px | 0 | 0 | 24px | - | 1 / 0 / 0 |
| Ritning: frame and bars | 46 | 14 | 2 | 13px | 4px | 0 | 6 | 26px | - | 3 / 0 / 1 |
| Ritning: properties | 24 | 14 | 0 | 11px | - | 0 | 7 | - | 1 | 2 / 0 / 0 |
| Ritning: Mät yta | 22 | 8 | 9 | 12px, 18px | 4px, 6px | 2 | 6 | 22px | 4 | 1 / 0 / 0 |
| Ritning: table | 85 | 47 | 1 | 9px, 10.5px, 11px, 14px | 1px, 2px, 3px, 4px, 8px | 4 | 12 | 15px, 28px, 38px | 1, 2, 3 | 10 / 0 / 0 |
| Ritning: template tabs | 12 | 16 | 1 | 10px, 14px | 5px 5px 0 0, 7px | 1 | 6 | 14px, 22px, 26px, 27px | - | 4 / 0 / 0 |
| Ritning: filter builder | 44 | 40 | 0 | 11px, 12px, 14px, 15px, 16px | 4px, 5px, 6px, 10px, 12px | 0 | 12 | 20px, 22px, 24px, 56px | - | 3 / 0 / 0 |
| Ritning: sheet view | 17 | 1 | 8 | - | - | 1 | 0 | - | - | 2 / 0 / 0 |
| Ritning: columns panel | 16 | 11 | 0 | 11px, 11.5px | 4px | 0 | 6 | - | 1 | 1 / 1 / 0 |
| Ritning: column menu | 4 | 5 | 1 | 11px | 4px, 6px | 1 | 3 | - | 50 | 1 / 1 / 0 |
| Ritning: dialogs | 34 | 18 | 2 | 11px, 11.5px, 12px, 14px | 4px, 6px, 8px | 1 | 9 | 22px, 26px | 1, 60 | 0 / 0 / 0 |
| Ritning: Modellkontroll | 23 | 19 | 2 | 12px, 15px | 4px, 6px, 10px | 1 | 6 | 22px, 24px | - | 3 / 1 / 0 |
| Ritning: template menu | 7 | 5 | 2 | 11px | 4px, 8px | 1 | 4 | 26px | 50 | 1 / 0 / 1 |
| DWG: frame | 6 | 2 | 0 | 13px | - | 0 | 0 | - | - | 0 / 0 / 0 |
| DWG: moon button | 3 | 6 | 0 | - | 8px | 0 | 0 | 32px | - | 1 / 0 / 0 |
| DWG: layers panel | 14 | 9 | 0 | 11px | 4px, 8px | 0 | 6 | - | - | 1 / 0 / 0 |
| **All** | 461 | 279 | 29 | 11 different | 14 different | 11 different | 20 different | 12 different | 7 different | 40 / 5 / 4 |

<!-- /count -->

The Ritning page has no hover rule of its own for most buttons: they inherit `sheet.css:207`. Of the five focus rules, one
draws a ring (`viewer.css:319`), two remove it (the menus), and two change a field.

### The scales in use

<!-- count:scales -->

| Scale | Different values | Most used |
|---|---|---|
| font size | 11 | `11px` 17, `12px` 11, `13px` 5, `14px` 5, `11.5px` 4, `15px` 3, `10.5px` 1, `10px` 1, `16px` 1, `18px` 1, `9px` 1 |
| font weight | 4 | `400` 5, `500` 2, `600` 24, `700` 4 |
| font family | 4 | `var(--_mv-font)` 5, `Consolas, monospace` 4, `"Segoe UI Variable Text", "Segoe UI", sans-serif` 1, `"Segoe UI Variable Text", "Segoe UI", system-ui, sans-serif` 1 |
| radius | 14 | `4px` 21, `6px` 8, `8px` 5, `var(--_mv-radius)` 4, `10px` 3, `2px` 3, `999px` 2, `12px` 1, `1px` 1, `3px` 1, `50%` 1, `5px` 1, `5px 5px 0 0` 1, `7px` 1 |
| shadow | 11 | `var(--_mv-shadow)` 5, `0 2px 8px rgba(0, 0, 0, 0.3)` 2, `0 6px 20px rgba(0, 0, 0, 0.35)` 2, `inset 3px 0 0 var(--sp-accent)` 2, `0 0 0 1px var(--sp-border)` 1, `0 12px 40px rgba(0, 0, 0, 0.45)` 1, `0 1px 6px rgba(0, 0, 0, 0.35)` 1, `0 8px 24px rgba(0, 0, 0, 0.35)` 1, `inset -3px 0 0 var(--sp-accent)` 1, and 2 more |
| z-index | 7 | `1` 4, `2` 1, `3` 2, `4` 2, `30` 1, `50` 2, `60` 1 |
| spacing | 20 | `6px` 60, `8px` 59, `4px` 49, `2px` 33, `10px` 20, `1px` 17, `3px` 13, `12px` 7, `14px` 7, `16px` 3, `18px` 3, `5px` 3, `58px` 2, `13px` 1, and 6 more |
| height | 12 | `22px` 5, `24px` 5, `26px` 5, `28px` 3, `32px` 2, `14px` 1, `15px` 1, `20px` 1, `27px` 1, `30px` 1, `38px` 1, `56px` 1 |
| border | 8 | `1px solid colour` 54, `1px solid transparent` 5, `4px solid transparent` 2, `1px dashed colour` 1, `2px` 1, `3.5px solid transparent` 1, `3px solid colour` 1, `5px solid currentColor` 1 |
| transition | 4 | `background-color 120ms ease, color 120ms ease` 2, `mv-armed 1.1s ease-in-out infinite` 2, `transform 120ms ease` 1, `width 200ms ease` 1 |

<!-- /count -->

- 11, 11.5, 12, 13 and 14 px are all used for the same job, a label in a panel. Rail buttons do not inherit the page's font and
  fall back to the browser's 13.33 px Arial; it shows only if a text is put in one.
- Transitions: 120 ms in the 3D viewer, none in Ritning and DWG. Nothing heeds *reduce motion* or Windows' high contrast.
- Stacking (`z-index`) is by hand: 1-4 in panels, 30 for the viewer's menu, 50 for Ritning's menus, 60 for dialogs.

### Colours written out in the stylesheets

<!-- count:fixed -->

| Colour | Times | Where |
|---|---|---|
| `#000000/35%` | 4 | sheet.css:91, sheet.css:216, sheet.css:322, sheet.css:428 |
| `#06b6d4` | 4 | sheet.css:90, sheet.css:90, sheet.css:95, sheet.css:106 |
| `#16a34a` | 4 | sheet.css:226, sheet.css:412, sheet.css:418, sheet.css:434 |
| `#ffffff` | 3 | viewer.css:231, sheet.css:205, sheet.css:216 |
| `#000000/30%` | 2 | sheet.css:88, sheet.css:89 |
| `#000000/45%` | 2 | sheet.css:326, sheet.css:327 |
| `#d97706` | 2 | sheet.css:227, sheet.css:285 |
| `#16a34a/18%` | 1 | sheet.css:102 |
| `#16a34a/30%` | 1 | sheet.css:226 |
| `#1a1a1a` | 1 | sheet.css:205 |
| `#2f80ff/16%` | 1 | sheet.css:219 |
| `#2f80ff/85%` | 1 | sheet.css:219 |
| `#dc2626` | 1 | sheet.css:411 |
| `#f59e0b/20%` | 1 | sheet.css:103 |
| `#f59e0b/45%` | 1 | sheet.css:227 |

<!-- /count -->

### Colours and styles set from JavaScript

<!-- count:scripts -->

| Script | Colours written out | Which | Viewer variables read | Styles set on elements |
|---|---|---|---|---|
| annotation-view.js | 8 | `#ff7a1a` `#ffffff` | 0 | 0 |
| context-menu.js | 0 | - | 0 | 2 |
| drawing-page.js | 3 | `#2f80ff` `#ffffff` `#1b1b1b` | 1 | 2 |
| engine/colour.js | 4 | `#ffffff` `#000000` | 0 | 0 |
| engine/index.js | 5 | `#ffffff` `#8c8c8c` | 0 | 0 |
| gizmo.js | 8 | `#d9302c` `#2f6fdb` `#2a9d4b` `#ffffff` `#e8735a` | 0 | 0 |
| sheet/sheet-page.js | 6 | `#f59e0b` `#16a34a` `#dc2626` `#9ca3af` `#f3f3f3` `#202020` | 3 | 12 |
| sheet/sheet-view.js | 0 | - | 0 | 7 |
| sheet/table.js | 24 | `#4e79a7` `#e15759` `#76b7b2` `#b07aa1` `#9c755f` `#ff9da7` `#17becf` `#d62728` ... | 0 | 18 |
| sheet/xlsx.js | 0 | - | 0 | 5 |
| viewer.js | 7 | `#2f80ff` `#2563eb` `#06b6d4` `#b4b9c2` `#e8735a` | 4 | 4 |

<!-- /count -->

- The 24 in `table.js:38-40` are the colours groups are given and belong in code.
- The accent's fallback `#e8735a` is written in `gizmo.js:174,201,356` and `viewer.js:1630,3049,3139`, and the axis colours in
  both `viewer.css:213-221` and `gizmo.js:83`.
- The grid's teal is three decimal numbers (`grids.js:534`) and is not in the count.
- Blue `#2f80ff` marks what is picked in *Modell* and DWG; in Ritning the same thing is amber `#f59e0b`
  (`sheet-page.js:92`, a decision, see section 6).

### Variables

<!-- count:variables -->

| Variables | Count | Names |
|---|---|---|
| A host can set (`--mv-*`) | 12 | `--mv-surface` `--mv-border` `--mv-text` `--mv-muted` `--mv-hover` `--mv-scroll` `--mv-accent` `--mv-on-accent` `--mv-selection` `--mv-shadow` `--mv-radius` `--mv-font` |
| The viewer's private copies (`--_mv-*`) | 12 | one for each of the above |
| Set inside the viewer | 1 | `--mv-axis` |
| Ritning (`--sp-*`) | 11 | `--sp-text` 6, `--sp-muted` 50, `--sp-surface` 12, `--sp-solid` 19, `--sp-border` 45, `--sp-hover` 12, `--sp-head` 6, `--sp-lit` 2, `--sp-lit-solid` 1, `--sp-accent` 44, `--sp-paper` 1 |
| DWG (`--dw-*`) | 6 | `--dw-bg` 2, `--dw-panel` 2, `--dw-text` 4, `--dw-muted` 4, `--dw-line` 5, `--dw-selection` 1 |
| Defined, never read | 0 | - |
| Read, never defined in the CSS (set from JavaScript) | 3 | `--sp-table-h` `--sp-sheet-fr` `--sp-model-fr` |

<!-- /count -->

The numbers after the names are how many times each is read. None is defined twice with different values, because no name is
shared: the same *role* has three names.

<!-- count:roles -->

| Role | 3D viewer `--mv-*` | Ritning `--sp-*` | DWG `--dw-*` | Same? |
|---|---|---|---|---|
| text | `#ffffff` / `#1a1a1a` | `#ffffff` / `#1a1a1a` | `#e8e8e8` / `#1b1b1b` | **no** |
| muted text | `rgba(255, 255, 255, 0.62)` / `rgba(0, 0, 0, 0.6)` | `rgba(255, 255, 255, 0.62)` / `rgba(0, 0, 0, 0.6)` | `#9a9a9a` / `#666666` | **no** |
| surface | `rgba(44, 44, 44, 0.92)` / `rgba(251, 251, 251, 0.94)` | `#2b2b2b` / `#fbfbfb` | `rgba(32, 32, 32, 0.94)` / `rgba(250, 250, 250, 0.96)` | **no** |
| border | `rgba(255, 255, 255, 0.08)` / `rgba(0, 0, 0, 0.1)` | `rgba(255, 255, 255, 0.1)` / `rgba(0, 0, 0, 0.12)` | `rgba(255, 255, 255, 0.1)` / `rgba(0, 0, 0, 0.12)` | **no** |
| hover | `rgba(255, 255, 255, 0.08)` / `rgba(0, 0, 0, 0.05)` | `rgba(255, 255, 255, 0.07)` / `rgba(0, 0, 0, 0.05)` | none | **no** |
| accent | `#e8735a` / `#c24e35` | `#e8735a` / `#c24e35` | none | yes |
| text on accent | `#000000` / `#ffffff` | none | none | only here |
| selection | `#2f80ff` | none | `#2f80ff` | yes |
| shadow | `0 4px 16px rgba(0, 0, 0, 0.22)` | none | none | only here |
| corner | `8px` | none | none | only here |
| scrollbar | `rgba(255, 255, 255, 0.4)` / `rgba(0, 0, 0, 0.36)` | none | none | only here |
| behind the page | none | `#6f6f6f` / `#e6e6e6` | `#1b1b1b` / `#ffffff` | **no** |

<!-- /count -->

Dark / light. `--sp-accent` is the same as `--mv-accent` by copying, not by a link: a host that changes one does not change the
other. `--mv-scroll` is missing from the list at the top of `viewer.css`, and `--mv-axis` is internal in spite of its public name.

### The XAML

<!-- count:xaml -->

| XAML file | Theme colours | Colours written out | Named styles | Font sizes | Corners | Spacings |
|---|---|---|---|---|---|---|
| App.xaml | 2 | 0 | - | - | - | - |
| MainWindow.xaml | 4 | 0 | - | 12, 16 | 8 | 0, 6, 10, 14, 16, 24 |
| Views/AboutPage.xaml | 1 | 0 | TitleTextBlockStyle | - | - | 14, 16, 20, 28 |
| Views/DwgPage.xaml | 6 | 0 | AccentButtonStyle, SubtitleTextBlockStyle, CardBorderStyle, BodyStrongTextBlockStyle | 14, 40 | 8 | 0, 2, 4, 8, 10, 12, 14, 16 |
| Views/ModelPage.xaml | 5 | 0 | AccentButtonStyle, SubtitleTextBlockStyle | 14, 40 | 8 | 4, 8, 12, 16 |
| Views/ModelViewer.xaml | 1 | 0 | - | - | - | 24 |
| Views/SettingsPage.xaml | 1 | 0 | TitleTextBlockStyle | - | - | 12, 14, 16, 20, 28 |
| Views/SheetPage.xaml | 5 | 0 | AccentButtonStyle, SubtitleTextBlockStyle | 14, 40 | 8 | 4, 6, 8, 12, 16 |

<!-- /count -->

- No colour is written out. The three work pages draw their frame by hand (`Border CornerRadius="8"`, `ModelPage.xaml:59`,
  `SheetPage.xaml:97`, `DwgPage.xaml:59`) instead of `CardBorderStyle` from `App.xaml:17`.
- Work pages have 16,8,16,16 around them, Inställningar and Om 28,16,28,20.
- `DwgPage.xaml.cs:244` takes a brush once from the app's resources, so the property names keep the old colour if the theme
  changes while the panel is open. Read in the code, not tried.

## 3 · Each kind of control

<!-- count:kinds -->

| Kind | Measured | Different looks (dark) | Heights | Font sizes | Corners |
|---|---|---|---|---|---|
| icon button | 7 | 7 | 15, 18, 26, 30, 32 | 13px, 13.3333px, 15px | 3px, 4px, 6px |
| toggle | 14 | 9 | 26, 30, 32 | 13px, 13.3333px | 4px, 6px, 8px |
| button | 15 | 12 | 19, 20, 21, 22, 24, 26, 56 | 11px, 12px, 13px, 15px | 4px, 6px, 10px |
| close button | 7 | 7 | 11, 16, 18, 20, 22, 24, 26 | 11px, 13px, 14px, 15px, 16px | 4px |
| select | 4 | 4 | 24, 27, 28 | 13px | 4px |
| slider | 4 | 1 | 16 | 13.3333px | 0px |
| checkbox | 4 | 2 | 13 | 13.3333px | 0px |
| menu item | 4 | 4 | 26, 28 | 13px | 4px |
| list row | 10 | 8 | 21, 22, 23, 25, 26, 28, 30, 31 | 13px | 0px, 4px, 6px |
| panel | 13 | 11 | - | 13px, 16px | 0px, 6px, 8px |
| menu | 4 | 3 | - | 13px | 6px, 8px |
| loading | 2 | 1 | 30 | 12px | 999px |
| field | 9 | 8 | 19, 22, 24, 26, 27, 44 | 11px, 12px, 13px | 0px, 4px |
| tab | 1 | 1 | 27 | 13px | 5px 5px 0px 0px |
| dialog | 1 | 1 | - | 13px | 8px |
| empty | 3 | 3 | - | 13px | 0px |
| badge | 2 | 2 | 14, 22 | 10px, 13px | 7px, 12px |
| error | 2 | 2 | 17, 18 | 13px | 0px |

<!-- /count -->

"Looks" are different combinations of height, padding, font, corner, border, ground, colour, shadow and opacity.

### The 3D viewer in two tabs

<!-- count:tabs -->

| 3D viewer's control | In Modell | In Ritning |
|---|---|---|
| Rail button | padding 0px, 13.3333px, corner 6px, border none, ground transparent | padding 3px 8px, 13px, corner 4px, border #ffffff/10%, ground #ffffff/5% |
| Rail toggle: filter | padding 0px, 13.3333px, corner 6px, border none, ground transparent | padding 3px 8px, 13px, corner 4px, border #ffffff/10%, ground #ffffff/5% |
| Rail toggle: layers | padding 0px, 13.3333px, corner 6px, border none, ground transparent | padding 3px 8px, 13px, corner 4px, border #ffffff/10%, ground #ffffff/5% |
| Section tool: Plan | padding 0px 9px, corner 6px, ground transparent | padding 3px 8px, corner 4px, ground #ffffff/5% |
| Section tool: Box | padding 0px 9px, corner 6px, ground transparent | padding 3px 8px, corner 4px, ground #ffffff/5% |
| Section tool: X | padding 0px 9px, 13px 600, corner 6px, border #ffffff/8%, ground transparent | padding 3px 8px, 13px, corner 4px, border #ffffff/10%, ground #ffffff/5% |
| Section tool: flip | padding 0px 9px, corner 6px, border transparent, ground transparent | padding 3px 8px, corner 4px, border #ffffff/10%, ground #ffffff/5% |
| Panel button (Rensa) | padding 0px 8px, border #ffffff/8%, ground transparent | padding 3px 8px, border #ffffff/10%, ground #ffffff/5% |
| Info panel close | height 24, ground transparent | height 26, ground #ffffff/5% |
| Panel select | padding 0px, border #ffffff/8%, ground #2c2c2c/92% | padding 3px 8px, border #ffffff/10%, ground #ffffff/5% |
| Right-click menu item | padding 0px 10px, border none, ground transparent | padding 3px 8px, border #ffffff/10%, ground #ffffff/5% |

<!-- /count -->

The first column is what a portal shows too. A button that is lit also loses its accent under the pointer in Ritning.

### States

<!-- count:states -->

| Kind | Measured | Hover | Pressed | Keyboard focus | On | Disabled |
|---|---|---|---|---|---|---|
| icon button | 7 | yes 7 | as hover 7 | accent ring 2px 4, browser's own 2, **none** 1 | yes 2 | **none** 2, yes 5 |
| toggle | 14 | yes 14 | as hover 14 | accent ring 2px 10, browser's own 4 | yes 11, **none** 3 | **none** 5, yes 9 |
| button | 15 | yes 14, **none** 1 | as hover 15 | browser's own 15 | - | **none** 2, yes 13 |
| close button | 7 | yes 7 | as hover 7 | browser's own 7 | - | **none** 2, yes 5 |
| select | 4 | **none** 1, yes 3 | as hover 4 | browser's own 4 | - | yes 4 |
| slider | 4 | **none** 4 | as hover 4 | browser's own 4 | - | yes 4 |
| checkbox | 4 | **none** 4 | as hover 4 | browser's own 4 | - | yes 4 |
| menu item | 4 | yes 4 | as hover 4 | background only 3, browser's own 1 | - | yes 4 |
| list row | 10 | yes 9, **none** 1 | as hover 10 | browser's own 9, **none** 1 | yes 2, **none** 1 | yes 1 |
| field | 9 | **none** 8, yes 1 | as hover 9 | browser's own 9 | - | **none** 8, yes 1 |
| tab | 1 | yes 1 | as hover 1 | browser's own 1 | yes 1 | - |

<!-- /count -->

- **Pressed** has no look of its own anywhere on the web pages. WinUI's buttons have one.
- **On, nothing seen:** Lager (rail, both tabs) and Färga. DWG's layer row fades when it is *off* instead.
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
| Dialog | One look for the page's own; `alert`/`confirm` at `sheet-page.js:365,1784,2683` |
| Toast | Only the shell's update message (`MainWindow.xaml:87`). The web pages write a line of text instead |
| Empty | Shell: icon 40, heading, text. Web: one grey line, with three different paddings |
| Loading | Thin bar in the shell's toolbar (DWG: a bar that only runs), a pill at the top of the viewer in portals, a ring in Inställningar. The sheet view sets the class `sv-loading` (`sheet-view.js:449`), which no stylesheet knows |
| Error | Orange text (query), red text (rule), grey text (dialog, `sheet.css:343`), an orange badge (tab) |
| Tooltip | The browser's own on the web, WinUI's in the shell |

<details><summary>Every measured control (dark)</summary>

<!-- count:looks -->

| Kind | Control | Page | Size | Font | Corner | Border | Ground | Text |
|---|---|---|---|---|---|---|---|---|
| badge | Tab warning | Ritning | 14 x 14 | 10px 700 | 7px | none | #e8735a | #2b2b2b |
| badge | Class chip | Ritning | 74 x 22 | 13px 600 | 12px | solid #ffffff/10% | #2b2b2b | #ffffff |
| button | Panel button (Rensa) | 3D viewer (Modell) | 52 x 26 | 13px 400 | 4px | solid #ffffff/8% | transparent | #ffffff |
| button | Panel button (Rensa) | 3D viewer (Ritning) | 52 x 26 | 13px 400 | 4px | solid #ffffff/10% | #ffffff/5% | #ffffff |
| button | Bar button | Ritning | 84 x 26 | 13px 400 | 4px | solid #ffffff/10% | #ffffff/5% | #ffffff |
| button | Use filter (Använd) | Ritning | 110 x 56 | 15px 600 | 6px | solid #ffffff/10% | #ffffff/5% | #ffffff |
| button | Dialog button | Ritning | 55 x 26 | 13px 400 | 4px | solid #ffffff/10% | #ffffff/5% | #ffffff |
| button | Dialog main button (Spara) | Ritning | 50 x 26 | 13px 400 | 4px | solid #e8735a | #ffffff/5% | #e8735a |
| button | Rule button (Redigera) | Ritning | 69 x 22 | 13px 400 | 4px | solid #ffffff/10% | #ffffff/5% | #ffffff |
| button | Measure panel button | Ritning | 64 x 22 | 12px 400 | 4px | solid #ffffff/10% | #ffffff/5% | #ffffff |
| button | Measure panel suggestion | Ritning | 340 x 24 | 12px 400 | 4px | solid transparent | #ffffff/5% | #ffffff |
| button | Add tab (+) | Ritning | 27 x 22 | 13px 400 | 4px | dashed #ffffff/10% | transparent | #ffffff/62% |
| button | Add group (+ Eller) | Ritning | 131 x 22 | 13px 400 | 4px | dashed #ffffff/10% | transparent | #ffffff/62% |
| button | Remove group | Ritning | 92 x 20 | 11px 400 | 4px | solid #ffffff/10% | transparent | #ffffff/62% |
| button | och | Ritning | 39 x 19 | 11px 600 | 10px | solid #ffffff/10% | #2b2b2b | #ffffff/62% |
| button | eller | Ritning | 54 x 26 | 13px 400 | 10px | solid transparent | transparent | #ffffff |
| button | Layer panel button (Alla) | DWG | 39 x 21 | 13px 400 | 4px | solid #ffffff/10% | transparent | #e8e8e8 |
| close button | Info panel close | 3D viewer (Modell) | 24 x 24 | 13px 400 | 4px | none | transparent | #ffffff/62% |
| close button | Info panel close | 3D viewer (Ritning) | 24 x 26 | 13px 400 | 4px | none | #ffffff/5% | #ffffff/62% |
| close button | Filter close | Ritning | 23 x 20 | 16px 600 | 4px | none | transparent | #ffffff/62% |
| close button | Tab close | Ritning | 18 x 16 | 14px 400 | 4px | none | transparent | #ffffff/62% |
| close button | Condition remove | Ritning | 24 x 18 | 14px 400 | 4px | none | transparent | #ffffff/62% |
| close button | Rule remove | Ritning | 24 x 22 | 15px 400 | 4px | none | transparent | #ffffff/62% |
| close button | Drawing close | DWG | 13 x 11 | 11px 400 | 4px | none | transparent | #9a9a9a |
| dialog | Klassificera / Uppslag | Ritning | - | 13px 400 | 8px | solid #ffffff/10% | #2b2b2b | #ffffff |
| empty | No model | Ritning | - | 13px 400 | 0px | none | transparent | #ffffff/62% |
| empty | No element picked | Ritning | - | 13px 400 | 0px | none | transparent | #ffffff/62% |
| empty | No rows | Ritning | - | 13px 400 | 0px | none | transparent | #ffffff/62% |
| error | Filter error | Ritning | - | 13px 400 | 0px | none | transparent | #e8735a |
| error | Rule failed | Ritning | - | 13px 600 | 0px | none | transparent | #dc2626 |
| field | Search, bar | Ritning | 140 x 26 | 13px 400 | 4px | solid #ffffff/10% | #ffffff/5% | #ffffff |
| field | Search, columns | Ritning | 91 x 26 | 13px 400 | 4px | solid #ffffff/10% | #ffffff/5% | #ffffff |
| field | Column format | Ritning | 46 x 19 | 11px 400 | 0px | inset #767676 | #ffffff | #000000 |
| field | Filter value | Ritning | 120 x 24 | 13px 400 | 4px | solid #ffffff/10% | #2b2b2b | #ffffff |
| field | Query text | Ritning | 375 x 44 | 12px 400 | 4px | solid #ffffff/10% | #ffffff/5% | #ffffff |
| field | Rule name | Ritning | 140 x 22 | 13px 600 | 4px | solid transparent | transparent | #ffffff |
| field | Measure value | Ritning | 94 x 24 | 13px 400 | 4px | solid #ffffff/10% | #ffffff/5% | #ffffff |
| field | Dialog field | Ritning | 268 x 26 | 13px 400 | 4px | solid #ffffff/10% | #ffffff/5% | #ffffff |
| field | Search layers | DWG | 218 x 27 | 13px 400 | 4px | solid #ffffff/10% | transparent | #e8e8e8 |
| icon button | Rail button | 3D viewer (Modell) | 32 x 32 | 13.3333px 400 | 6px | none | transparent | #ffffff |
| icon button | Section tool: flip | 3D viewer (Modell) | 38 x 30 | 15px 400 | 6px | solid transparent | transparent | #ffffff |
| icon button | Rail button | 3D viewer (Ritning) | 32 x 32 | 13px 400 | 4px | solid #ffffff/10% | #ffffff/5% | #ffffff |
| icon button | Section tool: flip | 3D viewer (Ritning) | 36 x 30 | 15px 400 | 4px | solid #ffffff/10% | #ffffff/5% | #ffffff |
| icon button | Columns gear | Ritning | 32 x 26 | 13px 400 | 4px | solid #ffffff/10% | #ffffff/5% | #ffffff |
| icon button | Row eye | Ritning | 18 x 18 | 13px 400 | 4px | none | transparent | #ffffff/62% |
| icon button | Column header icon | Ritning | 18 x 15 | 13px 400 | 3px | none | transparent | #ffffff/62% |
| loading | Progress pill | 3D viewer (Modell) | - | 12px 400 | 999px | solid #ffffff/8% | #2c2c2c/92% | #ffffff |
| loading | Progress pill | 3D viewer (Ritning) | - | 12px 400 | 999px | solid #ffffff/8% | #2c2c2c/92% | #ffffff |
| menu | Right-click menu | 3D viewer (Modell) | - | 13px 400 | 8px | solid #ffffff/8% | #2c2c2c/92% | #ffffff |
| menu | Right-click menu | 3D viewer (Ritning) | - | 13px 400 | 8px | solid #ffffff/8% | #2c2c2c/92% | #ffffff |
| menu | Column menu | Ritning | - | 13px 400 | 6px | solid #ffffff/10% | #2b2b2b | #ffffff |
| menu | Template menu | Ritning | - | 13px 400 | 8px | solid #ffffff/10% | #2b2b2b | #ffffff |
| menu item | Right-click menu item | 3D viewer (Modell) | 180 x 28 | 13px 400 | 4px | none | transparent | #ffffff |
| menu item | Right-click menu item | 3D viewer (Ritning) | 180 x 28 | 13px 400 | 4px | solid #ffffff/10% | #ffffff/5% | #ffffff |
| menu item | Column menu item | Ritning | 180 x 26 | 13px 400 | 4px | none | transparent | #ffffff |
| menu item | Template menu item | Ritning | 300 x 26 | 13px 400 | 4px | none | transparent | #ffffff |
| panel | Filter panel | 3D viewer (Modell) | - | 13px 400 | 8px | solid #ffffff/8% | #2c2c2c/92% | #ffffff |
| panel | Info panel | 3D viewer (Modell) | - | 13px 400 | 8px | solid #ffffff/8% | #2c2c2c/92% | #ffffff |
| panel | Rail | 3D viewer (Modell) | - | 16px 400 | 8px | solid #ffffff/8% | #2c2c2c/92% | #000000 |
| panel | Section tool | 3D viewer (Modell) | - | 13px 400 | 8px | solid #ffffff/8% | #2c2c2c/92% | #ffffff |
| panel | Filter panel | 3D viewer (Ritning) | - | 13px 400 | 8px | solid #ffffff/8% | #2c2c2c/92% | #ffffff |
| panel | Info panel | 3D viewer (Ritning) | - | 13px 400 | 8px | solid #ffffff/8% | #2c2c2c/92% | #ffffff |
| panel | Rail | 3D viewer (Ritning) | - | 13px 400 | 8px | solid #ffffff/8% | #2c2c2c/92% | #ffffff |
| panel | Section tool | 3D viewer (Ritning) | - | 13px 400 | 8px | solid #ffffff/8% | #2c2c2c/92% | #ffffff |
| panel | Measure panel | Ritning | - | 13px 400 | 6px | solid #ffffff/10% | #2b2b2b | #ffffff |
| panel | Filter panel | Ritning | - | 13px 400 | 0px | some sides | #2b2b2b | #ffffff |
| panel | Columns panel | Ritning | - | 13px 400 | 0px | some sides | #2b2b2b | #ffffff |
| panel | Properties panel | Ritning | - | 13px 400 | 0px | some sides | #2b2b2b | #ffffff |
| panel | Layers panel | DWG | - | 13px 400 | 8px | solid #ffffff/10% | #202020/94% | #e8e8e8 |
| select | Panel select | 3D viewer (Modell) | 294 x 28 | 13px 400 | 4px | solid #ffffff/8% | #2c2c2c/92% | #ffffff |
| select | Panel select | 3D viewer (Ritning) | 294 x 28 | 13px 400 | 4px | solid #ffffff/10% | #ffffff/5% | #ffffff |
| select | Bar select | Ritning | 77 x 27 | 13px 400 | 4px | solid #ffffff/10% | #ffffff/5% | #ffffff |
| select | Filter builder select | Ritning | 130 x 24 | 13px 400 | 4px | solid #ffffff/10% | #ffffff/5% | #ffffff |
| tab | Template tab | Ritning | 86 x 27 | 13px 400 | 5px 5px 0px 0px | some sides | transparent | #ffffff/62% |
| toggle | Rail toggle: filter | 3D viewer (Modell) | 32 x 32 | 13.3333px 400 | 6px | none | transparent | #ffffff |
| toggle | Rail toggle: layers | 3D viewer (Modell) | 32 x 32 | 13.3333px 400 | 6px | none | transparent | #ffffff |
| toggle | Section tool: Plan | 3D viewer (Modell) | 68 x 30 | 13px 400 | 6px | solid #ffffff/8% | transparent | #ffffff |
| toggle | Section tool: Box | 3D viewer (Modell) | 66 x 30 | 13px 400 | 6px | solid #ffffff/8% | transparent | #ffffff |
| toggle | Section tool: X | 3D viewer (Modell) | 28 x 30 | 13px 600 | 6px | solid #ffffff/8% | transparent | #d9302c |
| toggle | Rail toggle: filter | 3D viewer (Ritning) | 32 x 32 | 13px 400 | 4px | solid #ffffff/10% | #ffffff/5% | #ffffff |
| toggle | Rail toggle: layers | 3D viewer (Ritning) | 32 x 32 | 13px 400 | 4px | solid #ffffff/10% | #ffffff/5% | #ffffff |
| toggle | Section tool: Plan | 3D viewer (Ritning) | 66 x 30 | 13px 400 | 4px | solid #ffffff/8% | #ffffff/5% | #ffffff |
| toggle | Section tool: Box | 3D viewer (Ritning) | 64 x 30 | 13px 400 | 4px | solid #ffffff/8% | #ffffff/5% | #ffffff |
| toggle | Section tool: X | 3D viewer (Ritning) | 28 x 30 | 13px 400 | 4px | solid #ffffff/10% | #ffffff/5% | #ffffff |
| toggle | Bar toggle: Filter | Ritning | 46 x 26 | 13px 400 | 4px | solid #ffffff/10% | #ffffff/5% | #ffffff |
| toggle | Bar toggle: Färga | Ritning | 49 x 26 | 13px 400 | 4px | solid #ffffff/10% | #ffffff/5% | #ffffff |
| toggle | Mät yta | Ritning | 62 x 26 | 13px 400 | 4px | solid #ffffff/10% | #2b2b2b | #ffffff |
| toggle | Moon (white paper) | DWG | 32 x 32 | 13.3333px 400 | 8px | solid #ffffff/10% | #202020/94% | #e8e8e8 |

<!-- /count -->

</details>

### Icons

<!-- count:icons -->

| Icons | Count | Which |
|---|---|---|
| Drawn (SVG), by grid / size / line | 12 | 24x24 / 16 / 1.8: 1; 24x24 / 18 / filled: 1; 24x24 / 18 / 1.6: 1; 16x16 / 16 / 1.3: 3; 16x16 / 14 / 1.2: 1; 16x16 / 14 / 1.2/1.4: 1; 16x16 / 11 / 1.3: 1; 16x16 / 10 / 1.6: 1; 16x16 / 11 / filled: 1; 16x16 / 15 / filled: 1 |
| Characters used as icons | 17 | ✕ close 1, ✕ (as a code) close 1, ▾ open 1, ▸ closed 1, ⠿ drag grip 2, × close 5, ✓ done 4, ✗ failed 1, ↑ move 1, ↓ move 1, Σ sum 1, ▼ sorted 1, ▲ sorted 1, ƒ format 1, ⇄ classified 1, ⌄ open 1, › closed 1 |
| Windows' icon font (XAML) | 14 | E8A5 5, E711 4, F158 4, E81E 3, E774 2, E777 2, E8E5 2, E9A6 2, E790 1, E80F 1, E8EC 1, E8FD 1, E946 1, E9D9 1 |

<!-- /count -->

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

<!-- count:contrast -->

| Control | Page | State | Dark | Light | Needs |
|---|---|---|---|---|---|
| Section tool: X | 3D viewer (Modell) | rest | **2.95** | 4.60 | 4.5 |
| Section tool: X | 3D viewer (Modell) | hover | **2.30** | **4.12** | 4.5 |
| Bar toggle: Filter | Ritning | on | **4.25** | 4.66 | 4.5 |
| Mät yta | Ritning | on | 5.83 | **2.35** | 4.5 |
| Dialog main button (Spara) | Ritning | rest | **4.07** | 4.69 | 4.5 |
| Dialog main button (Spara) | Ritning | hover | **3.82** | **4.10** | 4.5 |
| och | Ritning | hover | **3.28** | **4.20** | 4.5 |
| Row eye | Ritning | rest | **2.90** | **2.28** | 3 |
| Column header icon | Ritning | rest | **2.65** | **2.09** | 3 |
| Tab warning | Ritning | rest | **3.53** | **3.49** | 4.5 |
| Rule failed | Ritning | rest | **2.52** | 4.78 | 4.5 |
| Rule passed | Ritning | rest | **4.30** | **3.18** | 4.5 |
| Measured area | Ritning | rest | 5.83 | **2.35** | 4.5 |

<!-- /count -->

Muted text is fine everywhere (5 or more). Floating panels are see-through, but hold over any model:

<!-- count:behind -->

| Text | Dark: over the app | over white | over black | Light: over the app | over white | over black |
|---|---|---|---|---|---|---|
| 3D panel text | 14.03 | 10.88 | 14.65 | 16.80 | 16.85 | 14.72 |
| 3D panel muted text | 6.37 | 5.32 | 6.56 | 5.68 | 5.69 | 5.45 |
| 3D text on accent | 7.03 | 7.03 | 7.03 | 4.74 | 4.74 | 4.74 |
| DWG panel muted text | 5.76 | 4.87 | 5.92 | 5.50 | 5.51 | 5.04 |

<!-- /count -->

<!-- count:edges -->

| Outline of buttons, selects and fields against the page | Dark | Light | Needs |
|---|---|---|---|
| 37 controls with a solid border | 1.28 to 4.94 (middle 1.37) | 1.25 to 4.50 (middle 1.31) | 3, where the outline is all that shows the control |

<!-- /count -->

The thin outlines are weak by design, as WinUI's are. It matters for empty fields and unlit toggles, where little else shows the control.

### Smaller than 24 px

<!-- count:targets -->

| Control | Page | Size |
|---|---|---|
| Drawing close | DWG | 13 x 11 |
| Panel checkbox | 3D viewer (Modell) | 13 x 13 |
| Panel checkbox | 3D viewer (Ritning) | 13 x 13 |
| Table checkbox | Ritning | 13 x 13 |
| Layer checkbox | DWG | 13 x 13 |
| Column header icon | Ritning | 18 x 15 |
| Tab close | Ritning | 18 x 16 |
| Row eye | Ritning | 18 x 18 |
| Condition remove | Ritning | 24 x 18 |
| och | Ritning | 39 x 19 |
| Column format | Ritning | 46 x 19 |
| Remove group | Ritning | 92 x 20 |
| Filter close | Ritning | 23 x 20 |
| Layer panel button (Alla) | DWG | 39 x 21 |
| Rule button (Redigera) | Ritning | 69 x 22 |
| Measure panel button | Ritning | 64 x 22 |
| Add tab (+) | Ritning | 27 x 22 |
| Add group (+ Eller) | Ritning | 131 x 22 |
| Rule remove | Ritning | 24 x 22 |
| Rule name | Ritning | 140 x 22 |
| Measure value | Ritning | 94 x 24 |

<!-- /count -->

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

The shells are alike: Mica, the same title bar and menu, "no colours of our own", the same update message and 8 px cards. The menu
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

## Not verified

- The shell was read, not run; no XAML control was measured.
- The web pages were measured in Edge, not in the app's WebView2 (same engine).
- Windows' high contrast mode, screen readers and scaling other than 100 % were not tried.
- The portals were read at `origin/main`, not opened.
