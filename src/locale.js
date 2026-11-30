// Language belongs to this client. Room messages and shared invitation URLs
// keep using the same protocol regardless of each player's choice.
const key = "latchlight-language";
const valid = value => value === "en" || value === "zh";
const baseLanguage = value => typeof value === "string" ? value.trim().toLowerCase().split("-")[0] : "";
export function preferredLanguage(requested, saved, browserLanguages = []) {
  for (const value of [requested, saved, ...browserLanguages]) {
    const base = baseLanguage(value);
    if (valid(base)) return base;
  }
  return "en";
}
let saved;
try { saved = localStorage.getItem(key); } catch { /* Storage is optional. */ }
const requested = new URLSearchParams(globalThis.location?.search).get("lang");
const browser = globalThis.location && globalThis.navigator;
let language = preferredLanguage(requested, saved, [...(browser?.languages ?? []), browser?.language]);
const fields = new Map();
export const english = () => language === "en";

export function copy(element, zh, en, property = "textContent") {
  let bindings = fields.get(element);
  if (!bindings) fields.set(element, bindings = new Map());
  const value = language === "en" ? en : zh;
  const last = bindings.get(property);
  if (last && last.zh === zh && last.en === en && element[property] === value) return;
  bindings.set(property, { zh, en, value });
  if (element[property] !== value) element[property] = value;
}

export function languageURL(url) {
  if (valid(baseLanguage(url.searchParams.get("lang")))) return url;
  if (language === "en" || url.origin !== location.origin || new URLSearchParams(location.search).has("lang"))
    url.searchParams.set("lang", language);
  return url;
}

export function bindLanguage() {
  for (const el of document.querySelectorAll("[data-en]"))
    copy(el, el.textContent, el.dataset.en);
  for (const el of document.querySelectorAll("[data-en-label]"))
    copy(el, el.getAttribute("aria-label"), el.dataset.enLabel, "ariaLabel");
  for (const el of document.querySelectorAll("[data-en-title]"))
    copy(el, el.title, el.dataset.enTitle, "title");
  const select = document.getElementById("language");
  function render() {
    select.value = language;
    document.documentElement.lang = language === "en" ? "en" : "zh-CN";
    for (const [el, bindings] of fields) {
      if (el.nodeType === 1 && !el.isConnected) { fields.delete(el); continue; }
      for (const [prop, entry] of bindings) {
        // Another screen may have replaced a shared button or heading.
        if (el[prop] !== entry.value) continue;
        entry.value = language === "en" ? entry.en : entry.zh;
        if (el[prop] !== entry.value) el[prop] = entry.value;
      }
    }
  }
  copy(document, document.title, "Latchlight", "title");
  render();
  select.addEventListener("change", () => {
    if (!valid(select.value)) return;
    language = select.value;
    try { localStorage.setItem(key, language); } catch { /* Carry the choice in the URL. */ }
    const url = new URL(location.href);
    url.searchParams.set("lang", language);
    history.replaceState(history.state, "", url);
    render();
    document.dispatchEvent(new Event("latchlight-language"));
  });
}
