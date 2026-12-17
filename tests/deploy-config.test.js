import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { buildDeployConfig, readTemplate } from '../scripts/deploy-config.mjs';

const template = readTemplate();
const env = { WORKER_NAME: 'contact', KV_NAMESPACE_ID: '0123456789abcdef0123456789abcdef' };

test('deployment config keeps the template and fills in the Worker, KV and language', () => {
  const config = buildDeployConfig(template, { ...env, ADMIN_LANGUAGE: 'zh-TW' });
  assert.equal(config.name, 'contact');
  assert.equal(config.$schema, undefined);
  assert.equal(config.main, template.main);
  assert.deepEqual(config.assets, template.assets);
  assert.deepEqual(config.migrations, template.migrations);
  assert.deepEqual(config.durable_objects, template.durable_objects);
  assert.deepEqual(config.kv_namespaces, [{ binding: 'PROFILE_KV', id: env.KV_NAMESPACE_ID }]);
  assert.deepEqual(config.vars, { ADMIN_LANGUAGE: 'zh-TW' });
  assert.equal(config.workers_dev, template.workers_dev);
  assert.equal(config.routes, undefined);
  assert.equal(template.kv_namespaces[0].id, 'YOUR_KV_NAMESPACE_ID', 'template is not modified');
});

test('a custom domain turns workers.dev off and the legacy flag is opt-in', () => {
  const config = buildDeployConfig(template, { ...env, CUSTOM_DOMAIN: 'Example.COM', LEGACY_PUBLIC_UI: 'true' });
  assert.equal(config.workers_dev, false);
  assert.deepEqual(config.routes, [{ pattern: 'example.com', custom_domain: true }]);
  assert.deepEqual(config.vars, { ADMIN_LANGUAGE: 'en', LEGACY_PUBLIC_UI: 'true' });
  assert.equal(buildDeployConfig(template, { ...env, LEGACY_PUBLIC_UI: 'false' }).vars.LEGACY_PUBLIC_UI, undefined);
});

test('deployment config rejects missing or malformed values', () => {
  assert.throws(() => buildDeployConfig(template, { ...env, WORKER_NAME: '' }), /WORKER_NAME/);
  assert.throws(() => buildDeployConfig(template, { ...env, WORKER_NAME: 'Bad_Name' }), /WORKER_NAME/);
  assert.throws(() => buildDeployConfig(template, { ...env, KV_NAMESPACE_ID: 'YOUR_KV_NAMESPACE_ID' }), /KV_NAMESPACE_ID/);
  assert.throws(() => buildDeployConfig(template, { ...env, CUSTOM_DOMAIN: 'https://example.com/' }), /CUSTOM_DOMAIN/);
  assert.throws(() => buildDeployConfig(template, { ...env, ADMIN_LANGUAGE: 'fr' }), /ADMIN_LANGUAGE/);
});

test('the workflow tests first and deploys only through the approved production environment', () => {
  const workflow = readFileSync(new URL('../.github/workflows/deploy.yml', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
  assert.match(workflow, /permissions:\n  contents: read/);
  assert.match(workflow, /deploy:\n    needs: test\n    if: vars\.DEPLOY_ENABLED == 'true' && github\.event_name != 'pull_request' && github\.ref == 'refs\/heads\/main'/);
  assert.match(workflow, /    environment: production\n/);
  assert.match(workflow, /run: npx wrangler deploy --config \.wrangler-deploy\.jsonc --keep-vars --strict/);
  assert.doesNotMatch(workflow, /--secrets-file|wrangler secret/);
});
