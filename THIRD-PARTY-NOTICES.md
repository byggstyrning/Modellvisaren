# Third-party licences — Modellvisaren

Modellvisaren itself is licensed under the MIT License (see [`LICENSE`](LICENSE)). The shipped package
additionally contains third-party components under their own licences, listed below as they were read off,
not assumed. Same method as the sister apps Koordinatverktyget's and Taggverktyget's
`THIRD-PARTY-NOTICES.md`. This file is a factual record, not legal advice.

One component — **web-ifc**, the WebAssembly module the model view reads IFC with — is licensed under the
**Mozilla Public License 2.0 (MPL-2.0)**, which is copyleft per file. It ships unmodified and its source is
linked below (section 2). Everything else is under permissive licences.

**State on 2026-10-01.** Section 1 is read off `app/Modellvisaren.csproj` and the NuGet packages in the local
package cache. Section 2 is read off `viewer/node_modules` as `viewer/package-lock.json` pins it, and off an
esbuild metafile and the That Open packages' source maps for what actually ends up in the bundle. It has not
yet been checked against a built release package.

## 1 · The app (C#, WinUI 3)

| Component | Version | Licence | Read from | Source |
|---|---|---|---|---|
| **.NET 8 runtime** (self-contained, ships in the package) | 8.0 | MIT | the .NET project's licence | <https://github.com/dotnet/runtime> |
| **Windows App SDK** (`Microsoft.WindowsAppSDK`) | 1.8.260710003 | **Microsoft Software License Terms for the Windows App SDK** (proprietary) | the package's `license.txt` (`<license type="file">` in its nuspec) | <https://github.com/microsoft/WindowsAppSDK> |
| **CommunityToolkit.WinUI.Controls.SettingsControls** | 8.2.251219 | MIT | `<license type="expression">MIT</license>` in its nuspec | <https://github.com/CommunityToolkit/Windows> |
| **ACadSharp** (reads DWG and DXF; carries CSMath) | 3.8.35 | MIT | `<license type="expression">MIT</license>` in its nuspec | <https://github.com/DomCr/ACadSharp> |
| **Microsoft Edge WebView2** (the runtime that hosts the model view) | the version installed on the machine | Microsoft's distribution terms; **not part of this package** | — | <https://developer.microsoft.com/microsoft-edge/webview2/> |

The Windows App SDK's GitHub repository is MIT, but the NuGet package the app is built with carries
Microsoft's own licence terms, and that is what is recorded here. It is delivered **framework-dependent**
(`WindowsAppSDKSelfContained` is `false`): the framework package is installed separately by `Install.cmd`,
not carried in the app's payload.

## 2 · The model view (JavaScript and WebAssembly, in the package under `Assets\viewer\`)

`viewer/build.mjs` bundles `viewer/src/` with esbuild into `viewer.js` and copies two runtime files beside it:
`web-ifc.wasm` and the fragments worker (`fragments-worker.mjs`, from
`@thatopen/fragments/dist/Worker/worker.min.mjs`). It reads the licences of the four direct dependencies from
the installed packages at build time and writes them to `Assets\viewer\THIRD-PARTY.txt`. **If this table
disagrees with that file about those four, the file is right and this table is stale.**

### 2.1 Direct dependencies

| Component | Version | Licence | Read from | Source |
|---|---|---|---|---|
| **three** (three.js) | 0.184.0 | MIT | `license` in `package.json`; `LICENSE` ships and is copied to `Assets\viewer\three.LICENSE.txt` | <https://github.com/mrdoob/three.js> |
| **@thatopen/components** | 3.6.1 | MIT | `license` in `package.json`; **no licence text file ships with the package** | <https://github.com/ThatOpen/engine_components> |
| **@thatopen/fragments** | 3.6.2 | MIT | `license` in `package.json`; **no licence text file ships with the package** | <https://github.com/ThatOpen/engine_fragment> |
| **web-ifc** (`web-ifc.wasm` and its JavaScript API) | 0.0.77 | **MPL-2.0** | `license` in `package.json`; `LICENSE.md` ships and is copied to `Assets\viewer\web-ifc.LICENSE.txt` | <https://github.com/ThatOpen/engine_web-ifc> |
| **pdfjs-dist** (PDF.js: the Ritning page's `sheet.js`, and its worker, character maps, standard fonts, image decoders and colour profiles under `Assets\viewer\pdfjs\`) | 6.3.289 | Apache-2.0 | `license` in `package.json`; `LICENSE` ships and is copied to `Assets\viewer\pdfjs-dist.LICENSE.txt` | <https://github.com/mozilla/pdf.js> |

pdf.js is in the app only (added 2026-11-10, read off `viewer/node_modules/pdfjs-dist`): the library
`@byggstyrning/viewer` does not carry it. The files under `pdfjs\` are pdf.js's own distribution files, copied
unmodified; the licences of the fonts and decoders among them (`standard_fonts\LICENSE_FOXIT`,
`LICENSE_LIBERATION`, `wasm\LICENSE_*`) ship beside them in those folders.

### 2.2 Code carried inside those packages

These are not separate files in the package; their code is inside the bundle or the worker. The That Open
packages ship pre-bundled `dist` files, so the libraries below were read off their source maps
(`@thatopen/fragments/dist/index.mjs.map` and `dist/Worker/worker.min.mjs.map`) and off an esbuild metafile of
`viewer/src/main.js`. The licence of each is the `license` field of its own `package.json` in
`viewer/node_modules`.

| Component | Version | Licence | Carried by | Source |
|---|---|---|---|---|
| **camera-controls** | 3.1.2 | MIT | `@thatopen/components` imports it; esbuild bundles it into `viewer.js` | <https://github.com/yomotsu/camera-controls> |
| **three-mesh-bvh** | 0.9.9 | MIT | inlined in `@thatopen/fragments` (bundle and worker) | <https://github.com/gkjohnson/three-mesh-bvh> |
| **flatbuffers** | 25.2.10 | Apache-2.0 | inlined in `@thatopen/fragments` (bundle and worker) | <https://github.com/google/flatbuffers> |
| **pako** | 2.1.0 | MIT AND Zlib | inlined in `@thatopen/fragments` (bundle and worker) | <https://github.com/nodeca/pako> |
| **earcut** | 3.2.4 | ISC | inlined in `@thatopen/fragments` (bundle and worker) | <https://github.com/mapbox/earcut> |
| **lru-cache** | 11.1.0 | ISC | inlined in `@thatopen/fragments` (bundle and worker) | <https://github.com/isaacs/node-lru-cache> |

The worker also carries its own copies of three and web-ifc's JavaScript API (same versions as above).

**Inlined in `@thatopen/components`.** Its `dist` ships without source maps and carries, already bundled, `jszip`
3.10.1 (MIT OR GPL-3.0-or-later; used here under MIT, <https://github.com/Stuk/jszip>) and `fast-xml-parser` 5.12.1
(MIT, <https://github.com/NaturalIntelligence/fast-xml-parser>), the versions its `package.json` pins, with their own
dependencies (MIT, and pako: MIT AND Zlib). An esbuild metafile shows them only as part of `@thatopen/components`.

**Installed but not shipped.** `esbuild` 0.28.2 (MIT) is a build tool and is not in the package.

### 2.3 Points worth stating

* **web-ifc is MPL-2.0**, not MIT like the rest. The MPL is file-level copyleft. It is included **unmodified**:
  `web-ifc.wasm` is copied as it ships in the npm package, and its JavaScript API is bundled by esbuild without
  any change to its source. Its complete corresponding source, at the tag for 0.0.77, is at
  <https://github.com/ThatOpen/engine_web-ifc>. The licence text ships beside it as
  `Assets\viewer\web-ifc.LICENSE.txt`. A recipient who wants to use their own build can: the WASM is a plain
  file next to the bundle, not linked into the MIT-licensed app.
* **The two That Open packages ship no licence text of their own.** The `license` field in each `package.json`
  says MIT, and that is what is recorded here; `viewer/build.mjs` writes the same finding into
  `Assets\viewer\THIRD-PARTY.txt` at every build.
* **The versions are pinned by `viewer/package-lock.json`**, and the build runs `npm ci`, not `npm install`.
  That is what makes these tables a statement about the delivered package.

**Keeping this file current.** At every change of `viewer/package.json` or the csproj's `PackageReference`
lines: read the `license` field of each package in `viewer/node_modules` that the bundle or the worker
contains (the esbuild metafile plus the That Open source maps say which), and the nuspec of each NuGet
package, and update the tables.
