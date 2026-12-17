// Builds the Wrangler config for an automated deployment from environment variables,
// using wrangler.example.jsonc as the only template. The output file is Git-ignored.
//
//   WORKER_NAME        required  existing Worker name
//   KV_NAMESPACE_ID    required  32-character PROFILE_KV namespace ID
//   CUSTOM_DOMAIN      optional  hostname served as a Workers custom domain; turns workers.dev off
//   ADMIN_LANGUAGE     optional  en (default), zh-TW or ja
//   LEGACY_PUBLIC_UI   optional  "true" keeps the legacy public page markup
//
// Usage: node scripts/deploy-config.mjs [output path, default .wrangler-deploy.jsonc]
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const LANGUAGES = ['en', 'zh-TW', 'ja'];

export function buildDeployConfig(template, env) {
  const config = structuredClone(template);
  const fail = (message) => { throw new Error(message); };
  const name = String(env.WORKER_NAME || '').trim();
  const kv = String(env.KV_NAMESPACE_ID || '').trim();
  const domain = String(env.CUSTOM_DOMAIN || '').trim().toLowerCase();
  const language = String(env.ADMIN_LANGUAGE || 'en').trim();
  if (!/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(name)) fail('WORKER_NAME must be a valid Worker name');
  if (!/^[0-9a-f]{32}$/.test(kv)) fail('KV_NAMESPACE_ID must be a 32-character hex ID');
  if (domain && !/^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(domain)) fail('CUSTOM_DOMAIN must be a hostname');
  if (!LANGUAGES.includes(language)) fail(`ADMIN_LANGUAGE must be one of ${LANGUAGES.join(', ')}`);

  delete config.$schema;
  config.name = name;
  config.vars = { ...config.vars, ADMIN_LANGUAGE: language };
  if (String(env.LEGACY_PUBLIC_UI || '').trim() === 'true') config.vars.LEGACY_PUBLIC_UI = 'true';
  const binding = config.kv_namespaces?.find((item) => item.binding === 'PROFILE_KV') || fail('template has no PROFILE_KV binding');
  binding.id = kv;
  if (domain) {
    config.workers_dev = false;
    config.routes = [{ pattern: domain, custom_domain: true }];
  }
  return config;
}

export function readTemplate(url = new URL('../wrangler.example.jsonc', import.meta.url)) {
  // The template is JSON with an optional comment header; strip whole-line // comments only.
  const text = readFileSync(url, 'utf8').split(/\r?\n/).filter((line) => !/^\s*\/\//.test(line)).join('\n');
  return JSON.parse(text);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const output = process.argv[2] || '.wrangler-deploy.jsonc';
  try {
    const config = buildDeployConfig(readTemplate(), process.env);
    writeFileSync(output, `${JSON.stringify(config, null, 2)}\n`);
    console.log(`Wrote ${output} for Worker "${config.name}"${config.routes ? ` on ${config.routes[0].pattern}` : ''}`);
  } catch (error) {
    console.error(error.message);
    process.exit(1);
  }
}
