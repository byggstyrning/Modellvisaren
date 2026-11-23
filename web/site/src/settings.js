/**
 * Inställningar: language, light or dark, rooms (IfcSpace), and inside the app the server's
 * address and what the device keeps. Kept on this device (localStorage); the app keeps its
 * own settings itself.
 */

import { lang, setLang, t, formatBytes } from "./i18n.js";
import { h, fill, icon, ICONS, confirmDialog, toast } from "./ui.js";
import { device } from "./device.js";

function kept(key, fallback) {
  try {
    return localStorage.getItem(key) ?? fallback;
  } catch {
    return fallback;
  }
}

function keep(key, value) {
  try {
    localStorage.setItem(key, value);
  } catch {
    // Holds until the page is reloaded.
  }
}

/** "system", "light" or "dark". */
export const themeSetting = () => kept("mv.theme", "system");
/** Whether rooms (IfcSpace) are drawn. Off by default, as in the Windows app. */
export const spacesSetting = () => kept("mv.spaces", "0") === "1";

/** The theme the viewer should use now: the setting, or the system's. */
export function currentTheme() {
  const chosen = themeSetting();
  if (chosen === "light" || chosen === "dark") {
    return chosen;
  }
  return matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}

export function applyTheme() {
  const chosen = themeSetting();
  if (chosen === "system") {
    delete document.documentElement.dataset.theme;
  } else {
    document.documentElement.dataset.theme = chosen;
  }
}

/**
 * Draws the panel. `app` is the app's status (or null in a browser); `viewer` the viewer;
 * `beforeReload()` is called before the page reloads to take a language.
 */
export function renderSettings(panel, { app, viewer, close, beforeReload, siteVersion }) {
  const row = (label, control, note) => h("div", { class: "setting" },
    h("label", { class: "setting-label" }, label, note ? h("span", { class: "muted setting-note" }, note) : null),
    control);

  const language = h("select", { onchange: () => {
    setLang(language.value);
    beforeReload();
    location.reload();
  } },
  h("option", { value: "sv", selected: lang === "sv" }, "Svenska"),
  h("option", { value: "en", selected: lang === "en" }, "English"));

  const theme = h("select", { onchange: () => {
    keep("mv.theme", theme.value);
    applyTheme();
    viewer.setTheme(currentTheme());
  } },
  h("option", { value: "system", selected: themeSetting() === "system" }, t("Som systemet", "As the system")),
  h("option", { value: "light", selected: themeSetting() === "light" }, t("Ljust", "Light")),
  h("option", { value: "dark", selected: themeSetting() === "dark" }, t("Mörkt", "Dark")));

  const spaces = h("input", { type: "checkbox", checked: spacesSetting(), onchange: () => {
    keep("mv.spaces", spaces.checked ? "1" : "0");
    viewer.setShowSpaces(spaces.checked);
  } });

  const sections = [
    row(t("Språk", "Language"), language),
    row(t("Utseende", "Appearance"), theme),
    row(t("Visa rum (IfcSpace)", "Show rooms (IfcSpace)"), spaces,
      t("Ett rum är en låda som döljer byggnaden och tar klicken.", "A room is a box that hides the building and takes the taps.")),
  ];

  if (app) {
    const server = h("input", { type: "url", value: app.server?.address ?? "", inputmode: "url", autocapitalize: "off", autocorrect: "off", spellcheck: false });
    const used = h("span", { class: "muted" }, "…");
    device.models().then(({ bytes, models }) => {
      used.textContent = `${models.filter((m) => m.state === "stored").length} ${t("modeller", "models")}, ${formatBytes(bytes)}`;
    }).catch((error) => {
      used.textContent = error.message;
    });
    sections.push(
      h("h3", {}, t("Appen", "The app")),
      row(t("Serverns adress", "The server's address"), h("div", { class: "setting-inline" }, server,
        h("button", { type: "button", onclick: async () => {
          try {
            await device.setServer(server.value);
            toast(t("Adressen är sparad.", "The address is saved."));
          } catch (error) {
            toast(`${t("Kunde inte spara adressen", "Could not save the address")}: ${error.message}`, { kind: "error" });
          }
        } }, t("Spara", "Save")))),
      row(t("Sparat på enheten", "Kept on the device"), h("div", { class: "setting-inline" }, used,
        h("button", { type: "button", class: "danger-text", onclick: async () => {
          const yes = await confirmDialog({
            title: t("Ta bort alla modeller från enheten?", "Remove every model from the device?"),
            text: t("De finns kvar på servern och kan hämtas igen.", "They stay on the server and can be fetched again."),
            yes: t("Ta bort", "Remove"),
            no: t("Avbryt", "Cancel"),
            danger: true,
          });
          if (yes) {
            await device.removeAll().catch((error) => toast(error.message, { kind: "error" }));
            used.textContent = `0 ${t("modeller", "models")}`;
          }
        } }, icon(ICONS.trash, 16), t("Ta bort alla", "Remove all")))),
    );
  }

  sections.push(
    h("h3", {}, t("Om", "About")),
    h("p", { class: "muted about" },
      `Modellvisaren · ${t("webbversion", "web version")} ${siteVersion}`,
      app ? h("br") : null,
      app ? `${t("App", "App")} ${app.app?.version ?? "?"} (${app.app?.build ?? "?"}) · ${app.app?.system ?? ""}` : null),
    h("p", {}, h("a", { href: "diag.html", class: "link" }, t("Självtest: vad den här enheten klarar", "Self-test: what this device can do"))),
    app ? h("p", {}, h("a", { href: "app/log", class: "link" }, t("Appens logg", "The app's log"))) : null,
  );

  fill(panel,
    h("header", { class: "panel-head" },
      h("h2", {}, t("Inställningar", "Settings")),
      h("button", { type: "button", class: "icon-button", "aria-label": t("Stäng", "Close"), onclick: close }, icon(ICONS.close))),
    h("div", { class: "panel-body settings-body" }, sections));
}
