import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import worker from "../src/site.js";
import { DEFAULT_CONFIG } from "../src/config.js";
import { publicStrings } from "../src/i18n.js";

const PIXELS = "UklGRgAAAABXRUJQ";
const envWith = (avatar) => ({ SESSION_SECRET: "test-secret", PROFILE_KV: { async get(key) { return key === "profile_config" ? { ...structuredClone(DEFAULT_CONFIG), avatar } : null; } } });
const get = (env, path, headers = {}) => worker.fetch(new Request("https://example.com" + path, { headers }), env);

test("an uploaded avatar is linked by hash and served as a cacheable image", async () => {
  const env = envWith(`data:image/webp;base64,${PIXELS}`);
  const html = await (await get(env, "/")).text();
  assert.doesNotMatch(html, /data:image/);
  const [path] = html.match(/\/avatar\/[0-9a-f]{24}/);
  assert.match(html, new RegExp(`<link rel="icon" href="${path}"`));
  assert.ok((await (await get(env, "/admin/login")).text()).includes(`<img src="${path}"`));
  const image = await get(env, path);
  assert.equal(image.status, 200);
  assert.equal(image.headers.get("Content-Type"), "image/webp");
  assert.match(image.headers.get("Cache-Control"), /immutable/);
  assert.equal(image.headers.get("X-Content-Type-Options"), "nosniff");
  assert.equal(Buffer.from(await image.arrayBuffer()).toString("base64"), PIXELS);
  // An outdated link still shows the current avatar, but must not be cached under the wrong id.
  const outdated = await get(env, "/avatar/" + "0".repeat(24));
  assert.equal(outdated.status, 200);
  assert.equal(outdated.headers.get("Cache-Control"), "no-store");
});

test("avatar links are only used for uploaded avatars", async () => {
  const env = envWith("https://example.org/me.png");
  assert.match(await (await get(env, "/")).text(), /<img class="avatar" src="https:\/\/example\.org\/me\.png"/);
  assert.equal((await get(env, "/avatar/" + "0".repeat(24))).status, 404);
  assert.equal((await worker.fetch(new Request("https://example.com/avatar/" + "0".repeat(24), { method: "POST" }), env)).status, 405);
});

test("stored language and scheme are in the first response", async () => {
  const env = envWith("");
  const chosen = await (await get(env, "/", { "Accept-Language": "en", Cookie: "contact-language=ja; contact-scheme=dark" })).text();
  assert.match(chosen, /<html lang="ja" data-theme="dark">/);
  const invalid = await (await get(env, "/", { "Accept-Language": "en", Cookie: 'contact-language=constructor; contact-scheme="><script>' })).text();
  assert.match(invalid, /<html lang="en" data-theme="auto">/);
});

test("the page copies stored choices to cookies and clears them on return to automatic", () => {
  const source = readFileSync(new URL("../public/app-v3.js", import.meta.url), "utf8");
  const cookies = [];
  const document = {
    documentElement: { lang: "en", dataset: {} }, set cookie(value) { cookies.push(value); },
    querySelector: (selector) => selector === "#bootstrap" ? { textContent: JSON.stringify({ ui: publicStrings() }) } : null, querySelectorAll: () => []
  };
  const stored = { "contact-language": "ja", "contact-scheme": "dark" };
  const context = vm.createContext({
    document, navigator: { language: "zh-CN" }, location: { protocol: "https:" }, matchMedia: () => ({ matches: false, addEventListener() {} }),
    localStorage: { getItem: (key) => stored[key] ?? null, setItem() {}, removeItem() {} }
  });
  vm.runInContext(source, context);
  assert.ok(cookies.includes("contact-language=ja; Path=/; SameSite=Lax; Max-Age=31536000; Secure"));
  assert.ok(cookies.includes("contact-scheme=dark; Path=/; SameSite=Lax; Max-Age=31536000; Secure"));
  vm.runInContext("applyTheme('auto', true)", context);
  assert.match(cookies.at(-1), /^contact-scheme=; .*Max-Age=0/);
});
