const bootstrap = JSON.parse(document.querySelector("#bootstrap")?.textContent || "{}");
const config = bootstrap.config;
const copyMessages = {
  "zh-TW": { success: "已複製帳戶", failure: "無法複製，請手動複製：" },
  en: { success: "Account copied", failure: "Could not copy. Please copy manually: " },
  ja: { success: "アカウントをコピーしました", failure: "コピーできませんでした。手動でコピーしてください：" }
};
const translations = {
  "zh-TW": { statistics: "訪問統計", statisticsUnavailable: "暫時無法取得訪客數", contact: "聯絡方式", websites: "網站", language: "語言", theme: "外觀", pending: "準備中", skip: "跳至主要內容", visitor: (n) => `第 ${n.toLocaleString("zh-TW")} 位來訪者` },
  en: { statistics: "Visit statistics", statisticsUnavailable: "Visitor count is temporarily unavailable", contact: "Contact", websites: "Websites", language: "Language", theme: "Appearance", pending: "Coming soon", skip: "Skip to content", visitor: (n) => `Visitor #${n.toLocaleString("en")}` },
  ja: { statistics: "アクセス統計", statisticsUnavailable: "訪問者数を取得できません", contact: "連絡先", websites: "ウェブサイト", language: "言語", theme: "外観", pending: "準備中", skip: "本文へ移動", visitor: (n) => `${n.toLocaleString("ja")}人目の訪問者` }
};
function readPreference(key) {
  try { return localStorage.getItem(key); } catch { return null; }
}
function writePreference(key, value) {
  try { localStorage.setItem(key, value); } catch { /* Preferences still apply to this page. */ }
}
function removePreference(key) {
  try { localStorage.removeItem(key); } catch { /* Nothing stored. */ }
}
const storedLanguage = readPreference("contact-language");
const currentLanguage = storedLanguage && Object.hasOwn(translations, storedLanguage) ? storedLanguage : detectBrowserLanguage();
const colorScheme = matchMedia("(prefers-color-scheme: dark)");
// The photo URL comes from a data attribute: the page CSP does not allow inline style attributes.
const paperLayer = document.querySelector(".wallpaper[data-photo]");
paperLayer?.style.setProperty("--paper", `url("${paperLayer.dataset.photo}")`);
const lessTransparency = matchMedia("(prefers-reduced-transparency: reduce)");
let glassFrame = 0;
// "contact-theme" could hold a scheme picked once and never left; it is dropped so everyone starts on "auto".
removePreference("contact-theme");
const storedTheme = readPreference("contact-scheme");
let currentTheme = ["light", "dark"].includes(storedTheme) ? storedTheme : "auto";
applyTheme(currentTheme);

// Picking the system's own scheme returns to "auto", and a system change clears any manual choice,
// so the page never stays stuck on a scheme picked long ago.
document.querySelectorAll("[data-theme-toggle]").forEach((button) => button.addEventListener("click", () => {
  const system = colorScheme.matches ? "dark" : "light";
  const effective = currentTheme === "auto" ? system : currentTheme;
  const next = effective === "dark" ? "light" : "dark";
  applyTheme(next === system ? "auto" : next, true);
}));
colorScheme.addEventListener("change", () => applyTheme("auto", currentTheme !== "auto"));
document.querySelectorAll("[data-language]").forEach((select) => {
  select.value = currentLanguage;
  select.addEventListener("change", () => applyLanguage(select.value, true));
});
applyLanguage(currentLanguage);

let copyToastTimer;
document.querySelectorAll("[data-copy]").forEach((button) => button.addEventListener("click", async () => {
  let failed = false;
  try {
    await navigator.clipboard.writeText(button.dataset.copy);
  } catch {
    failed = true;
  }
  const lang = document.documentElement.lang === "zh-Hant" ? "zh-TW" : document.documentElement.lang;
  const messages = copyMessages[lang] || copyMessages.en;
  const toast = document.querySelector("[data-toast]");
  clearTimeout(copyToastTimer);
  toast.textContent = failed ? messages.failure + button.dataset.copy : messages.success;
  toast.className = `toast show${failed ? " error" : ""}`;
  if (!failed) copyToastTimer = setTimeout(() => toast.classList.remove("show"), 2500);
}));

const visitors = document.querySelector("[data-visitors]");
visitors?.addEventListener("toggle", () => { if (!visitors.open) visitors.dataset.suppressHover = ""; });
visitors?.addEventListener("mouseleave", () => { delete visitors.dataset.suppressHover; });

// Liquid glass: glass.js (WebGL) adds refraction; without it the CSS frosted glass stays.
const GLASS = ".site-card, .status, .contact-icon-button:not(.disabled), .theme-toggle, .preferences label";
function paintGlass() {
  if (document.body?.dataset.glass !== "liquid") return;
  const engine = globalThis.LiquidGlassGL;
  if (!engine?.ok()) return;
  cancelAnimationFrame(glassFrame);
  glassFrame = requestAnimationFrame(() => engine.sync("contact", lessTransparency.matches ? [] : [...document.querySelectorAll(GLASS)].filter((node) => node.offsetWidth)));
}
paintGlass();
lessTransparency.addEventListener?.("change", paintGlass);
document.fonts?.ready.then(paintGlass);

document.querySelector("[data-avatar]")?.addEventListener("error", (event) => {
  event.currentTarget.hidden = true;
});

function detectBrowserLanguage() {
  for (const raw of navigator.languages?.length ? navigator.languages : [navigator.language]) {
    const code = String(raw).toLowerCase();
    if (["zh-tw", "zh-hk"].includes(code) || code.startsWith("zh-hant")) return "zh-TW";
    if (code === "ja" || code.startsWith("ja-")) return "ja";
    if (code === "en" || code.startsWith("en-")) return "en";
  }
  return "en";
}

function applyTheme(theme, persist = false) {
  const selected = ["auto", "light", "dark"].includes(theme) ? theme : "auto";
  currentTheme = selected;
  document.documentElement.dataset.theme = selected;
  if (persist) selected === "auto" ? removePreference("contact-scheme") : writePreference("contact-scheme", selected);
  const isDark = selected === "dark" || (selected === "auto" && colorScheme.matches);
  document.querySelectorAll("[data-theme-toggle]").forEach((button) => button.setAttribute("aria-checked", String(isDark)));
  // The veil over the wallpaper follows the theme, so the glass texture is rebuilt.
  paintGlass();
}

function applyLanguage(language, persist = false) {
  const lang = Object.hasOwn(translations, language) ? language : "en";
  document.documentElement.lang = lang === "zh-TW" ? "zh-Hant" : lang;
  if (persist) writePreference("contact-language", lang);
  document.querySelectorAll("[data-language]").forEach((select) => { select.value = lang; select.setAttribute("aria-label", translations[lang].language); });
  if (!config) return;
  const ui = translations[lang];
  const visitor = document.querySelector("[data-visitors]");
  if (visitor) {
    const text = visitor.dataset.count ? ui.visitor(Number(visitor.dataset.count)) : ui.statisticsUnavailable;
    visitor.querySelector("[data-visitor-count]").textContent = text;
    visitor.querySelector("summary").setAttribute("aria-label", visitor.dataset.count ? text : ui.statistics);
  }
  document.querySelector("[data-bio]").textContent = config.bio[lang] || config.bio.en;
  document.querySelector("[data-status]").textContent = config.status[lang] || config.status.en;
  const websitesTitle = document.querySelector("[data-websites-title]");
  if (websitesTitle) websitesTitle.textContent = ui.websites;
  document.querySelector("[data-contact-icons]")?.setAttribute("aria-label", ui.contact);
  document.querySelectorAll(".preferences label:first-child > span:not(.lg-lens)").forEach((node) => { node.textContent = ui.language; });
  document.querySelectorAll("[data-theme-toggle]").forEach((node) => { node.setAttribute("aria-label", ui.theme); });
  const skip = document.querySelector(".skip-link");
  if (skip) skip.textContent = ui.skip;
  document.querySelectorAll("[data-pending]").forEach((node) => { node.textContent = ui.pending; });
  document.querySelectorAll("[data-pending-tooltip]").forEach((node) => { node.dataset.tooltip = ui.pending; });
  document.title = config.settings.siteTitle || `${config.name} — ${ui.contact}`;
}
