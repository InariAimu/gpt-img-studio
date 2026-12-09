import assert from 'node:assert/strict';
import test from 'node:test';
import { assetModelLabel, resolveLocale, sessionDisplayTitle, tr } from '../src/i18n.ts';
import { messages } from '../src/i18n/messages.ts';

test('selects the first supported system language and falls back to English', () => {
  assert.equal(resolveLocale(['fr-FR', 'ja-JP', 'en-US']), 'ja');
  assert.equal(resolveLocale(['zh-Hant-HK']), 'zh-CN');
  assert.equal(resolveLocale(['en-GB', 'zh-CN']), 'en');
  assert.equal(resolveLocale(['de-DE']), 'en');
  assert.equal(resolveLocale([]), 'en');
});

test('translations retain all interpolation slots', () => {
  const slots = text => (text.match(/\{\d+\}/g) ?? []).sort();
  for (const [source, translations] of Object.entries(messages)) {
    for (const translated of translations) {
      assert.deepEqual(slots(translated), slots(source), source);
    }
  }
});

test('built-in labels follow the locale while user titles and model IDs are preserved', () => {
  assert.equal(sessionDisplayTitle({ title: '新会话', titleSource: 'default' }), tr('新会话'));
  assert.equal(sessionDisplayTitle({ title: '首次创作' }), tr('首次创作'));
  for (const titleSource of ['manual', 'automatic']) {
    assert.equal(sessionDisplayTitle({ title: '新会话', titleSource }), '新会话');
  }
  assert.equal(assetModelLabel({ model: '设计示例', demo: true }), tr('设计示例'));
  assert.equal(assetModelLabel({ model: '设计示例', demo: false }), '设计示例');
  assert.equal(assetModelLabel({ model: '本地导入' }), tr('本地导入'));
});
