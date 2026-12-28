import test from 'node:test';
import assert from 'node:assert/strict';
import site, { imageMatches } from '../src/site.js';
import worker from '../src/index.js';
import { createSession } from '../src/auth.js';
import { DEFAULT_CONFIG, MAX_WALLPAPER_BYTES, normalizeConfig, validateConfig } from '../src/config.js';
import { renderAdmin, renderHome } from '../src/render.js';
import { uiFor } from '../src/i18n.js';

const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4]);
const PHOTO = 'a'.repeat(24);

function memoryKv(initial = {}) {
  const store = new Map(Object.entries(initial).map(([key, value]) => [key, { value, metadata: null, options: {} }]));
  return {
    store,
    async get(key, type) { const item = store.get(key); if (!item) return null; return type === 'json' && typeof item.value === 'string' ? JSON.parse(item.value) : item.value; },
    async getWithMetadata(key) { const item = store.get(key); return item ? { value: item.value, metadata: item.metadata } : { value: null, metadata: null }; },
    async put(key, value, options = {}) { store.set(key, { value, metadata: options.metadata ?? null, options }); },
    async delete(key) { store.delete(key); }
  };
}

async function adminHeaders(env, type = 'application/json') {
  return { Cookie: 'contact_admin=' + await createSession(env.SESSION_SECRET), Origin: 'https://example.com', 'Content-Type': type };
}

function withAppearance(appearance) {
  return { ...normalizeConfig(DEFAULT_CONFIG), appearance };
}

test('appearance defaults to the plain look and older settings stay valid', () => {
  const config = normalizeConfig(DEFAULT_CONFIG);
  assert.deepEqual(config.appearance, { wallpaper: 'none', photo: '', glass: 'off' });
  const legacy = structuredClone(DEFAULT_CONFIG);
  delete legacy.appearance;
  assert.deepEqual(validateConfig(legacy), []);
  assert.deepEqual(normalizeConfig(legacy).appearance, config.appearance);
});

test('appearance validation rejects unknown options and photo ids', () => {
  for (const appearance of [null, [], { wallpaper: 'galaxy', photo: '', glass: 'off' }, { wallpaper: 'none', photo: '', glass: 'mirror' }, { wallpaper: 'photo', photo: '../../x', glass: 'off' }, { wallpaper: 'photo', photo: '', glass: 'off' }]) {
    assert.notDeepEqual(validateConfig(withAppearance(appearance)), [], JSON.stringify(appearance));
  }
  assert.deepEqual(validateConfig(withAppearance({ wallpaper: 'photo', photo: '', glass: 'off' }), 'en', true), []);
  assert.deepEqual(validateConfig(withAppearance({ wallpaper: 'photo', photo: PHOTO, glass: 'liquid' })), []);
  assert.equal(normalizeConfig(withAppearance({ wallpaper: 'ocean', photo: PHOTO, glass: 'frost' })).appearance.photo, '');
});

test('public page adds the wallpaper layer and glass engine only when chosen', () => {
  const plain = renderHome(normalizeConfig(DEFAULT_CONFIG), 'en', 'https://example.com');
  assert.doesNotMatch(plain, /class="wallpaper"/);
  assert.doesNotMatch(plain, /glass\.js/);
  assert.match(plain, /data-wallpaper="none" data-glass="off"/);
  const frost = renderHome(withAppearance({ wallpaper: 'dusk', photo: '', glass: 'frost' }), 'en', 'https://example.com');
  assert.match(frost, /<div class="wallpaper" aria-hidden="true" data-paper="dusk"><\/div>/);
  assert.doesNotMatch(frost, /glass\.js/);
  const liquid = renderHome(withAppearance({ wallpaper: 'photo', photo: PHOTO, glass: 'liquid' }), 'ja', 'https://example.com');
  assert.match(liquid, new RegExp(`data-paper="photo" data-photo="/wallpaper/${PHOTO}"`));
  assert.match(liquid, /<script src="\/glass\.js"><\/script><script type="module" src="\/app-v3\.js">/);
  assert.match(liquid, new RegExp(`<link rel="preload" as="image" href="/wallpaper/${PHOTO}" fetchpriority="high">`));
  assert.doesNotMatch(frost, /rel="preload"/);
  assert.doesNotMatch(plain, /rel="preload"/);
});

test('admin appearance section offers the photo only after an upload', () => {
  for (const lang of ['zh-TW', 'en', 'ja']) {
    const ui = uiFor(lang).admin;
    const page = renderAdmin(normalizeConfig(DEFAULT_CONFIG), lang);
    assert.match(page, /data-section-button="appearance"/);
    assert.match(page, new RegExp(`<option value="photo" disabled>${ui.wallpapers.photo}</option>`));
    assert.match(page, new RegExp(`<option value="liquid">${ui.glassStyles.liquid}</option>`));
    const withPhoto = renderAdmin(withAppearance({ wallpaper: 'photo', photo: PHOTO, glass: 'liquid' }), lang);
    assert.match(withPhoto, new RegExp(`<option value="photo" selected>`));
    assert.match(withPhoto, new RegExp(`data-photo="/wallpaper/${PHOTO}"`));
  }
});

test('wallpaper uploads require an admin session, same origin and a real JPG or WebP', async () => {
  const kv = memoryKv();
  const env = { ADMIN_LANGUAGE: 'en', SESSION_SECRET: 'local-test-only', PROFILE_KV: kv };
  const url = 'https://example.com/api/admin/wallpaper';
  assert.equal((await site.fetch(new Request(url, { method: 'POST', headers: { 'Content-Type': 'image/jpeg' }, body: JPEG }), env)).status, 401);
  const headers = await adminHeaders(env, 'image/jpeg');
  assert.equal((await site.fetch(new Request(url, { method: 'POST', headers: { ...headers, Origin: 'https://evil.example' }, body: JPEG }), env)).status, 403);
  assert.equal((await site.fetch(new Request(url, { method: 'POST', headers: { ...headers, 'Content-Type': 'image/png' }, body: JPEG }), env)).status, 415);
  assert.equal((await site.fetch(new Request(url, { method: 'POST', headers, body: new Uint8Array([1, 2, 3, 4]) }), env)).status, 400);
  const huge = new ReadableStream({ start(controller) { controller.enqueue(new Uint8Array(MAX_WALLPAPER_BYTES + 1)); controller.close(); } });
  assert.equal((await worker.fetch(new Request(url, { method: 'POST', headers, body: huge, duplex: 'half' }), env)).status, 413);
  assert.equal(kv.store.size, 0);
  const response = await site.fetch(new Request(url, { method: 'POST', headers, body: JPEG }), env);
  assert.equal(response.status, 200);
  const { id } = await response.json();
  assert.match(id, /^[0-9a-f]{24}$/);
  const stored = kv.store.get('wallpaper:' + id);
  assert.deepEqual(stored.metadata, { type: 'image/jpeg' });
  assert.equal(stored.options.expirationTtl, 7 * 24 * 60 * 60);
  assert.equal(imageMatches(new TextEncoder().encode('RIFF\0\0\0\0WEBPVP8 '), 'image/webp'), true);
});

test('saving makes the chosen upload permanent and removes the replaced photo', async () => {
  const oldPhoto = 'b'.repeat(24);
  const kv = memoryKv({ profile_config: JSON.stringify(withAppearance({ wallpaper: 'photo', photo: oldPhoto, glass: 'frost' })) });
  kv.store.set('wallpaper:' + oldPhoto, { value: JPEG, metadata: { type: 'image/jpeg' }, options: {} });
  kv.store.set('wallpaper:' + PHOTO, { value: JPEG, metadata: { type: 'image/jpeg' }, options: { expirationTtl: 604800 } });
  const env = { ADMIN_LANGUAGE: 'en', SESSION_SECRET: 'local-test-only', PROFILE_KV: kv };
  const request = (appearance) => new Request('https://example.com/api/admin/config', { method: 'PUT', headers, body: JSON.stringify(withAppearance(appearance)) });
  const headers = await adminHeaders(env);
  const response = await site.fetch(request({ wallpaper: 'photo', photo: PHOTO, glass: 'liquid' }), env);
  assert.equal(response.status, 200);
  assert.equal(kv.store.get('wallpaper:' + PHOTO).options.expirationTtl, undefined);
  assert.deepEqual(kv.store.get('wallpaper:' + PHOTO).metadata, { type: 'image/jpeg' });
  assert.equal(kv.store.has('wallpaper:' + oldPhoto), false);
  const missing = await site.fetch(request({ wallpaper: 'photo', photo: 'c'.repeat(24), glass: 'off' }), env);
  assert.equal(missing.status, 400);
  assert.equal((await missing.json()).error, uiFor('en').api.wallpaperMissing);
  assert.equal(JSON.parse(kv.store.get('profile_config').value).appearance.photo, PHOTO);
  assert.equal((await site.fetch(request({ wallpaper: 'ocean', photo: '', glass: 'off' }), env)).status, 200);
  assert.equal(kv.store.has('wallpaper:' + PHOTO), false);
});

test('wallpaper photos are served with their type and a long immutable cache', async () => {
  const kv = memoryKv();
  kv.store.set('wallpaper:' + PHOTO, { value: JPEG.buffer, metadata: { type: 'image/jpeg' }, options: {} });
  const env = { ADMIN_LANGUAGE: 'en', SESSION_SECRET: 'local-test-only', PROFILE_KV: kv };
  const response = await worker.fetch(new Request('https://example.com/wallpaper/' + PHOTO), env, { waitUntil() {} });
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('Content-Type'), 'image/jpeg');
  assert.equal(response.headers.get('Cache-Control'), 'public, max-age=31536000, immutable');
  assert.equal(response.headers.get('X-Content-Type-Options'), 'nosniff');
  assert.deepEqual(new Uint8Array(await response.arrayBuffer()), JPEG);
  const head = await worker.fetch(new Request('https://example.com/wallpaper/' + PHOTO, { method: 'HEAD' }), env);
  assert.equal(head.status, 200);
  assert.equal(await head.text(), '');
  const unknown = await worker.fetch(new Request('https://example.com/wallpaper/' + 'd'.repeat(24)), env);
  assert.equal(unknown.status, 404);
  assert.equal(unknown.headers.get('Cache-Control'), 'no-store');
  assert.equal((await worker.fetch(new Request('https://example.com/wallpaper/' + PHOTO, { method: 'POST' }), env)).status, 405);
});

test('content security policy allows only the Cloudflare Web Analytics beacon beyond self', async () => {
  const response = await site.fetch(new Request(`https://example.com/wallpaper/${PHOTO}`), { PROFILE_KV: memoryKv() }, { waitUntil() {} });
  const csp = response.headers.get('Content-Security-Policy');
  assert.match(csp, /script-src 'self' https:\/\/static\.cloudflareinsights\.com;/);
  assert.match(csp, /connect-src 'self' https:\/\/cloudflareinsights\.com;/);
  assert.doesNotMatch(csp, /unsafe-inline|unsafe-eval/);
});

test('child-span rules and scripts leave the liquid glass canvas (.lg-lens) alone', async () => {
  const { readFile } = await import('node:fs/promises');
  const css = await readFile(new URL('../public/styles-v6.css', import.meta.url), 'utf8');
  const app = await readFile(new URL('../public/app-v3.js', import.meta.url), 'utf8');
  assert.match(css, /\.theme-toggle>span:not\(\.theme-track,\.lg-lens\) \{/);
  assert.doesNotMatch(css, /\.preferences label>span \{|\.theme-toggle>span:not\(\.theme-track\) \{/);
  // The glass goes on the round button only; the language menu next to it keeps its own CSS frost.
  assert.match(app, /const GLASS = "[^"]*\.language-button"/);
  assert.doesNotMatch(app + css, /\.preferences (label|select)/);
});

test('the theme follows the system unless the visitor picked the other scheme', async () => {
  const { readFile } = await import('node:fs/promises');
  const app = await readFile(new URL('../public/app-v3.js', import.meta.url), 'utf8');
  // The old key could lock a scheme picked once; it is cleared and a new key is used.
  assert.match(app, /removePreference\("contact-theme"\);/);
  assert.match(app, /readPreference\("contact-scheme"\)/);
  // Toggling back to the system scheme stores nothing, and a system change returns to auto.
  assert.match(app, /applyTheme\(next === system \? "auto" : next, true\)/);
  assert.match(app, /colorScheme\.addEventListener\("change", \(\) => applyTheme\("auto", currentTheme !== "auto"\)\)/);
});

test('tooltips do not inherit the wallpaper text outline', async () => {
  const { readFile } = await import('node:fs/promises');
  const css = await readFile(new URL('../public/styles-v6.css', import.meta.url), 'utf8');
  assert.match(css, /\.footer-visitor-count,\.contact-icon-button::after \{ text-shadow:none \}/);
});

test('text placed directly on a wallpaper is black with a white edge in light mode and white with a black edge in dark mode', async () => {
  const { readFile } = await import('node:fs/promises');
  const css = await readFile(new URL('../public/styles-v6.css', import.meta.url), 'utf8');
  assert.match(css, /--text-edge:rgba\(255,255,255,\.85\); --edge-ink:#000 \}/);
  assert.match(css, /:root\[data-theme="dark"\] \{ --text-edge:rgba\(0,0,0,\.62\); --edge-ink:#fff \}/);
  assert.match(css, /:root:not\(\[data-theme="light"\]\) \{ --text-edge:rgba\(0,0,0,\.62\); --edge-ink:#fff \}/);
  assert.match(css, /:is\(\.identity h1,\.bio,\.links-hub h2,footer,[^)]*\) \{ color:var\(--edge-ink\) \}/);
});
