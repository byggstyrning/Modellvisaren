# Lighter models for the iPad

An iPad 10 (4 GB) cannot open the biggest models: iOS stops the page while the model opens
("Sidan stängdes av iOS ... troligen för att minnet tog slut"). Measured 2026-11-24 on the Operan A1
models (AB018000): BEVARAS (1.34 GB IFC, 95.5 MB frag) peaked at 4.4 GB in the web page on a PC.

`ifc_lighten.py` makes a lighter copy of the IFC before it is converted: every faceted face set
(IfcClosedShell, IfcOpenShell, IfcConnectedFaceSet) over `--min` faces is triangulated (earcut,
holes kept) and decimated with quadric simplification to `--ratio` of its faces. Everything else
(elements, GUIDs, properties, placements) is copied as it is. Needs `numpy`, `fast-simplification`
and `mapbox-earcut`.

    python ifc_lighten.py in.ifc out_iPad.ifc --min 300 --ratio 0.15

| AB018000 | IFC | frag | settings | iPad frag |
|---|---|---|---|---|
| 01_BEVARAS | 1338 MB | 95.5 MB | `--min 500 --ratio 0.15` (IFC 555 MB) | 44.8 MB |
| 02_NYTT | 326 MB | 28.3 MB | `--min 300 --ratio 0.15` | 20.3 MB |
| 03_RIVES | 200 MB | 22.2 MB | `--min 300 --ratio 0.15` | 18.2 MB |

The three iPad versions opened together on the iPad ("Öppna alla" on the project "AB018000 iPad").
The originals did not: BEVARAS alone failed, and BEVARAS_iPad with the original NYTT and RIVES
failed when the third was added. Seen loss: part of a thin outline at the terrace disappeared in
the overview; ornaments are coarser up close.

`memprobe.mjs` opens one server model in headless Edge and reports the memory of the browser's
processes (run on Windows with Edge installed; `node memprobe.mjs <server url> <model name>`).
