# One look for Modellvisaren: the plan

2026-12-25, against version 1.0.76 (35f4aad). Agreed 2026-12-25: built on our branch, not released.
Nothing here is built yet. Numbers come from [INVENTORY.md](INVENTORY.md)
(counted by `tools/design-system/inventory.mjs`) and [FINDINGS.md](FINDINGS.md) (by hand).

Three pictures, today beside proposed, in `.orchestrator/design-system/pictures/trial/` in the main checkout:
`viewer-filter-dark.png`, `qto-dialog-dark.png`, `accent-light.png`. They are the real pages with trial CSS on top.
Everything as it looks today, 250 pictures: `../INDEX.md` beside that folder; start with its contact sheets.

## In short

**Give the three web views the Windows look the app's frame already has, from one set of named values.
Shared values and parts first, then the reference page, then the views Modell, QTO and DWG.** Buttons become
calmer, "on" always looks the same, the accent follows Windows, and orange stays the default for the portals.

| | Today | After |
|---|---|---|
| Sets of colour names | 3 (`--mv-*`, `--sp-*`, `--dw-*`) | 1 |
| Looks of a hand-made button | 27, on 82 buttons | 4: button, main button, tool button, close |
| Ways to show "on" | 7 | 1 (X/Y/Z keep their axis colours) |
| Text sizes / corners / shadows | 11 / 14 / 11 | 4 / 3 / 2 |
| Menus / close buttons / focus rules | 3 / 5 / 5 | 1 / 1 / 1 |
| Weak contrasts / click targets under 24 px | 13 / 21 | 0 / only the 20 px icons in the table header |

## The steps

The mall's steps, sized for this app. "Files" are estimates of files changed by hand.

| Step | Here | The number that decides | Files | Visible? |
|---|---|---|---|---|
| 0 Count | **Done** | 85 files, 31 figures | 0 | no |
| 1 Budget | **Smaller** | 8 of the 31 figures | 3 | no |
| 2 Groundwork | **Smaller**: the plain faults | 9 faults | 8 | yes, small |
| 3 One set of values | **Do** | 3 sets, 7 roles named twice | 8 | no |
| 4 Frame, table, dialog | **Mostly skip** | 1 table, 1 dialog; 4 Windows message boxes | 2 | 4 boxes |
| 5 The rest of the parts | **Do** | 0 shared parts, 27 button looks | 10 | with step 7 |
| 6 A look per customer | **Skip** | the 12 `--mv-*` names already do it | 0 | no |
| 7 The new look | **Do**, view by view | 13 weak contrasts, 7 "on" looks | 8 | **yes** |

The order is in *Build order*, last.

### 0 and 1. Count, then a budget that stops new variants
The count is done; `node tools/design-system/inventory.mjs --check` fails if it no longer matches the code. The budget:
Eight figures: button looks, field looks, menus, close buttons, "on" looks, focus rules, colours written outside the
set, and text sizes. It counts **kinds**, never how many buttons there are, so new features are free if they use the
parts. A rise fails with the name of what is new; a fall must be recorded. Run it with the viewer's tests, which
`new_release.ps1` already runs, so it stops a release.

### 2. Plain faults
Each is wrong whatever look is chosen. They are the first commit of the step that owns the file, so they can be
released alone if needed.

| Fault | Where |
|---|---|
| **Lager** looks the same open and shut; Filter and Lager don't tell a screen reader they are on | `viewer/viewer.css:311` |
| **Färga** looks the same on and off; the rule for its gear no longer applies | `viewer/sheet.css:244`, `table.js:242` |
| White fields, boxes and lists in dark: the pages never tell the browser they are dark | `viewer.css`, `sheet.css:205,271` |
| Closing a drawing: a 13 x 11 px target | `viewer/drawing.css` |
| Failed-rule red (2.52:1) and the eye and header icons (2.1 to 2.9:1) are too faint; text needs 4.5, icons 3 | `sheet.css` |
| No visible focus on header icons and property set headings | `sheet.css:117,306` |
| The loading text has no style; 7 classes are dead | `sheet.css` |
| Inställningar and Om lack the centring the sister apps have | `SettingsPage.xaml:10`, `AboutPage.xaml:10` |
| The README's font advice, `--mv-font: inherit`, doesn't work (see *The portals*) | `viewer/lib/README.md` |

**Repaired separately (DS7, another session):** DWG property names white on white, the DWG area's dark empty text in a
light app, Mät yta ignoring clicks, no message when a model fails to open in QTO, Eget fönster white in dark, and the
cut-off table head with nothing open. Yellow text on white in a drawing is the drawing's own colour and is left alone.

### 3. One set of values
`--sp-*` and `--dw-*` move onto the `--mv-*` names **at today's values**, so before and after pictures must be
identical. The QTO page's general button rule is also kept out of the 3D view: it is why 11 viewer controls differ
between the Modell and QTO tabs.

### 4 and 6. Mostly nothing
The frame is WinUI and close to the sister apps, and there is one table and one dialog already. Only the four Windows message boxes (`sheet-page.js:365,1784,2678,2683`) move into that dialog.
A look per customer is skipped: a portal already sets colours, font and selection through 12 names.

### 5. The rest of the parts
CSS classes and small functions, no framework: button, close, menu, on/off, field, row. Each view takes them up when
its turn comes in step 7, and the old rules are deleted in the same change.

### 7. The new look

**What a colour means**

| Colour | Means | Never means |
|---|---|---|
| Accent | on, chosen, or the one main button | a warning, an error, "already in the table" |
| Yellow, green, red | warning, OK, error, always with a sign or text too | on |
| Selection blue, found amber, checked green, grid teal, axis and group colours | things in the drawing and model; unchanged | buttons |

**The values.** Names marked + are new; the rest exist.

| Name | Dark | Light |
|---|---|---|
| `--mv-text` | `#ffffff` | `#1a1a1a` |
| `--mv-muted` | white 77 % (today 62) | black 62 % (today 60) |
| `--mv-surface`, floating | `rgba(44,44,44,.96)` | `rgba(251,251,251,.97)` |
| `--mv-solid` +, docked | `#2c2c2c` | `#fbfbfb` |
| `--mv-head` +, table header | `#323232` | `#f3f3f3` |
| `--mv-border` | white 10 % | black 12 % |
| `--mv-control` +, button and field | white 6 % | white 70 % |
| `--mv-hover` | white 9 % | black 5 % |
| `--mv-pressed` + | white 4 % | black 3 % |
| `--mv-accent`, in the app | Windows'; default blue `#4cc2ff` | Windows'; default blue `#0067c0` |
| `--mv-accent`, library default | `#e8735a`, as today | `#c24e35`, as today |
| `--mv-on-accent` | `#000000` | `#ffffff` |
| `--mv-success` + | `#6ccb5f` | `#0f7b0f` |
| `--mv-warning` + | `#fce100` | `#9d5d00` |
| `--mv-error` + | `#ff99a4` | `#c42b1c` |
| `--mv-cut` + | follows the accent; orange in the app | same |
| `--mv-scroll`, thin everywhere | white 40 % | black 36 % |
| `--mv-selection` | `#2f80ff`, as today | same |

Contrast, computed on the docked surface: muted text 8.9 dark and 6.1 light; success, warning and error 5.1 or
more; text on default blue 10.5 and 5.7, on orange 7.0 and 4.7.

| Kind | Values |
|---|---|
| Text | Segoe UI Variable, from Windows (BESLUT 5, offline). 12, 13, 14, and 18 for a big number. Weight 400 or 600 |
| Corners (`--mv-radius`) | 4 controls, 8 panels, menus and dialogs, round for dots |
| Heights | 32 rail and section tool, 28 bars, fields and menu rows, 24 small in rows, 20 icons in the table header |
| Spacing | 2, 4, 6, 8, 12, 16 |
| Shadows (`--mv-shadow`) | one for floating things (`0 4px 16px`, black 22 %), one for dialogs |
| Focus | 2 px ring in the text colour, so it shows on any accent. In menus: the hover ground |
| Movement | 120 ms; none if Windows asks for less |

**One look per part**

| Part | Look |
|---|---|
| Button, main button | Quiet fill, thin line, 28 high. Main (Spara, Använd): filled accent, same height |
| Icon and tool button | Flat, no outline; ground on hover |
| On/off | Filled accent when on: rail, Filter, Lager, Färga, Globalt filter, Mät yta |
| Close | One flat cross, at least 24 px |
| Field, list, tick | Same fill, line and height as a button; ticks 16 px in the accent |
| Menu | One, corner 8, rows of 28 |
| Panel | Floating (shadow) or docked (line, no shadow); one heading style |
| Row | Ground on hover; a found row keeps its amber |
| Tab | Accent line on top when chosen; a warning is an outlined yellow sign, not a filled red dot |
| Dialog | Corner 8, main button to the right |
| Toast (short message) | Corner 8, sign and text, status colour on the sign only |
| Empty, loading, error | One muted line; loading adds a spinner; an error uses the error colour and says what to do |

In QTO's property pane, a property already in the table becomes bold instead of orange, since orange there reads as a
fault.

**The accent.** Take Windows' accent, as Rumsdata does. The frame around our views already uses it, so today the app
shows two accents side by side: on this PC a red *Lägg till* next to burnt-orange buttons, on a PC with default
Windows blue next to orange. The shell sends the colour with the theme and again when it changes.
- **For orange:** it is recognisable, and it never collides with the selection blue.
- **The cost:** with default Windows the accent and the selection are both blue. They sit on different things
  (buttons against model), and the section cut stays orange through `--mv-cut`, so a cut isn't taken for a selection.
- **On this PC** the dark theme will hardly change: its Windows accent is `#f38064`, close to our orange. In light it
  becomes `#c21c14`, near the error red, which is one reason errors always carry a sign and text.
- **Pictures:** `accent-dark.png`, `accent-light.png`.
- **Because an accent can be red** (measured in light: this PC's accent and the error red are nearly the same, OKLab
  distance 2), the two are kept apart by shape, never by colour alone: a filled ground is only ever the accent (on, or the
  main button); an error or warning is never a filled ground, always a sign and words on the ordinary ground.
- **A fixed blue in the whole app was weighed and turned down:** it would tell red and error apart better (distance 33), but
  the app and its sisters follow Windows on purpose (the note in `App.xaml`), and that decision stands.

## The design system page

Not built. It mirrors the portal's `/design`: a page in the viewer's own test bench, not in the installed app.
- **Shows** every value and every part in all its states, dark and light, with how often each is used.
- **Stays true** because it uses the real stylesheets and functions, reads values from the source and counts from
  `inventory.json`, and a test fails when a part has no example.
- **When:** right after the shared values and parts exist, before the views are restyled.

## The portals

**Nothing changes until a portal installs a newer viewer version.** Published versions are never altered (BESLUT 18).

| | Operan, IFC-modeller (on 1.0.76) | Byggstyrning Portalen (on 1.0.74) |
|---|---|---|
| Will see | Flat section-tool buttons, corners 4 instead of 6, Lager lit when open, 16 px ticks, rows about 2 px taller | The same |
| Stays as is | Its own surfaces, text, amber selection; our orange accent | Its dark accent on the project views; our orange on the start page |
| To check when upgrading | Its rules for the section box | The Nattläge row it adds to Filter; its fixed positions, 66 and 76 px |

Operan also keeps two copies of older viewer code (`public/ritning/`, `src/legacy/viewer/`), which do not follow. The
Nobel hub hides the viewer's controls and should see almost nothing; that was not tried.

**Theirs to set:** the 12 `--mv-*` names, as today. The new names are optional.

**Must not be renamed:** the 12 names; `--_mv-border`; `.mv-root[data-theme]`; `.mv-rail`, `.mv-tool`, `.mv-section`,
`.mv-tool-title`, `.mv-panel`, `.mv-panel-head`, `.mv-panel-subhead`, `.mv-filter-row`, `.mv-filter-name`,
`.mv-filter-list`, `.mv-info`, `.mv-menu`, `.mv-progress`, `.mv-stage.measuring`; `data-mv="filter"` and
`data-mv="section-box"`. A test should hold this list.

**The font trap.** Our README tells portals to write `--mv-font: inherit`. In CSS that means "inherit the variable",
which is empty, so the portal's font never arrives. We fix the README (step 2). Each portal then changes one line to
name its font, for example `var(--font-sans)`; Byggstyrning Portalen's design branch already has. That line is theirs.

## Clashes

- **The That Open upgrade** (`upgrade-thatopen-3.6`) touches no CSS, no QTO file and no app file. It meets this plan in
  `viewer.js` (2 lines there), `lib/README.md`, `BESLUT.md` and `test/canary/run.mjs`. Whichever
  merges second takes the other in; the overlap is a few lines.
- **Large files:** `viewer.js` (4,255 lines) and `sheet-page.js` (3,067) are where other sessions also work. Each has
  one owner below. This plan does not split them.
- **Decisions that stand:** the cut's colour (BESLUT 12, 19), offline fonts (5), unchanging library versions (18),
  amber for found, green for checked, and the globe lit while orbiting (README). Nothing here reverses one. The
  accent and the single set of values become new decisions in step F.

## Decided

The user left the choices to us on 2026-12-25 ("just make the most logical").

1. **Accent: Windows' colour in the app; orange stays the portals' default.** The frame already uses Windows' accent,
   so anything else leaves two accents side by side.
2. **How far: the full calmer look.** Fixing only the faults would leave 27 button looks to grow from.
3. **Order: shared parts, reference page, then the views, faults first in each.** The views can then be done at the
   same time, and nobody opens the same file twice.
4. **A new kind of button stops a release**, unless let through with a written reason. A warning would be ignored.

## Not verified

- The pictures use trial CSS on the real pages, outside the installed app. The portal pictures are reproduced pages
  with the viewer and each portal's own settings, not the live portals.
- Sending Windows' accent to the views is designed, not tried. Accents other than default blue and this PC's red have
  not been checked for contrast.
- Toasts and loading states have no trial picture. File counts are estimates.

## Build order

On branch `claude/design-system`, no release. Steps in the same round share no files, so different people can do them
at once, each in their own worktree. New files are marked +.

| Round | Step | Files, owned by that step alone | Done when |
|---|---|---|---|
| 1 | **A. Values and parts** | `viewer/tokens.css` +, `viewer/parts.css` +, `viewer/src/parts.js` +, `viewer/test/parts.test.mjs` +, `viewer/build.mjs`; the three `.html`; the variable blocks in `viewer.css`, `sheet.css`, `drawing.css` | All three views read one set, at today's values: pictures before and after are identical. The parts exist with their new look but no view uses them. The library still ships one `viewer.css`. A test holds the names that must not be renamed |
| 1 | **B. The app's frame** | `ModelViewer.xaml.cs`, `DwgPage.xaml.cs`, `SettingsPage.xaml`, `AboutPage.xaml` | The app builds; DWG names readable in light; both pages centred; the accent is sent at start and on change |
| 1 | **C. The budget** | `tools/design-system/budget.json` +, `viewer/test/budget.test.mjs` + | Passes at today's 8 figures; a made-up new button look fails it by name |
| 2 | **D. The reference page** | `viewer/design.html` +, `viewer/src/design-page.js` +, `viewer/harness.mjs`, `viewer/test/design-page.test.mjs` + | Every value and part shown, dark and light; the test fails when an example is removed; the page is not in the app's build |
| 3 | **E1. Modell** | `viewer.css`; in `src/`: `viewer.js`, `page.js`, `markup.js`, `context-menu.js`, `filter-panel.js`, `info-panel.js`, `gizmo.js`; `lib/README.md`, `lib/index.d.ts` | Faults fixed; old rules gone; the cut stays orange; the README's font advice is right; pictures checked on Modell and on both portal pages |
| 3 | **E2. QTO** | `sheet.css`, all of `src/sheet/` | Faults fixed; old rules and 7 dead classes gone; the 4 Windows boxes are the page's dialog |
| 3 | **E3. DWG** | `drawing.css`, `src/drawing-page.js` | Faults fixed; old rules gone; close is at least 24 px |
| 4 | **F. Together** | `inventory.json`, `INVENTORY.md`, `budget.json`, `docs/BESLUT.md`, `FINDINGS.md`, `PLAN.md` | See below |

**Rules that keep the steps apart**
- **A first agrees the names** of the values, classes and functions, so B and C can start the same day.
- **A and B share one message:** the page address and the `settings` message gain `accent` and `onAccent`, both `#rrggbb`.
  `parts.js` has the one function that applies them; each view calls it in its own step. Until then they are ignored.
- **DS7 first:** it edits `viewer.js`, the QTO and DWG scripts and `DwgPage.xaml.cs`. E1 to E3 start from its result;
  C and D don't touch its files; B follows it in the same worktree.
- **After A, nobody else edits A's new files, `build.mjs` or the `.html` pages.** A missing part is asked for, and A's owner adds it.
- **Only F runs the inventory for keeps**, since every step changes its figures. When A and C are
  joined, whoever joins them records the new parts in the budget once, with the reason. After that, in rounds 2 and 3
  it may fall without being recorded, never rise.
- **QTO contains the 3D view**, so E2's pictures are taken again once E1 is in.

**F is done when** the viewer's tests, the type check, the build and the canary pass; the figures under *In short* are
reached and recorded as the new budget; every view is photographed dark and light in the real app; and the accent and
the single set of values are written into BESLUT.md. Then the user sees the pictures. Release is a separate yes.
