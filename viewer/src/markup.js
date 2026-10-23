/**
 * The viewer's own elements, put inside the host's container by createViewer
 * (src/viewer.js). Nothing here has an id: two viewers may share a page, so
 * each finds its parts by `data-mv` within its own root. Labels are set in the
 * viewer's language by the code that owns each part.
 */

const GEAR = `<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path fill="currentColor" d="M19.14 12.94a7.07 7.07 0 0 0 0-1.88l2.03-1.58a.48.48 0 0 0 .12-.61l-1.92-3.32a.49.49 0 0 0-.59-.22l-2.39.96a7.03 7.03 0 0 0-1.62-.94l-.36-2.54A.48.48 0 0 0 13.93 2h-3.84a.48.48 0 0 0-.48.41l-.36 2.54c-.59.24-1.13.56-1.62.94l-2.39-.96a.48.48 0 0 0-.59.22L2.73 8.47a.47.47 0 0 0 .12.61l2.03 1.58a7.1 7.1 0 0 0 0 1.88l-2.03 1.58a.48.48 0 0 0-.12.61l1.92 3.32c.12.22.37.29.59.22l2.39-.96c.5.38 1.03.7 1.62.94l.36 2.54c.05.24.24.41.48.41h3.84c.24 0 .44-.17.48-.41l.36-2.54a7.03 7.03 0 0 0 1.62-.94l2.39.96c.22.08.47 0 .59-.22l1.92-3.32a.47.47 0 0 0-.12-.61l-2.01-1.58zM12 15.6A3.6 3.6 0 1 1 12 8.4a3.6 3.6 0 0 1 0 7.2z"/></svg>`;

export const MARKUP = `
<div class="mv-stage" data-mv="stage"></div>
<div class="mv-tool mv-section" data-mv="section" hidden>
  <span class="mv-tool-title" data-mv="section-title"></span>
  <button type="button" data-axis="plan"></button>
  <button type="button" data-axis="x"></button>
  <button type="button" data-axis="y"></button>
  <button type="button" data-axis="face" class="mv-tool-face"></button>
  <div class="mv-tool-sweep">
    <input data-mv="section-slider" type="range" min="0" max="1000" value="500" />
    <button type="button" data-mv="section-flip" class="mv-tool-icon">&#x21C5;</button>
  </div>
</div>
<button type="button" class="mv-corner-button" data-mv="filter-toggle" hidden>${GEAR}</button>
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
