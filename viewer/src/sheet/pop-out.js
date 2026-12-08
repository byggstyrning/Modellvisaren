/**
 * The model in a window of its own, for a second screen (user, 2026-12-08: "pop-out 3d viewern", and "egenskaper
 * taben följer med"). The model's pane (section.sp-model: the viewer, Mät yta, the hint) and the picked element's
 * properties beside it (section.sp-props) are MOVED into a popup of the page's origin, not opened again there: the
 * models, the camera, what is lit and coloured and the WebGL context stay as they are, and the table and the model
 * stay one page (a property dragged from the popup onto the table still makes a column). Closing that window, or
 * Tillbaka in it, puts the panes back where they were.
 *
 * What a move to another window needs, besides the move:
 * - the page's stylesheets in the popup, and a root like the page's (.sp-root, its theme) for the tokens;
 * - the viewer's window listeners (drags, keys, its menu) on the popup: viewer.moved();
 * - the page's own keys (Esc ends Mät yta and the pick): the popup's keydown is handed to the page's window;
 * - the frames. The renderer asks the page's window for them (requestAnimationFrame), and a hidden page window (a
 *   tab behind another, minimised) gets none, though the popup is on screen. While the pane is out, the page's
 *   requestAnimationFrame asks the popup's window instead (frames());
 * - a resize: the renderer hears of a new size on the page window's "resize" (components' SimpleRenderer).
 */

const NAME = "modellvisaren-model";

/**
 * `panes`: the elements moved, in their order there; `theme`, `lang`: the page's; `title`: the popup's; `viewer`: the page's viewer;
 * `onChange(out)`: after each move, out or back. Gives `{ toggle, out }`; toggle() returns false when the browser
 * blocked the window.
 */
export function createPopOut({ panes, theme, lang, title, viewer, onChange }) {
  let popup = null;
  /** Where each pane goes back to, by pane; null while they are in the page. */
  let home = null;
  let watch = 0;
  const frames = frameSource();

  function open() {
    const boxes = panes.map((pane) => pane.getBoundingClientRect());
    const width = Math.round(Math.max(1100, boxes.reduce((sum, box) => sum + box.width, 0)));
    const height = Math.round(Math.max(650, ...boxes.map((box) => box.height)));
    const left = Math.round(window.screenX + 60);
    const top = Math.round(window.screenY + 60);
    const w = window.open("", NAME, `popup,width=${width},height=${height},left=${left},top=${top}`);
    if (!w) {
      return false;
    }
    popup = w;
    const doc = w.document;
    // A window of that name left from before (the page reloaded with the pane out) has a dead page's pane in it.
    doc.head.replaceChildren();
    doc.body.replaceChildren();
    doc.title = title;
    doc.documentElement.lang = lang;
    const charset = doc.createElement("meta");
    charset.setAttribute("charset", "utf-8");
    doc.head.append(charset);
    for (const sheet of document.querySelectorAll('link[rel="stylesheet"], style')) {
      const copy = doc.importNode(sheet, true);
      if (sheet instanceof HTMLLinkElement) {
        // about:blank has no base of the page's: the address in full.
        copy.href = sheet.href;
      }
      doc.head.append(copy);
    }
    const root = doc.createElement("div");
    root.className = "sp-root sp-popout";
    root.dataset.theme = theme;
    doc.body.append(root);

    home = new Map();
    for (const pane of panes) {
      const mark = document.createComment("sp-pop-out");
      pane.replaceWith(mark);
      home.set(pane, mark);
      root.append(pane);
    }
    viewer.moved();
    frames.use(w);

    w.addEventListener("keydown", (event) => {
      window.dispatchEvent(new KeyboardEvent("keydown", event));
    });
    w.addEventListener("resize", () => window.dispatchEvent(new Event("resize")));
    // Closed by its own ×: the pane comes back while the window's page goes.
    w.addEventListener("pagehide", () => dock());
    // A window closed in a way that gave no pagehide (seen with none, kept as a net).
    watch = window.setInterval(() => {
      if (popup?.closed) {
        dock();
      }
    }, 1000);
    window.dispatchEvent(new Event("resize"));
    w.focus();
    onChange?.(true);
    return true;
  }

  function dock() {
    if (!home) {
      return;
    }
    window.clearInterval(watch);
    frames.use(null);
    for (const [pane, mark] of home) {
      mark.replaceWith(pane);
    }
    home = null;
    viewer.moved();
    const w = popup;
    popup = null;
    if (w && !w.closed) {
      w.close();
    }
    window.dispatchEvent(new Event("resize"));
    onChange?.(false);
  }

  // The page going (the portal left the page, a reload): its pane must not stay in a window with nothing behind it.
  window.addEventListener("pagehide", () => {
    if (popup && !popup.closed) {
      popup.close();
    }
  });

  return {
    /** Out into its own window, or back. False when the browser blocked the window. */
    toggle() {
      if (home) {
        dock();
        return true;
      }
      return open();
    },
    get out() {
      return home !== null;
    },
  };
}

/**
 * The page's requestAnimationFrame, made to ask another window for its frames while `use(w)` names one (and the
 * page's own again with `use(null)`). Callbacks waiting when the source changes are asked for again on the new one,
 * so the renderer's loop is never dropped. Put in place on the first pop-out only.
 */
function frameSource() {
  let installed = false;
  let source = null;
  let next = 1;
  /** id -> { callback, from, handle } */
  const waiting = new Map();
  const own = {
    request: window.requestAnimationFrame.bind(window),
    cancel: window.cancelAnimationFrame.bind(window),
  };
  const live = (w) => (w && !w.closed ? w : null);

  function ask(id, callback) {
    const from = live(source);
    const fire = () => {
      if (waiting.get(id)?.handle !== handle) {
        return;
      }
      waiting.delete(id);
      callback(performance.now());
    };
    const handle = from ? from.requestAnimationFrame(fire) : own.request(fire);
    waiting.set(id, { callback, from, handle });
  }
  function drop(entry) {
    if (entry.from) {
      if (live(entry.from)) {
        entry.from.cancelAnimationFrame(entry.handle);
      }
    } else {
      own.cancel(entry.handle);
    }
  }

  return {
    use(w) {
      if (!installed) {
        installed = true;
        window.requestAnimationFrame = (callback) => {
          const id = next++;
          ask(id, callback);
          return id;
        };
        window.cancelAnimationFrame = (id) => {
          const entry = waiting.get(id);
          if (entry) {
            waiting.delete(id);
            drop(entry);
          }
        };
      }
      source = w;
      for (const [id, entry] of [...waiting]) {
        drop(entry);
        ask(id, entry.callback);
      }
    },
  };
}
