const bootstrap = JSON.parse(document.querySelector("#bootstrap")?.textContent || "{}");
const config = bootstrap.config;
// Strings for all three languages come from src/i18n.js, so the page can switch language without reloading.
const translations = bootstrap.ui || {};
function readPreference(key) {
  try { return localStorage.getItem(key); } catch { return null; }
}
// The cookie copy lets the server send the chosen language and scheme at once, without a flash.
function writePreference(key, value) {
  try { localStorage.setItem(key, value); preferenceCookie(key, value, 31536000); } catch { /* Preferences still apply to this page. */ }
}
function removePreference(key) {
  try { localStorage.removeItem(key); preferenceCookie(key, "", 0); } catch { /* Nothing stored. */ }
}
function preferenceCookie(key, value, age) {
  document.cookie = `${key}=${value}; Path=/; SameSite=Lax; Max-Age=${age}${globalThis.location?.protocol === "https:" ? "; Secure" : ""}`;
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
// Loading writes the stored choices again, so their cookies exist and do not expire for returning visitors.
applyTheme(currentTheme, currentTheme !== "auto");

// Picking the system's own scheme returns to "auto", and a system change clears any manual choice,
// so the page never stays stuck on a scheme picked long ago.
document.querySelectorAll("[data-theme-toggle]").forEach((button) => button.addEventListener("click", () => {
  const system = colorScheme.matches ? "dark" : "light";
  const effective = currentTheme === "auto" ? system : currentTheme;
  const next = effective === "dark" ? "light" : "dark";
  applyTheme(next === system ? "auto" : next, true);
}));
colorScheme.addEventListener("change", () => applyTheme("auto", currentTheme !== "auto"));
document.querySelectorAll("[data-language-control]").forEach(setupLanguageMenu);
applyLanguage(currentLanguage, currentLanguage === storedLanguage);

let copyToastTimer;
document.querySelectorAll("[data-copy]").forEach((button) => button.addEventListener("click", async () => {
  let failed = false;
  try {
    await navigator.clipboard.writeText(button.dataset.copy);
  } catch {
    failed = true;
  }
  const lang = document.documentElement.lang === "zh-Hant" ? "zh-TW" : document.documentElement.lang;
  const messages = translations[lang] || translations.en;
  const toast = document.querySelector("[data-toast]");
  clearTimeout(copyToastTimer);
  toast.textContent = failed ? messages.copyFailure + button.dataset.copy : messages.copySuccess;
  toast.className = `toast show${failed ? " error" : ""}`;
  if (!failed) copyToastTimer = setTimeout(() => toast.classList.remove("show"), 2500);
}));

const visitors = document.querySelector("[data-visitors]");
visitors?.addEventListener("toggle", () => { if (!visitors.open) visitors.dataset.suppressHover = ""; });
visitors?.addEventListener("mouseleave", () => { delete visitors.dataset.suppressHover; });

// Liquid glass: glass.js (WebGL) adds refraction; without it the CSS frosted glass stays.
const GLASS = ".site-card, .status, .contact-icon-button:not(.disabled), .theme-toggle, .language-button";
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

// Menu button: arrow keys, Home and End move, Escape closes, and Tab or a click elsewhere leaves it.
function setupLanguageMenu(control) {
  const toggle = control.querySelector("[data-language-toggle]");
  const menu = control.querySelector(".language-menu");
  const items = [...menu.querySelectorAll("[data-language]")];
  const close = (refocus = false) => {
    menu.hidden = true;
    toggle.setAttribute("aria-expanded", "false");
    if (refocus) toggle.focus();
  };
  const open = () => {
    menu.hidden = false;
    toggle.setAttribute("aria-expanded", "true");
    (items.find((item) => item.getAttribute("aria-checked") === "true") || items[0]).focus();
  };
  toggle.addEventListener("click", () => menu.hidden ? open() : close());
  toggle.addEventListener("keydown", (event) => {
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
    event.preventDefault();
    open();
  });
  menu.addEventListener("keydown", (event) => {
    if (event.key === "Tab") return close(true);
    const index = items.indexOf(document.activeElement);
    const next = { ArrowDown: index + 1, ArrowUp: index - 1, Home: 0, End: items.length - 1 }[event.key];
    if (next === undefined && event.key !== "Escape") return;
    event.preventDefault();
    if (event.key === "Escape") close(true);
    else items[(next + items.length) % items.length].focus();
  });
  items.forEach((item) => item.addEventListener("click", () => { applyLanguage(item.dataset.language, true); close(true); }));
  document.addEventListener("pointerdown", (event) => { if (!menu.hidden && !control.contains(event.target)) close(); });
}

function detectBrowserLanguage() {
  for (const raw of navigator.languages?.length ? navigator.languages : [navigator.language]) {
    const code = String(raw).toLowerCase();
    if (code === "zh" || code.startsWith("zh-")) return "zh-TW";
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
  // The glass tint and the wallpaper text edge follow the theme, so the glass texture is rebuilt.
  paintGlass();
}

function applyLanguage(language, persist = false) {
  const lang = Object.hasOwn(translations, language) ? language : "en";
  document.documentElement.lang = lang === "zh-TW" ? "zh-Hant" : lang;
  if (persist) writePreference("contact-language", lang);
  const ui = translations[lang];
  if (!ui) return;
  document.querySelectorAll("[data-language]").forEach((item) => item.setAttribute("aria-checked", String(item.dataset.language === lang)));
  document.querySelectorAll("[data-language-toggle], .language-menu").forEach((node) => node.setAttribute("aria-label", ui.language));
  if (!config) return;
  const visitor = document.querySelector("[data-visitors]");
  if (visitor) {
    const text = visitor.dataset.count ? ui.visitor.replace("{n}", Number(visitor.dataset.count).toLocaleString(lang)) : ui.statisticsUnavailable;
    visitor.querySelector("[data-visitor-count]").textContent = text;
    visitor.querySelector("summary").setAttribute("aria-label", visitor.dataset.count ? text : ui.statistics);
  }
  document.querySelector("[data-bio]").textContent = config.bio[lang] || config.bio.en;
  document.querySelector("[data-status]").textContent = config.status[lang] || config.status.en;
  const websitesTitle = document.querySelector("[data-websites-title]");
  if (websitesTitle) websitesTitle.textContent = ui.websites;
  document.querySelector("[data-contact-icons]")?.setAttribute("aria-label", ui.contact);
  document.querySelector("[data-preferences]")?.setAttribute("aria-label", ui.preferences);
  document.querySelectorAll("[data-theme-toggle]").forEach((node) => { node.setAttribute("aria-label", ui.appearance); });
  const skip = document.querySelector(".skip-link");
  if (skip) skip.textContent = ui.skip;
  document.querySelectorAll("[data-pending]").forEach((node) => { node.textContent = ui.pending; });
  document.querySelectorAll("[data-pending-tooltip]").forEach((node) => { node.dataset.tooltip = ui.pending; });
  document.title = config.settings.siteTitle || `${config.name} — ${ui.contact}`;
}
