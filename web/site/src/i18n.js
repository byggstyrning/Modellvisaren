/**
 * The page's language: Swedish unless English was chosen (Inställningar, kept on this
 * device) or asked for with ?lang=en. Every text is written twice where it is used,
 * t("Öppna", "Open"), the way the Windows app's Lang.T does.
 */

const KEY = "mv.lang";

function chosen() {
  const asked = new URLSearchParams(location.search).get("lang");
  if (asked === "sv" || asked === "en") {
    return asked;
  }
  try {
    const kept = localStorage.getItem(KEY);
    if (kept === "sv" || kept === "en") {
      return kept;
    }
  } catch {
    // No storage (a private window): Swedish.
  }
  return "sv";
}

export const lang = chosen();
document.documentElement.lang = lang;

/** The Swedish or the English text, by the page's language. */
export const t = (sv, en) => (lang === "en" ? en : sv);

/** Keeps a language for this device; the page is reloaded to take it. */
export function setLang(value) {
  try {
    localStorage.setItem(KEY, value);
  } catch {
    // Not kept: it holds until the page is reloaded.
  }
}

const bytesFormat = new Intl.NumberFormat(lang === "en" ? "en-GB" : "sv-SE", { maximumFractionDigits: 1 });

/** 1234567 -> "1,2 MB" (sv) / "1.2 MB" (en). */
export function formatBytes(bytes) {
  if (!Number.isFinite(bytes)) {
    return "";
  }
  if (bytes < 1024 * 1024) {
    return `${bytesFormat.format(Math.max(bytes, 0) / 1024)} kB`;
  }
  if (bytes < 1024 * 1024 * 1024) {
    return `${bytesFormat.format(bytes / (1024 * 1024))} MB`;
  }
  return `${bytesFormat.format(bytes / (1024 * 1024 * 1024))} GB`;
}

const dateFormat = new Intl.DateTimeFormat(lang === "en" ? "en-GB" : "sv-SE", { dateStyle: "short", timeStyle: "short" });

/** A time in milliseconds as a short local date and time. */
export const formatDate = (ms) => (Number.isFinite(ms) && ms > 0 ? dateFormat.format(new Date(ms)) : "");
