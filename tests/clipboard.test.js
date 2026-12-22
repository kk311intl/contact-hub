import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { publicStrings } from "../src/i18n.js";

// The public page passes the strings for all three languages in #bootstrap.
const BOOTSTRAP = { textContent: JSON.stringify({ ui: publicStrings() }) };

test("clipboard feedback follows the current visitor language and reports failures", async () => {
  const source = readFileSync(new URL("../public/app-v3.js", import.meta.url), "utf8");
  for (const [language, success, failure] of [
    ["zh-Hant", "已複製帳戶", "無法複製，請手動複製："],
    ["en", "Account copied", "Could not copy. Please copy manually: "],
    ["ja", "アカウントをコピーしました", "コピーできませんでした。手動でコピーしてください："]
  ]) {
    for (const denied of [false, true]) {
      let click, copied;
      const button = { dataset: { copy: "example-account" }, addEventListener: (_, handler) => { click = handler; } };
      const toast = { classList: { remove() {} } };
      const document = {
        documentElement: { lang: "en", dataset: {} },
        querySelector: (selector) => selector === "#bootstrap" ? BOOTSTRAP : selector === "[data-toast]" ? toast : null,
        querySelectorAll: (selector) => selector === "[data-copy]" ? [button] : []
      };
      vm.runInNewContext(source, {
        document, localStorage: { getItem: () => null },
        matchMedia: () => ({ matches: false, addEventListener() {} }),
        navigator: { language: "en", clipboard: { writeText: async (value) => {
          if (denied) throw new Error("Permission denied");
          copied = value;
        } } },
        setTimeout: () => 0, clearTimeout() {}
      });
      document.documentElement.lang = language;
      await click();
      assert.equal(toast.textContent, denied ? failure + button.dataset.copy : success);
      assert.equal(toast.className, denied ? "toast show error" : "toast show");
      assert.equal(copied, denied ? undefined : button.dataset.copy);
    }
  }
});

test("denied storage does not prevent language, theme or event initialization", () => {
  const source = readFileSync(new URL("../public/app-v3.js", import.meta.url), "utf8");
  for (const language of ['zh-TW', 'ja', 'en']) {
    const document = {
      documentElement: { lang: 'en', dataset: {} },
      querySelector: (selector) => selector === '#bootstrap' ? BOOTSTRAP : null, querySelectorAll: () => []
    };
    const context = vm.createContext({
      document, navigator: { language },
      localStorage: { getItem() { throw new Error('Denied'); }, setItem() { throw new Error('Denied'); } },
      matchMedia: () => ({ matches: true, addEventListener() {} })
    });
    vm.runInContext(source, context);
    assert.equal(document.documentElement.lang, language === 'zh-TW' ? 'zh-Hant' : language);
    assert.equal(document.documentElement.dataset.theme, 'auto');
    vm.runInContext("applyLanguage('ja', true); applyTheme('light', true)", context);
    assert.equal(document.documentElement.lang, 'ja');
    assert.equal(document.documentElement.dataset.theme, 'light');
  }
});

test('invalid stored language keys fall back to the browser language', () => {
  const source = readFileSync(new URL('../public/app-v3.js', import.meta.url), 'utf8');
  for (const stored of ['__proto__', 'constructor', 'toString']) {
    const document = { documentElement: { lang: 'en', dataset: {} }, querySelector: (selector) => selector === '#bootstrap' ? BOOTSTRAP : null, querySelectorAll: () => [] };
    vm.runInNewContext(source, { document, navigator: { language: 'ja' }, localStorage: { getItem: key => key === 'contact-language' ? stored : null }, matchMedia: () => ({ matches: false, addEventListener() {} }) });
    assert.equal(document.documentElement.lang, 'ja');
  }
});
