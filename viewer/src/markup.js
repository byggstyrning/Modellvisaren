/**
 * The viewer's own elements, put inside the host's container by createViewer
 * (src/viewer.js). Nothing here has an id: two viewers may share a page, so
 * each finds its parts by `data-mv` within its own root. Labels are set in the
 * viewer's language by the code that owns each part.
 */

const GEAR = `<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path fill="currentColor" d="M19.14 12.94a7.07 7.07 0 0 0 0-1.88l2.03-1.58a.48.48 0 0 0 .12-.61l-1.92-3.32a.49.49 0 0 0-.59-.22l-2.39.96a7.03 7.03 0 0 0-1.62-.94l-.36-2.54A.48.48 0 0 0 13.93 2h-3.84a.48.48 0 0 0-.48.41l-.36 2.54c-.59.24-1.13.56-1.62.94l-2.39-.96a.48.48 0 0 0-.59.22L2.73 8.47a.47.47 0 0 0 .12.61l2.03 1.58a7.1 7.1 0 0 0 0 1.88l-2.03 1.58a.48.48 0 0 0-.12.61l1.92 3.32c.12.22.37.29.59.22l2.39-.96c.5.38 1.03.7 1.62.94l.36 2.54c.05.24.24.41.48.41h3.84c.24 0 .44-.17.48-.41l.36-2.54a7.03 7.03 0 0 0 1.62-.94l2.39.96c.22.08.47 0 .59-.22l1.92-3.32a.47.47 0 0 0-.12-.61l-2.01-1.58zM12 15.6A3.6 3.6 0 1 1 12 8.4a3.6 3.6 0 0 1 0 7.2z"/></svg>`;

/** Line icons on a 24 grid, drawn in the button's own colour. */
const icon = (paths) => `<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">${paths}</svg>`;
/** A horizontal cut: a plane lying flat, the arrow down onto it. */
const PLAN = icon(`<path d="M3 15.5l9-4 9 4-9 4z"/><path d="M12 3v7"/><path d="M9.5 7.5 12 10l2.5-2.5"/>`);
/** "Pick face": the pointer. */
const PICK = icon(`<path d="M5 4l5.5 15 2.2-6.3L19 10.5z"/>`);
/** "Add a cut": a plus. */
const PLUS = icon(`<path d="M12 5v14M5 12h14"/>`);
/** "Show the other side": two arrows, up and down. */
const FLIP = icon(`<path d="M8 20V4M4.5 7.5 8 4l3.5 3.5"/><path d="M16 4v16M12.5 16.5 16 20l3.5-3.5"/>`);
/** Fit: the corners of a frame. */
const FIT = icon(`<path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/><rect x="9" y="9" width="6" height="6" rx="1"/>`);

/** Home: a house. */
const HOME = icon(`<path d="M4 11.5 12 5l8 6.5"/><path d="M6.5 10v9h11v-9"/><path d="M10.5 19v-5h3v5"/>`);

/** Orbit, lit by default; off is Titta runt (look around): a globe. */
const LOOK = icon(`<circle cx="12" cy="12" r="9"/><path d="M3 12h18"/><ellipse cx="12" cy="12" rx="4" ry="9"/><path d="M4.5 7.5h15M4.5 16.5h15"/>`);

/** Information: an i in a circle. */
const INFO = icon(`<circle cx="12" cy="12" r="9"/><path d="M12 11v6"/><path d="M12 7.5v.01" stroke-width="2.2"/>`);

/** The models and point clouds shown or hidden: sheets stacked. */
/** The grid lines: two axes each way, a bubble at one end. */
const GRID = icon(`<path d="M8 7v14M16 7v14M3 11h18M3 17h18"/><circle cx="8" cy="4" r="2"/><circle cx="16" cy="4" r="2"/>`);
const LAYERS = icon(`<path d="M12 4 3 8.5 12 13l9-4.5z"/><path d="M3 12.5 12 17l9-4.5"/><path d="M3 16.5 12 21l9-4.5"/>`);

const ISOLATE =`<svg viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round" aria-hidden="true"><path d="M2 5V2h3M11 2h3v3M14 11v3h-3M5 14H2v-3"/><rect x="5.5" y="5.5" width="5" height="5" fill="currentColor" stroke="none"/></svg>`;
/** Referens: a box drawn faint, beside a solid one. */
const REFERENCE = `<svg viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round" aria-hidden="true"><rect x="1.5" y="1.5" width="8" height="8" rx="1" stroke-dasharray="1.6 1.4" opacity="0.7"/><rect x="6.5" y="6.5" width="8" height="8" rx="1" fill="currentColor" fill-opacity="0.35"/></svg>`;
const BOX = `<svg viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round" aria-hidden="true"><path d="M8 1.5 14 4.7v6.6L8 14.5 2 11.3V4.7z"/><path d="M2 4.7 8 8l6-3.3M8 8v6.5"/></svg>`;

export const MARKUP = `
<div class="mv-stage" data-mv="stage"></div>
<div class="mv-tool mv-section" data-mv="section" hidden>
  <span class="mv-tool-title" data-mv="section-title"></span>
  <button type="button" data-axis="plan">${PLAN}<span></span></button>
  <button type="button" data-axis="face" class="mv-tool-face">${PICK}<span></span></button>
  <button type="button" data-mv="section-add" class="mv-tool-add">${PLUS}<span></span></button>
  <button type="button" data-mv="section-box" class="mv-tool-box">${BOX}<span></span></button>
  <button type="button" data-mv="section-isolate" class="mv-tool-box">${ISOLATE}<span></span></button>
  <button type="button" data-mv="section-reference" class="mv-tool-box">${REFERENCE}<span></span></button>
  <div class="mv-tool-boxaxes">
    <button type="button" data-box-axis="0">X</button>
    <button type="button" data-box-axis="2">Y</button>
    <button type="button" data-box-axis="1">Z</button>
  </div>
  <div class="mv-tool-sweep">
    <input data-mv="section-slider" type="range" min="0" max="1000" value="500" />
    <button type="button" data-mv="section-flip" class="mv-tool-icon">${FLIP}</button>
  </div>
</div>
<div class="mv-rail" data-mv="rail" hidden>
  <button type="button" class="mv-rail-button" data-mv="filter-toggle" hidden>${GEAR}</button>
  <button type="button" class="mv-rail-button" data-mv="fit">${FIT}</button>
  <button type="button" class="mv-rail-button" data-mv="home" hidden>${HOME}</button>
  <button type="button" class="mv-rail-button on" data-mv="look" aria-pressed="true">${LOOK}</button>
  <button type="button" class="mv-rail-button" data-mv="cloud-toggle" hidden>${LAYERS}</button>
  <button type="button" class="mv-rail-button" data-mv="info-toggle" aria-pressed="false">${INFO}</button>
  <button type="button" class="mv-rail-button" data-mv="grid-toggle" aria-pressed="false" hidden>${GRID}</button>
</div>
<div class="mv-panel mv-info" data-mv="info" hidden>
  <div class="mv-panel-head">
    <span class="mv-panel-title" data-mv="info-title"></span>
    <button type="button" class="mv-info-close" data-mv="info-close" aria-label="Close">&#x2715;</button>
  </div>
  <div class="mv-info-item" data-mv="info-item"></div>
  <div class="mv-info-body" data-mv="info-body"></div>
</div>
<div class="mv-panel mv-cloud-panel" data-mv="cloud" hidden>
  <div class="mv-panel-head"><span class="mv-panel-title" data-mv="cloud-title"></span></div>
  <div class="mv-panel-section" data-mv="layer-models" hidden>
    <div class="mv-panel-subhead"><span data-mv="layer-models-title"></span></div>
    <div class="mv-filter-list" data-mv="layer-model-list"></div>
  </div>
  <div class="mv-panel-section" data-mv="layer-clouds" hidden>
    <div class="mv-panel-subhead"><span data-mv="cloud-list-title"></span></div>
    <div class="mv-filter-list" data-mv="cloud-list"></div>
  </div>
  <div class="mv-panel-section" data-mv="cloud-colour" hidden>
    <div class="mv-panel-subhead"><span data-mv="cloud-colour-title"></span></div>
    <select data-mv="cloud-mode"></select>
  </div>
  <div class="mv-panel-section" data-mv="cloud-size-section" hidden>
    <div class="mv-panel-subhead"><span data-mv="cloud-size-title"></span></div>
    <input data-mv="cloud-size" type="range" min="25" max="300" value="125" />
  </div>
</div>
<div class="mv-menu" data-mv="menu" role="menu" hidden></div>
<div class="mv-progress" data-mv="progress" hidden>
  <span class="mv-progress-label" data-mv="progress-label"></span>
  <span class="mv-progress-track"><span class="mv-progress-bar" data-mv="progress-bar"></span></span>
</div>
<div class="mv-panel" data-mv="filter" hidden>
  <div class="mv-panel-head">
    <span class="mv-panel-title" data-mv="filter-title"></span>
    <button type="button" data-mv="filter-reset"></button>
  </div>
  <div class="mv-panel-section">
    <div class="mv-panel-subhead">
      <span data-mv="filter-classes-title"></span>
      <span>
        <button type="button" data-mv="filter-all"></button>
        <button type="button" data-mv="filter-none"></button>
      </span>
    </div>
    <div class="mv-filter-list" data-mv="filter-classes"></div>
  </div>
  <div class="mv-panel-section">
    <div class="mv-panel-subhead"><span data-mv="filter-property-title"></span></div>
    <select data-mv="filter-scope"></select>
    <select data-mv="filter-key" disabled></select>
    <div class="mv-filter-status" data-mv="filter-status"></div>
    <div class="mv-filter-list" data-mv="filter-values"></div>
  </div>
</div>`;
