/**
 * The right-click menu (src/viewer.js decides what is in it): a short list of
 * commands at the pointer, in the viewer's own root so two viewers on one page
 * keep theirs apart. It closes on a choice, Esc, a press outside it, the wheel,
 * or the window losing focus. No three.js here. Those are heard, while it is
 * open, on the window the viewer is in then: a host may move the viewer into
 * another window (the Ritning page's pop-out).
 *
 * `items`: `{ label, run, disabled? }`, or "-" for a rule between groups.
 */
export function createContextMenu(root, element) {
  let open = false;
  /** The window listeners of the menu on show. */
  let watching = null;

  function close() {
    watching?.abort();
    watching = null;
    if (!open) {
      return;
    }
    open = false;
    element.hidden = true;
    element.replaceChildren();
  }

  /** Opens at `x`, `y` (client pixels), kept inside the viewer. */
  function show(x, y, items) {
    element.replaceChildren();
    for (const item of items) {
      if (item === "-") {
        const rule = document.createElement("div");
        rule.className = "mv-menu-rule";
        rule.setAttribute("role", "separator");
        element.append(rule);
        continue;
      }
      const button = document.createElement("button");
      button.type = "button";
      button.setAttribute("role", "menuitem");
      button.textContent = item.label;
      button.disabled = Boolean(item.disabled);
      button.addEventListener("click", () => {
        close();
        item.run();
      });
      element.append(button);
    }
    element.hidden = false;
    open = true;
    watching?.abort();
    watching = new AbortController();
    const win = root.ownerDocument.defaultView ?? window;
    win.addEventListener("pointerdown", outside, { capture: true, signal: watching.signal });
    win.addEventListener("wheel", outside, { capture: true, passive: true, signal: watching.signal });
    win.addEventListener("blur", close, { signal: watching.signal });
    const bounds = root.getBoundingClientRect();
    const size = element.getBoundingClientRect();
    const left = Math.min(x - bounds.left, bounds.width - size.width - 4);
    const top = Math.min(y - bounds.top, bounds.height - size.height - 4);
    element.style.left = `${Math.max(4, left)}px`;
    element.style.top = `${Math.max(4, top)}px`;
    element.querySelector("button:not(:disabled)")?.focus({ preventScroll: true });
  }

  const outside = (event) => {
    if (open && !element.contains(event.target)) {
      close();
    }
  };
  element.addEventListener("keydown", (event) => {
    // The menu's keys are the menu's: the viewer's own (the arrows and W A S D move the
    // camera, F fits, H goes home) must not act while a choice is being made in it.
    event.stopPropagation();
    if (event.key === "Escape") {
      close();
      return;
    }
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      const buttons = [...element.querySelectorAll("button:not(:disabled)")];
      const at = buttons.indexOf(root.ownerDocument.activeElement);
      const next = buttons[(at + (event.key === "ArrowDown" ? 1 : buttons.length - 1)) % buttons.length];
      next?.focus({ preventScroll: true });
    }
  });

  return {
    show,
    close,
    get open() {
      return open;
    },
    /** The labels on show, for the bench. */
    get labels() {
      return [...element.querySelectorAll("button")].map((button) => button.textContent);
    },
    destroy() {
      close();
    },
  };
}
