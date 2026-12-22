import { CONFIG_KEY, DEFAULT_CONFIG, LANGUAGES, MAX_BODY_BYTES, MAX_WALLPAPER_BYTES, WALLPAPER_TYPES, adminLanguage, detectLanguage, normalizeConfig, publicConfig, validateConfig, wallpaperKey } from "./config.js";
import { AUTH_KEY, adminSessionValid, clearSessionCookie, createPasswordRecord, createSession, credentialsValid, loadAuth, readCookie, sameOrigin, sessionCookie } from "./auth.js";
import { renderAdmin, renderForbidden, renderHome, renderLogin, renderNotFound } from "./render.js";
import { uiFor } from "./i18n.js";
import { newVisitorCookie, visitorCookieValid, visitorIpHash } from "./visitors.js";

const securityHeaders = {
  "Content-Security-Policy": "default-src 'self'; script-src 'self' https://static.cloudflareinsights.com; style-src 'self'; img-src 'self' https: data:; connect-src 'self' https://cloudflareinsights.com; base-uri 'none'; frame-ancestors 'none'; form-action 'self'",
  "Referrer-Policy": "strict-origin-when-cross-origin",
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "DENY",
  "Permissions-Policy": "camera=(), microphone=(), geolocation=()"
};

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const lang = adminLanguage(env.ADMIN_LANGUAGE);
    const message = uiFor(lang).api;
    try {
      const wallpaper = /^\/wallpaper\/([0-9a-f]{24})$/.exec(url.pathname);
      if (wallpaper) return await serveWallpaper(request, env, ctx, wallpaper[1], lang);
      const avatar = /^\/avatar\/([0-9a-f]{24})$/.exec(url.pathname);
      if (avatar) return await serveAvatar(request, env, ctx, avatar[1], lang);
      if (url.pathname === "/api/admin/wallpaper") return await handleWallpaperUpload(request, env, lang);
      if (url.pathname === "/api/profile") return request.method === "GET" ? json(publicConfig(await loadConfig(env)), 200, { "Cache-Control": "no-store" }) : methodNotAllowed("GET", lang);
      if (url.pathname === "/api/admin/config") return await handleAdminApi(request, env, url, lang);
      if (url.pathname === "/api/admin/backup") return await handleBackup(request, env, lang);
      if (url.pathname === "/api/admin/password") return await handlePasswordApi(request, env, url, lang);
      if (url.pathname === "/admin/login") return await handleLogin(request, env, url, lang);
      if (url.pathname === "/admin/logout") return handleLogout(request, url, lang);
      if (url.pathname === "/admin" || url.pathname === "/admin/") {
        if (request.method !== "GET" && request.method !== "HEAD") return methodNotAllowed("GET, HEAD", lang);
        if (!(await adminSessionValid(request, env))) return redirect("/admin/login");
        return html(renderAdmin(await loadConfig(env), lang), 200, { "Cache-Control": "no-store" });
      }
      if (url.pathname === "/" && (request.method === "GET" || request.method === "HEAD")) {
        const [config, visitor] = await Promise.all([loadConfig(env).then(withAvatarUrl), countVisitor(request, env, url)]);
        const cookies = request.headers.get("Cookie") || "";
        const language = readCookie(cookies, "contact-language");
        const scheme = readCookie(cookies, "contact-scheme");
        const publicLang = LANGUAGES.includes(language) ? language : detectLanguage(request.headers.get("Accept-Language") || "");
        const theme = ["light", "dark"].includes(scheme) ? scheme : "auto";
        return html(renderHome(config, publicLang, url.origin, visitor.count, theme), 200, { "Cache-Control": "no-store", ...visitor.headers });
      }
      const asset = await env.ASSETS.fetch(request);
      if (asset.status !== 404) return withSecurity(asset);
      if (url.pathname.startsWith("/api/")) return json({ error: message.notFound }, 404);
      return html(renderNotFound(detectLanguage(request.headers.get("Accept-Language") || "")), 404);
    } catch {
      console.error("Request failed");
      return url.pathname.startsWith("/api/")
        ? json({ error: message.serverError }, 500, { "Cache-Control": "no-store" })
        : new Response(message.serverError, { status: 500, headers: { ...securityHeaders, "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" } });
    }
  }
};

// A counter problem never blocks the page; it only hides the number.
async function countVisitor(request, env, url) {
  const visitor = { count: null, headers: {} };
  if (request.method !== "GET" || !env.VISITOR_COUNTER) return visitor;
  try {
    const existing = await visitorCookieValid(request, env.SESSION_SECRET);
    const ip = await visitorIpHash(request, env.SESSION_SECRET);
    const stub = env.VISITOR_COUNTER.get(env.VISITOR_COUNTER.idFromName("site"));
    const response = await stub.fetch("https://counter.invalid/visit", { method: "POST", body: JSON.stringify({ existing, ip, day: new Date().toISOString().slice(0, 10) }) });
    const result = await response.json();
    visitor.count = result.count;
    if (result.counted && !existing) visitor.headers["Set-Cookie"] = await newVisitorCookie(env.SESSION_SECRET, url.protocol === "https:");
  } catch (error) {
    console.error("Visitor counter failed", error instanceof Error ? error.message : "Unknown error");
  }
  return visitor;
}

async function handleAdminApi(request, env, url, lang) {
  const message = uiFor(lang).api;
  if (!(await adminSessionValid(request, env))) return json({ error: message.unauthorized }, 401);
  if (request.method === "GET") return json(await loadConfig(env), 200, { "Cache-Control": "no-store" });
  if (request.method !== "PUT") return methodNotAllowed("GET, PUT", lang);
  if (!sameOrigin(request)) return json({ error: message.invalidOrigin }, 403);
  const contentType = request.headers.get("Content-Type") || "";
  if (!contentType.toLowerCase().startsWith("application/json")) return json({ error: message.jsonRequired }, 415);
  const bodyText = await readBody(request, MAX_BODY_BYTES);
  if (bodyText === null) return json({ error: message.bodyTooLarge }, 413);
  let candidate;
  try { candidate = JSON.parse(bodyText); } catch { return json({ error: message.invalidJson }, 400); }
  if (!candidate || typeof candidate !== "object" || Array.isArray(candidate)) return json({ error: message.validationFailed }, 400);
  const errors = validateConfig(candidate, lang);
  if (errors.length) return json({ error: message.validationFailed, details: errors }, 400);
  const config = normalizeConfig(candidate);
  const normalizedErrors = validateConfig(config, lang);
  if (normalizedErrors.length) return json({ error: message.validationFailed, details: normalizedErrors }, 400);
  const previousPhoto = (await loadConfig(env)).appearance.photo;
  const photo = config.appearance.photo;
  if (photo && photo !== previousPhoto) {
    // Uploads stay temporary until a save selects them; keep the chosen one without expiry.
    const pending = await env.PROFILE_KV.getWithMetadata(wallpaperKey(photo), "arrayBuffer");
    if (!pending?.value) return json({ error: message.wallpaperMissing }, 400);
    await env.PROFILE_KV.put(wallpaperKey(photo), pending.value, { metadata: pending.metadata });
  }
  await env.PROFILE_KV.put(CONFIG_KEY, JSON.stringify(config));
  if (previousPhoto && previousPhoto !== photo) {
    try { await env.PROFILE_KV.delete(wallpaperKey(previousPhoto)); }
    catch { console.error("Old wallpaper cleanup failed"); }
  }
  return json(config, 200, { "Cache-Control": "no-store" });
}

// Raw image body (the browser already resized it); stored for 7 days until a save selects it.
async function handleWallpaperUpload(request, env, lang) {
  const message = uiFor(lang).api;
  if (!(await adminSessionValid(request, env))) return json({ error: message.unauthorized }, 401);
  if (request.method !== "POST") return methodNotAllowed("POST", lang);
  if (!sameOrigin(request)) return json({ error: message.invalidOrigin }, 403);
  const type = (request.headers.get("Content-Type") || "").toLowerCase().split(";")[0].trim();
  if (!WALLPAPER_TYPES.includes(type)) return json({ error: message.imageRequired }, 415);
  const bytes = await readBytes(request, MAX_WALLPAPER_BYTES);
  if (bytes === null) return json({ error: message.bodyTooLarge }, 413);
  if (!imageMatches(bytes, type)) return json({ error: message.invalidImage }, 400);
  const id = await contentId(bytes);
  // Re-uploading the photo already in use must not give it an expiry.
  if ((await loadConfig(env)).appearance.photo !== id) {
    await env.PROFILE_KV.put(wallpaperKey(id), bytes, { expirationTtl: 7 * 24 * 60 * 60, metadata: { type } });
  }
  return json({ id }, 200, { "Cache-Control": "no-store" });
}

async function serveWallpaper(request, env, ctx, id, lang) {
  return serveImage(request, ctx, lang, async () => {
    const stored = await env.PROFILE_KV.getWithMetadata(wallpaperKey(id), "arrayBuffer");
    if (!stored?.value) return null;
    return { body: stored.value, type: WALLPAPER_TYPES.includes(stored.metadata?.type) ? stored.metadata.type : "image/jpeg" };
  });
}

// An uploaded avatar is a data URL inside the settings. Pages link to it by hash, so browsers cache it
// instead of receiving it several times in every page.
async function serveAvatar(request, env, ctx, id, lang) {
  return serveImage(request, ctx, lang, async () => {
    const { avatar } = await loadConfig(env);
    const match = /^data:(image\/(?:jpeg|png|webp));base64,([a-z0-9+/]+={0,2})$/i.exec(avatar);
    if (!match) return null;
    // A page and this request can see different settings while KV syncs: show the current avatar, uncached.
    return { body: Uint8Array.from(atob(match[2]), (character) => character.charCodeAt(0)), type: match[1].toLowerCase(), temporary: await contentId(new TextEncoder().encode(avatar)) !== id };
  });
}

async function withAvatarUrl(config) {
  return config.avatar.startsWith("data:") ? { ...config, avatar: `/avatar/${await contentId(new TextEncoder().encode(config.avatar))}` } : config;
}

async function contentId(bytes) {
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  return [...digest.slice(0, 12)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

// Ids are content hashes, so a response never changes and can be cached for a year.
async function serveImage(request, ctx, lang, load) {
  if (request.method !== "GET" && request.method !== "HEAD") return methodNotAllowed("GET, HEAD", lang);
  const cache = typeof caches === "undefined" ? null : caches.default;
  const url = new URL(request.url);
  const cacheKey = new Request(url.origin + url.pathname);
  const cached = await cache?.match(cacheKey);
  if (cached) return request.method === "HEAD" ? new Response(null, cached) : cached;
  const image = await load();
  if (!image) return new Response(uiFor(lang).api.notFound, { status: 404, headers: { ...securityHeaders, "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" } });
  const response = new Response(image.body, { headers: { ...securityHeaders, "Content-Type": image.type, "Cache-Control": image.temporary ? "no-store" : "public, max-age=31536000, immutable" } });
  if (cache && ctx?.waitUntil && !image.temporary) ctx.waitUntil(cache.put(cacheKey, response.clone()).catch(() => {}));
  return request.method === "HEAD" ? new Response(null, response) : response;
}

export function imageMatches(bytes, type) {
  if (type === "image/jpeg") return bytes.length > 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  const text = (start, end) => String.fromCharCode(...bytes.slice(start, end));
  return type === "image/webp" && bytes.length > 12 && text(0, 4) === "RIFF" && text(8, 12) === "WEBP";
}

async function loadConfig(env) {
  const stored = await env.PROFILE_KV.get(CONFIG_KEY, "json");
  return stored ? normalizeConfig(stored) : normalizeConfig(DEFAULT_CONFIG);
}

async function handleBackup(request, env, lang) {
  const message = uiFor(lang).api;
  const headers = { "Cache-Control": "no-store" };
  if (!(await adminSessionValid(request, env))) return json({ error: message.unauthorized }, 401, headers);
  if (request.method === "GET") {
    return json({ format: "contact-hub", version: 1, config: await loadConfig(env) }, 200, {
      ...headers, "Content-Disposition": 'attachment; filename="contact-hub-settings.json"'
    });
  }
  if (request.method !== "POST") return methodNotAllowed("GET, POST", lang);
  if (!sameOrigin(request)) return json({ error: message.invalidOrigin }, 403, headers);
  if (!(request.headers.get("Content-Type") || "").toLowerCase().startsWith("application/json")) return json({ error: message.jsonRequired }, 415, headers);
  const body = await readBody(request, 1024 * 1024);
  if (body === null) return json({ error: message.bodyTooLarge }, 413, headers);
  let backup;
  try { backup = JSON.parse(body); }
  catch { return json({ error: message.invalidJson }, 400, headers); }
  if (backup?.format !== "contact-hub" || backup.version !== 1 || !backup.config || typeof backup.config !== "object" || Array.isArray(backup.config)) return json({ error: message.invalidBackup }, 400, headers);
  // Incomplete text can be recovered into the editor, never directly saved or rendered publicly.
  const draft = new URL(request.url).searchParams.get('draft') === '1';
  const errors = validateConfig(backup.config, lang, draft);
  if (errors.length) return json({ error: message.validationFailed, details: errors }, 400, headers);
  const config = normalizeConfig(backup.config);
  if (new TextEncoder().encode(JSON.stringify(config)).byteLength > MAX_BODY_BYTES) return json({ error: message.bodyTooLarge }, 413, headers);
  // Validation only: the existing Save action is the sole configuration write path.
  return json(config, 200, headers);
}

async function handleLogin(request, env, url, lang) {
  const message = uiFor(lang).api;
  if (request.method === "GET" || request.method === "HEAD") {
    if (await adminSessionValid(request, env)) return redirect("/admin");
    return html(renderLogin(await withAvatarUrl(await loadConfig(env)), "", lang), 200, { "Cache-Control": "no-store" });
  }
  if (request.method !== "POST") return methodNotAllowed("GET, HEAD, POST", lang);
  const config = await withAvatarUrl(await loadConfig(env));
  if (!sameOrigin(request)) return html(renderLogin(config, message.loginOrigin, lang), 403, { "Cache-Control": "no-store" });
  const type = request.headers.get("Content-Type") || "";
  if (!type.toLowerCase().startsWith("application/x-www-form-urlencoded")) return html(renderLogin(config, message.loginFormat, lang), 415, { "Cache-Control": "no-store" });
  const body = await readBody(request, 4096);
  if (body === null) return html(renderLogin(config, message.loginTooLarge, lang), 413, { "Cache-Control": "no-store" });
  const data = new URLSearchParams(body);
  const password = String(data.get("password") || "");
  const auth = await loadAuth(env);
  if (!(await credentialsValid(password, env, auth))) return html(renderLogin(config, message.passwordWrong, lang), 401, { "Cache-Control": "no-store" });
  const token = await createSession(env.SESSION_SECRET, Date.now(), auth?.sessionRevision || "");
  return redirect("/admin", { "Set-Cookie": sessionCookie(token, url.protocol === "https:") });
}

async function handlePasswordApi(request, env, url, lang) {
  const message = uiFor(lang).api;
  if (!(await adminSessionValid(request, env))) return json({ error: message.unauthorized }, 401);
  if (request.method !== "POST") return methodNotAllowed("POST", lang);
  if (!sameOrigin(request)) return json({ error: message.invalidOrigin }, 403);
  if (!(request.headers.get("Content-Type") || "").toLowerCase().startsWith("application/json")) return json({ error: message.jsonRequired }, 415);
  const body = await readBody(request, 4096);
  if (body === null) return json({ error: message.bodyTooLarge }, 413);
  let input;
  try { input = JSON.parse(body); } catch { return json({ error: message.invalidJson }, 400); }
  if (!input || typeof input !== "object" || Array.isArray(input)) return json({ error: message.invalidJson }, 400);
  const currentPassword = typeof input.currentPassword === "string" ? input.currentPassword : "";
  const newPassword = typeof input.newPassword === "string" ? input.newPassword : "";
  if (!newPassword) return json({ error: message.newPasswordEmpty }, 400);
  const auth = await loadAuth(env);
  if (!(await credentialsValid(currentPassword, env, auth))) return json({ error: message.currentPasswordWrong }, 400);
  const record = await createPasswordRecord(newPassword);
  await env.PROFILE_KV.put(AUTH_KEY, JSON.stringify(record));
  return json({ ok: true }, 200, { "Set-Cookie": clearSessionCookie(url.protocol === "https:"), "Cache-Control": "no-store" });
}

async function handleLogout(request, url, lang) {
  if (request.method !== "POST") return methodNotAllowed("POST", lang);
  if (!sameOrigin(request)) return html(renderForbidden(lang), 403);
  return redirect("/", { "Set-Cookie": clearSessionCookie(url.protocol === "https:") });
}

function html(body, status = 200, extra = {}) {
  return new Response(body, { status, headers: { "Content-Type": "text/html; charset=utf-8", ...securityHeaders, ...extra } });
}
function json(body, status = 200, extra = {}) {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", ...securityHeaders, ...extra } });
}

// Bound allocation before parsing, including requests without Content-Length.
export async function readBody(request, limit) {
  if (Number(request.headers.get("Content-Length")) > limit) return null;
  if (!request.body) return "";
  const reader = request.body.getReader();
  const decoder = new TextDecoder();
  let text = "", size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) return text + decoder.decode();
      size += value.byteLength;
      if (size > limit) { await reader.cancel().catch(() => {}); return null; }
      text += decoder.decode(value, { stream: true });
    }
  } finally { reader.releaseLock(); }
}
// Binary counterpart of readBody with the same streaming limit.
async function readBytes(request, limit) {
  if (Number(request.headers.get("Content-Length")) > limit) return null;
  if (!request.body) return new Uint8Array();
  const reader = request.body.getReader();
  const chunks = [];
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > limit) { await reader.cancel().catch(() => {}); return null; }
      chunks.push(value);
    }
  } finally { reader.releaseLock(); }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
  return bytes;
}
function methodNotAllowed(allow, lang) { return json({ error: lang === "zh-TW" ? "不支援此請求方法" : lang === "ja" ? "この操作は許可されていません" : "Method not allowed" }, 405, { Allow: allow }); }
function redirect(location, headers = {}) { return new Response(null, { status: 303, headers: { Location: location, ...securityHeaders, ...headers } }); }
function withSecurity(response) { const headers = new Headers(response.headers); Object.entries(securityHeaders).forEach(([key, value]) => headers.set(key, value)); return new Response(response.body, { status: response.status, statusText: response.statusText, headers }); }
