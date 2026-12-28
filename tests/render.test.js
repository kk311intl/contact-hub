import test from "node:test";
import assert from "node:assert/strict";
import { DEFAULT_CONFIG, normalizeConfig } from "../src/config.js";
import { renderAdmin, renderHome, renderLogin } from "../src/render.js";
import { ICON_GROUPS, iconSvg } from "../public/icons.js";

test("draft discard appears only in the recovery notice, not settings", () => {
  for (const lang of ["zh-TW", "ja", "en"]) {
    const html = renderAdmin(normalizeConfig(DEFAULT_CONFIG), lang);
    assert.equal((html.match(/data-draft-discard/g) || []).length, 1);
    assert.match(html, /data-draft-notice hidden>[\s\S]*?data-draft-discard/);
    assert.doesNotMatch(html.slice(html.indexOf('class="form-card backup-card"')), /data-draft-discard/);
  }
});

test("icon picker separates generic and brand icons without losing choices", () => {
  const generic = ICON_GROUPS.generic.map(([value]) => value);
  const brands = ICON_GROUPS.brands.map(([value]) => value);
  assert.ok(generic.includes("globe"));
  assert.ok(brands.includes("discord"));
  assert.equal(brands[brands.indexOf("x") + 1], "x-logo");
  assert.notEqual(iconSvg("x"), iconSvg("x-logo"));
  for (const brand of ["messenger", "wechat", "snapchat", "pinterest", "kakaotalk", "weibo"]) assert.ok(brands.includes(brand));
  assert.equal(new Set([...generic, ...brands]).size, generic.length + brands.length);
  for (const value of [...generic, ...brands].filter((value) => value !== "link")) assert.notEqual(iconSvg(value), iconSvg("missing"));
});

test("keeps visitor language selection and contact icons above website cards", () => {
  const html = renderHome(normalizeConfig(DEFAULT_CONFIG), "zh-TW", "https://example.com");
  assert.match(html, /data-language/);
  assert.match(html, /id="bootstrap"/);
  assert.ok(html.indexOf('class="contact-icons"') < html.indexOf('class="link-list"'));
  assert.equal((html.match(/class="contact-icon-button/g) || []).length, 2);
  assert.equal((html.match(/class="site-card/g) || []).length, 1);
  assert.match(html, /data-tooltip="準備中"/);
  assert.doesNotMatch(html, /data-admin-entry/);
});

test("renders custom contact icons and does not restore deleted contacts", () => {
  const config = normalizeConfig({ ...structuredClone(DEFAULT_CONFIG), links: [
    { id: "signal", type: "contact", icon: "signal", label: "Message", value: "Signal", url: "https://signal.me/example", enabled: true, order: 1 }
  ] });
  const html = renderHome(config, "en", "https://example.com");
  assert.equal((html.match(/class="contact-icon-button/g) || []).length, 1);
  assert.match(html, /data-tooltip="Message"/);
  assert.doesNotMatch(html, /data-link-id="telegram"/);
});

test("contacts copy accounts only when enabled and without a URL", () => {
  const config = normalizeConfig(DEFAULT_CONFIG);
  const contact = { id: "copy-test", type: "contact", icon: "discord", label: "Discord", value: 'user"<&', url: "", enabled: true, order: 1 };
  config.links = [contact];
  for (const lang of ["zh-TW", "en", "ja"]) {
    const html = renderHome(config, lang, "https://example.com");
    assert.match(html, /<button type="button" class="contact-icon-button" data-copy="user&quot;&lt;&amp;"/);
    assert.match(html, /role="status" aria-live="polite" data-toast/);
  }
  contact.url = "https://example.com/contact";
  assert.match(renderHome(config, "en", "https://example.com"), /<a class="contact-icon-button" href="https:\/\/example.com\/contact"/);
  assert.doesNotMatch(renderHome(config, "en", "https://example.com"), /data-copy=/);
  contact.url = "";
  contact.enabled = false;
  assert.doesNotMatch(renderHome(config, "en", "https://example.com"), /data-copy=/);
  contact.enabled = true;
  contact.value = " ";
  assert.match(renderHome(config, "en", "https://example.com"), /contact-icon-button disabled/);
});

test("uses the editable page title and avatar as the favicon", () => {
  const config = normalizeConfig(DEFAULT_CONFIG);
  config.settings.siteTitle = "My Hub";
  config.avatar = "https://example.com/avatar.webp";
  const html = renderHome(config, "en", "https://example.com");
  assert.match(html, /<title>My Hub<\/title>/);
  assert.match(html, /<link rel="icon" href="https:\/\/example\.com\/avatar\.webp">/);
});

test("renders the current year, shared profile name, and optional footer link", () => {
  const config = normalizeConfig(DEFAULT_CONFIG);
  config.name = "Example Person";
  config.settings.footerLinks[0] = { id: "status", label: "Status", url: "https://status.example.com", order: 1 };
  const html = renderHome(config, "en", "https://example.com");
  assert.match(html, new RegExp(`© ${new Date().getUTCFullYear()}`));
  assert.match(html, /<span class="footer-credit">Powered by <strong data-footer-name>Example Person<\/strong><\/span>/);
  assert.match(html, />Status<\/a>/);
  config.settings.footerLinks[0].url = "";
  assert.doesNotMatch(renderHome(config, "en", "https://example.com"), /class="footer-link"/);
});

test("the public page uses one language switcher and keeps Powered by in every language", () => {
  const config = normalizeConfig(DEFAULT_CONFIG);
  const ja = renderHome(config, "ja", "https://example.com", 123);
  assert.match(ja, /<button class="language-button" type="button" aria-haspopup="menu" aria-expanded="false" aria-controls="language-menu" aria-label="言語"/);
  assert.match(ja, /aria-checked="true" tabindex="-1" lang="ja" data-language="ja"><span>日本語<\/span>/);
  assert.equal(ja.match(/role="menuitemradio"/g).length, 3);
  assert.equal(ja.match(/role="menuitemradio" aria-checked="true"/g).length, 1);
  assert.match(ja, /aria-label="外観" data-theme-toggle/);
  assert.match(ja, /<header class="topbar" aria-label="サイトの表示設定" data-preferences>/);
  assert.match(ja, /<span class="footer-credit">Powered by <strong data-footer-name>/);
  assert.match(ja, /123人目の訪問者/);
  assert.match(renderHome(config, "zh-TW", "https://example.com"), /<span class="footer-credit">Powered by <strong data-footer-name>/);
  assert.doesNotMatch(ja, /language-icon|Site preferences/);
});

test("visitor count starts behind a click-to-open summary in all three languages", () => {
  for (const [lang, label] of [["zh-TW", "第 123 位來訪者"], ["en", "Visitor #123"], ["ja", "123人目の訪問者"]]) {
    const html = renderHome(normalizeConfig(DEFAULT_CONFIG), lang, "https://example.com", 123);
    assert.match(html, /<details class="footer-visitors" data-visitors data-count="123"><summary/);
    assert.ok(html.includes(`<summary aria-label="${label}"`));
    assert.ok(html.includes(`data-visitor-count aria-live="polite">${label}</span>`));
  }
});

test("admin and login follow the deployment's fixed language", () => {
  const config = normalizeConfig(DEFAULT_CONFIG);
  config.avatar = "https://example.com/avatar.webp";
  for (const [lang, save, signIn, generic, brand] of [["zh-TW", "儲存變更", "登入", "通用圖示", "品牌圖示"], ["en", "Save changes", "Sign in", "General", "Brands"], ["ja", "変更を保存", "ログイン", "汎用アイコン", "ブランドアイコン"]]) {
    const admin = renderAdmin(config, lang);
    assert.ok(admin.includes(`>${save}</button>`));
    assert.match(admin, /id="bootstrap"/);
    assert.ok(admin.includes(`"genericIcons":"${generic}"`));
    assert.ok(admin.includes(`"brandIcons":"${brand}"`));
    const login = renderLogin(config, "", lang);
    assert.ok(login.includes(`<button type="submit">${signIn}</button>`));
    assert.match(login, /class="login-mark"[^>]*><img src="https:\/\/example\.com\/avatar\.webp"/);
  }
});

test('the public page passes one shared set of strings to the language switcher', async () => {
  const { readFileSync } = await import('node:fs');
  const { publicStrings } = await import('../src/i18n.js');
  const html = renderHome(normalizeConfig(DEFAULT_CONFIG), 'ja', 'https://example.com', 123);
  const boot = JSON.parse(html.match(/<script type="application\/json" id="bootstrap">(.*?)<\/script>/)[1]);
  assert.deepEqual(boot.ui, publicStrings());
  assert.match(html, /aria-label="外観" data-theme-toggle/);
  const app = readFileSync(new URL('../public/app-v3.js', import.meta.url), 'utf8');
  assert.match(app, /const translations = bootstrap\.ui \|\| \{\};/);
  assert.doesNotMatch(app, /人目の訪問者|位來訪者|Visitor #/);
});
