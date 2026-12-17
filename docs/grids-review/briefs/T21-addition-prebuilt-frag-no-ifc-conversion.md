# Addition to T21 (not a re-scope: everything in T21 stands)

I interrupted you only to hand you this before you get further. Carry on with T21 and include
the following in the same piece of work.

## What operan-pulse-portal showed

- Its `ifc-models` function hands each model a **server-built `.frag` with its IFC beside it as
  a fallback**; `ModelViewer.tsx` opens both together, the `.frag` first.
- With grids on and `UK0040208.ifc`, viewer 1.0.74 **ignores the `.frag`, downloads the IFC and
  converts it in the browser**: 26.5 s the first time for 259 MB, 4.2 s from the cache after.
  Operan's real IFCs are 0.2 to 1.4 GB.
- That is the cache rule's case 3 from my earlier direction ("no grids section, the `.frag`
  holds grid items, the IFC is at hand → convert that model again") reaching a place it was
  never meant for. The server bakes `.frag` files precisely so that browsers do not convert.
  The mistake is in my rule, not in how you built it.
- Opened bare, the same `.frag` gives what the Fresenius worker saw: `#` shown, `gridReport()`
  says 11 grids drawn, `fallback: "fragments"`, no line visible. That is T21's bug.

## The rule to build

1. **A `.frag` handed over by the host** (with or without an IFC beside it): draw the grids
   from what the `.frag` stores, through the fixed fallback. **Do not fetch or convert the IFC
   for the sake of grids.** Axes fragments left out are reported (`gridReport()`, the console,
   the `grids` event), never silently lost.
2. **One documented way for a host to ask for the full reading from the IFC** when it wants it
   (an option on `open` or on the viewer; your naming), **off by default**. With it on: what
   1.0.74 does today, convert that one model once and cache it.
3. **The viewer's own cache entries** (the app; a host that passes only an IFC) keep the rule
   as it is: an entry without our grids section whose model has grid items converts again.
4. **Tests in the canary for all three**, and for the first one assert that no request or read
   of the IFC is made at all.
5. **Docs:** lib README and typings (the new option), `UPGRADING.md` (a change from 1.0.74: a
   host that relied on the IFC being converted for grids now sets the option), BESLUT 32.

Say in your report if you think the default should be the other way round, and why; build it
as written unless it cannot work.
