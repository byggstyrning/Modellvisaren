/**
 * The controls looks.mjs measures. The 3D viewer's are its real markup (viewer/src/markup.js). The Ritning
 * page's and the DWG page's are written here after what their code builds, because most of it stands only with
 * a model open: SHEET after sheet-page.js, table.js and props-panel.js, DRAWING after drawing-page.js.
 * A class renamed there must be renamed here; looks.mjs stops when a selector below finds nothing.
 */

const SVG = '<svg viewBox="0 0 16 16" width="14" height="14"><circle cx="8" cy="8" r="5" fill="currentColor"/></svg>';

/** What the viewer's code adds to its markup: a menu's items, a filter row, an info set, a measured length. */
export const VIEWER_MORE = {
  menu: '<button type="button">Snitt här</button><button type="button" disabled>Snittbox runt</button><div class="mv-menu-rule"></div><button type="button">Visa allt</button>',
  "filter-classes": '<label class="mv-filter-row"><input type="checkbox" checked><span class="mv-filter-name">IfcWall</span><span class="mv-filter-count">12</span></label>',
  "filter-values": '<label class="mv-filter-row"><input type="checkbox"><span class="mv-filter-name mv-filter-missing">(saknas)</span><span class="mv-filter-count">3</span></label>',
  "filter-status": "Läser…",
  "info-title": "Egenskaper",
  "info-item": '<div class="mv-info-name">Vägg 200</div><div class="mv-info-sub">IfcWall · A.ifc</div>',
  "info-body": '<details class="mv-info-set" open><summary><span>Pset_WallCommon</span><span class="mv-info-tag">typ</span><span class="mv-info-count">4</span></summary><dl><dt>FireRating</dt><dd>EI 60</dd></dl></details>',
  "filter-reset": "Rensa",
  "filter-all": "Alla",
  "filter-none": "Inga",
  "filter-title": "Filter",
  "section-title": "Snitt",
  "progress-label": "A.ifc · 42 %",
};

export const SHEET = `
<section class="sp-pane sp-sheet"><div class="sp-bar"><button type="button" class="sp-fit">Hela bladet</button><span class="sp-sheet-info">A1 · 1:50</span></div>
  <div class="sp-fill"><div class="sv-root"></div></div></section>
<div class="sp-split" data-split="0"></div>
<section class="sp-pane sp-model"><div class="sp-fill" id="viewer"></div>
  <div class="sp-measure-box"><div class="sp-model-actions"><button type="button" class="sp-measure-open">Mät yta</button><button type="button" class="sp-popout-toggle">Eget fönster</button></div>
    <div class="sp-measure"><div class="sp-measure-tip">Klicka på en yta.</div><div class="sp-measure-sum"><b>12,4 m²</b></div>
      <div class="sp-measure-actions"><button type="button" data-measure="all">Hela ytan</button></div>
      <div class="sp-measure-against"><select data-against><option>Area</option></select><input type="text" data-typed value="12"></div>
      <div class="sp-measure-diff sp-measure-ok">Skillnad: <b>+1 %</b></div>
      <div class="sp-measure-fits"><button type="button" class="sp-measure-fit"><span>En sida</span><span>12 m²</span></button></div></div></div>
  <div class="sp-hint sp-model-hint">Öppna en IFC-modell.</div></section>
<section class="sp-props"><div class="pp-root"><div class="sp-bar pp-bar"><strong>Egenskaper</strong><input type="search" class="pp-search" placeholder="Sök egenskap…"></div>
  <div class="pp-title"><div class="pp-name">Vägg 200</div><div class="pp-sub">IfcWall</div></div>
  <div class="pp-list"><div class="pp-set"><button type="button" class="pp-set-head"><span class="pp-chevron">▾</span>BIP <span class="pp-count">4</span></button>
    <div class="pp-prop"><span class="pp-grip">⠿</span><span class="pp-key">BSABe</span><span class="pp-value">27.D/34</span></div></div></div>
  <div class="pp-empty">Klicka på ett objekt i 3D eller i tabellen.</div></div></section>
<section class="sp-pane sp-table">
  <div class="sp-tabs"><span class="sp-tab sp-tab-on"><span class="sp-tab-name">Klasser</span></span>
    <span class="sp-tab" data-fix="tab"><span class="sp-tab-warn">!</span><span class="sp-tab-name">Mall</span><button type="button" class="sp-tab-close">×</button></span>
    <span class="sp-tab"><span class="sp-tab-check">✓</span><span class="sp-tab-name">Modellkontroll</span></span>
    <button type="button" class="sp-tab-add">+</button></div>
  <div class="sp-bar" data-fix="bar"><select class="sp-class"><option>IfcWall</option></select><button type="button" class="sp-filter-open">Filter</button>
    <button type="button" class="sp-global-open">Globalt filter</button><label class="sp-only"><input type="checkbox" class="sp-only-box" checked> <span>Bara bladets</span></label>
    <span class="sp-count">12 av 40</span><span class="sp-mall-note">Något saknas</span><button type="button" class="sp-mall-open">Öppna mall…</button><select class="sp-export"><option>Exportera…</option></select>
    <span class="tb-tools"><button type="button" class="tb-colour">Färga</button><input type="search" class="tb-search" placeholder="Sök…"><button type="button" class="tb-gear">${SVG}</button></span></div>
  <div class="sp-check"><div class="sp-check-head"><strong>Modellkontroll</strong><span class="sp-check-sum">40 element</span><button type="button" class="sp-check-new">+ Egen regel</button></div>
    <div class="sp-check-rules"><div class="sp-rule"><input type="checkbox" checked><input type="text" class="sp-rule-name" value="Regel"><code class="sp-rule-query">IfcWall</code>
      <span class="sp-rule-result sp-rule-fail">✗ 3 av 12</span><button type="button" data-rule-edit>Redigera</button><button type="button" data-rule-remove>×</button></div>
      <span class="sp-rule-result sp-rule-ok">✓ alla 12</span></div></div>
  <div class="sp-filter"><div class="sp-filter-head"><span class="sp-filter-title">Filter</span><button type="button" class="sp-filter-shut">×</button></div>
    <div class="sp-fb-wrap"><div class="sp-fb"><div class="sp-fb-group"><div class="sp-fb-classes"><span class="sp-fb-label">Klass</span><span class="sp-fb-chip">IfcWall<button type="button" data-remove-facet>×</button></span>
      <select data-add-class><option>+ klass…</option></select><button type="button" class="sp-fb-drop-group">Ta bort gruppen</button></div>
      <div class="sp-fb-row"><button type="button" class="sp-fb-and">och</button><span class="sp-fb-field">BIP · BSABe</span><select data-cmp><option>är</option></select><input type="text" data-value placeholder="värde"><button type="button" data-remove-facet>×</button></div></div>
      <button type="button" class="sp-fb-or">eller</button><button type="button" class="sp-fb-or-add">+ Eller: en grupp till</button></div>
      <button type="button" class="sp-filter-apply">Använd</button></div>
    <textarea class="sp-filter-text" rows="2">IfcWall</textarea><span class="sp-filter-error">Frågan kan inte läsas</span></div>
  <div class="sp-fill"><div class="tb-root"><div class="tb-main">
    <div class="tb-columns"><div class="tb-columns-bar"><input type="search" class="tb-columns-search" placeholder="Filtrera kolumner…"><button type="button" class="tb-columns-all">Visa alla</button></div>
      <div class="tb-columns-tip">Dra en egenskap hit.</div><div class="tb-columns-list"><div class="tb-columns-set">BIP</div><div class="tb-columns-item"><span class="tb-grip">⠿</span><label><input type="checkbox" checked> BSABe</label><input type="text" class="tb-format" placeholder="ƒ"></div></div></div>
    <div class="tb-scroll"><div class="tb-head"><div class="tb-cell tb-th" style="width:160px"><span class="tb-th-tools"><button type="button" class="tb-column-menu">${SVG}</button><button type="button" class="tb-hide-column">${SVG}</button><button type="button" class="tb-group-toggle">${SVG}</button></span><span class="tb-group-name">BIP</span><span class="tb-column-name">BSABe</span></div>
        <div class="tb-pin tb-th" style="width:70px"><button type="button" class="tb-eye">${SVG}</button><span class="tb-tick">✓</span></div></div>
      <div class="tb-body" style="height:28px"><div class="tb-window"><div class="tb-row"><div class="tb-cell" style="width:160px">27.D/34</div><div class="tb-pin" style="width:70px"><input type="checkbox"></div></div></div></div>
      <div class="tb-empty">Inga rader.</div></div></div></div></div>
</section>
<div class="tb-menu"><div class="tb-menu-title">BSABe</div><button type="button">Klassificera…</button></div>
<div class="sp-mall-menu"><div class="sp-mall-menu-head">Standardmallar</div><button type="button" data-standard="x"><span class="sp-mall-tick">✓</span>Dörrar</button></div>
<div class="tb-dialog-back"><div class="tb-dialog"><div class="tb-dialog-head">Klassificera</div><div class="tb-dialog-tip">Skriv vad varje värde ska visas som.</div>
  <div class="tb-dialog-pattern"><input type="text" class="tb-pattern"><button type="button" class="tb-pattern-fill">Fyll i tomma</button><input type="search" class="tb-dialog-search"></div>
  <div class="tb-dialog-list"><div class="tb-dialog-row"><span class="tb-dialog-from">Plan 1</span><span class="tb-dialog-n">3</span><input type="text" class="tb-dialog-to"></div></div>
  <div class="tb-dialog-actions"><button type="button" class="tb-dialog-cancel">Avbryt</button><button type="button" class="tb-dialog-save tb-primary">Spara</button></div></div></div>`;

export const DRAWING = `
<div class="dw-stage"></div><button class="dw-theme" type="button">${SVG}</button>
<div class="dw-layers"><div class="dw-layers-head"><span class="dw-layers-title">Ritningar</span></div>
  <div class="dw-drawing-list"><label class="dw-layer dw-drawing"><input type="checkbox" checked><span class="dw-layer-name">A.dwg</span><span class="dw-layer-count">120</span><button type="button" class="dw-drawing-close">✕</button></label></div>
  <div class="dw-layers-head"><span class="dw-layers-title">Lager</span><button class="dw-all" type="button">Alla</button></div>
  <input class="dw-search" type="search" placeholder="Sök lager">
  <div class="dw-layer-list"><label class="dw-layer"><input type="checkbox" checked><span class="dw-layer-name">A-WALL</span><span class="dw-layer-count">40</span></label></div></div>`;

/** `[kind, name, selector, the class (or attribute=value) that means "on"]`. */
export const VIEWER_ITEMS = [
  ["icon button", "Rail button", '[data-mv="fit"]', null],
  ["toggle", "Rail toggle: filter", '[data-mv="filter-toggle"]', ".on"],
  ["toggle", "Rail toggle: layers", '[data-mv="cloud-toggle"]', ".on"],
  ["toggle", "Section tool: Plan", '[data-axis="plan"]', ".on"],
  ["toggle", "Section tool: Box", '[data-mv="section-box"]', ".on"],
  ["toggle", "Section tool: X", '[data-box-axis="0"]', ".on"],
  ["icon button", "Section tool: flip", '[data-mv="section-flip"]', null],
  ["button", "Panel button (Rensa)", '[data-mv="filter-reset"]', null],
  ["close button", "Info panel close", '[data-mv="info-close"]', null],
  ["select", "Panel select", '[data-mv="filter-scope"]', null],
  ["slider", "Section slider", '[data-mv="section-slider"]', null],
  ["slider", "Point size slider", '[data-mv="cloud-size"]', null],
  ["checkbox", "Panel checkbox", ".mv-filter-row input", null],
  ["menu item", "Right-click menu item", ".mv-menu button:not(:disabled)", null],
  ["list row", "Filter row", ".mv-filter-row", null],
  ["list row", "Info set heading", ".mv-info-set > summary", null],
  ["panel", "Filter panel", '.mv-panel[data-mv="filter"]', null],
  ["panel", "Info panel", ".mv-info", null],
  ["panel", "Rail", ".mv-rail", null],
  ["panel", "Section tool", ".mv-tool", null],
  ["menu", "Right-click menu", ".mv-menu", null],
  ["loading", "Progress pill", ".mv-progress", null],
  ["text", "Panel title", ".mv-panel-title", null],
  ["text", "Panel muted text", ".mv-panel-subhead", null],
  ["text", "Info label", ".mv-info-set dt", null],
];

export const SHEET_ITEMS = [
  ["button", "Bar button", ".sp-fit", null],
  ["toggle", "Bar toggle: Filter", ".sp-filter-open", ".tb-on"],
  ["toggle", "Bar toggle: Färga", ".tb-colour", ".tb-on"],
  ["toggle", "Mät yta", ".sp-measure-open", ".tb-on"],
  ["button", "Use filter (Använd)", ".sp-filter-apply", null],
  ["button", "Dialog button", ".tb-dialog-cancel", null],
  ["button", "Dialog main button (Spara)", ".tb-dialog-save", null],
  ["button", "Rule button (Redigera)", "[data-rule-edit]", null],
  ["button", "Measure panel button", ".sp-measure-actions button", null],
  ["button", "Measure panel suggestion", ".sp-measure-fit", null],
  ["button", "Add tab (+)", ".sp-tab-add", null],
  ["button", "Add group (+ Eller)", ".sp-fb-or-add", null],
  ["button", "Remove group", ".sp-fb-drop-group", null],
  ["button", "och", ".sp-fb-and", null],
  ["button", "eller", ".sp-fb-or", null],
  ["icon button", "Columns gear", ".tb-gear", null],
  ["icon button", "Row eye", ".tb-eye", ".tb-off"],
  ["icon button", "Column header icon", ".tb-group-toggle", ".tb-on"],
  ["close button", "Filter close", ".sp-filter-shut", null],
  ["close button", "Tab close", ".sp-tab-close", null],
  ["close button", "Condition remove", ".sp-fb-row [data-remove-facet]", null],
  ["close button", "Rule remove", "[data-rule-remove]", null],
  ["select", "Bar select", ".sp-class", null],
  ["select", "Filter builder select", "[data-cmp]", null],
  ["field", "Search, bar", ".tb-search", null],
  ["field", "Search, columns", ".tb-columns-search", null],
  ["field", "Column format", ".tb-format", null],
  ["field", "Filter value", ".sp-fb-row [data-value]", null],
  ["field", "Query text", ".sp-filter-text", null],
  ["field", "Rule name", ".sp-rule-name", null],
  ["field", "Measure value", "[data-typed]", null],
  ["field", "Dialog field", ".tb-dialog-to", null],
  ["checkbox", "Table checkbox", ".tb-row input", null],
  ["menu item", "Column menu item", ".tb-menu button", null],
  ["menu item", "Template menu item", ".sp-mall-menu button", null],
  ["menu", "Column menu", ".tb-menu", null],
  ["menu", "Template menu", ".sp-mall-menu", null],
  ["tab", "Template tab", '[data-fix="tab"]', ".sp-tab-on"],
  ["list row", "Table row", ".tb-row", ".tb-lit"],
  ["list row", "Column list row", ".tb-columns-item", null],
  ["list row", "Property row", ".pp-prop", null],
  ["list row", "Property set heading", ".pp-set-head", null],
  ["list row", "Rule", ".sp-rule", ".sp-rule-chosen"],
  ["panel", "Measure panel", ".sp-measure", null],
  ["panel", "Filter panel", ".sp-filter", null],
  ["panel", "Columns panel", ".tb-columns", null],
  ["panel", "Properties panel", ".sp-props", null],
  ["dialog", "Klassificera / Uppslag", ".tb-dialog", null],
  ["empty", "No model", ".sp-model-hint", null],
  ["empty", "No element picked", ".pp-empty", null],
  ["empty", "No rows", ".tb-empty", null],
  ["badge", "Tab warning", ".sp-tab-warn", null],
  ["badge", "Class chip", ".sp-fb-chip", null],
  ["error", "Filter error", ".sp-filter-error", null],
  ["error", "Rule failed", ".sp-rule-fail", null],
  ["text", "Rule passed", ".sp-rule-ok", null],
  ["text", "Measured area", ".sp-measure-sum b", null],
  ["text", "Bar muted text", ".sp-count", null],
  ["text", "Header group name", ".tb-group-name", null],
  ["text", "Dialog tip", ".tb-dialog-tip", null],
];

export const DRAWING_ITEMS = [
  ["toggle", "Moon (white paper)", ".dw-theme", "[aria-pressed=true]"],
  ["button", "Layer panel button (Alla)", ".dw-all", null],
  ["close button", "Drawing close", ".dw-drawing-close", null],
  ["field", "Search layers", ".dw-search", null],
  ["checkbox", "Layer checkbox", ".dw-layer-list input", null],
  ["list row", "Layer row", ".dw-layer-list .dw-layer", ".dw-layer-off"],
  ["panel", "Layers panel", ".dw-layers", null],
  ["text", "Layer count", ".dw-layer-count", null],
];
