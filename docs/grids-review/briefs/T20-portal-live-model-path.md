# Follow-up: do grids reach the page the way the LIVE portal loads its models?

Your change is committed and pushed to the portal's `main` (operan-pulse-portal 978ec6c8,
fresenius-project-portal 56bc0be). One question is left before this is called done, and it
needs your context. **No code changes: a report.**

1. **How does this portal load models in production?** An IFC converted in the browser and
   cached, a `.frag` built on a server, or both? Name the code (file:line). For a server-built
   `.frag`: where is it built, and with which `@thatopen/fragments` version? Read-only: the
   portal repository. For whatever bakes the files you may read
   `C:\Users\vilhe\source\repos\bim-pipeline` and Modellvisaren's `docs/BESLUT.md` entry 20,
   but **change and run nothing there**. The user said: no exports, nothing in bim-pipeline.
2. **If production opens a server-built `.frag`:** Modellvisaren 1.0.74 then draws grids from
   what fragments itself stores in the `.frag` (straight axes only; curved axes are left out),
   and only if the conversion that built the `.frag` stores grid items at all. Test it
   locally: build a `.frag` from
   `C:\Users\vilhe\source\repos\Modellvisaren\viewer\test\fixtures\grids-ifc4.ifc` the way
   production does, with the same fragments version, in a temp folder of your own (no server,
   no pipeline run, nothing uploaded). Open it in your harness the way the portal opens a
   `.frag` (no IFC at hand), grids on. Does the grid show? Which axes are missing? What does
   `gridReport()` say? Is the `#` there?
3. **If you cannot reproduce the server's build locally,** say exactly what is missing, and
   test the nearest thing you can (a `.frag` converted by the viewer's own importer, opened
   bare), saying plainly that this is what you tested.

Same rules as before: nothing under `C:\Users\vilhe\Byggstyrning\`, OneDrive or `~/DC`, no
`.rvt`, second monitor only, no commits, no deploys, do not disturb the other sessions or
their ports. Clean up your harness afterwards and leave the worktree as committed.

Report, STATUS first, at most ~120 words:

```
STATUS: done | partial | blocked
LOADS: <how the live portal gets its models, file:line>
BAKED: <where, which fragments version>, or "in the browser"
BARE FRAG: <grid shows / does not show; missing axes; gridReport; the # switch>
GAP: <what a model with a grid would need for its grid to appear on the live portal, if anything>
```
