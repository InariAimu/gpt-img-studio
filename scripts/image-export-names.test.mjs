import test from 'node:test';
import assert from 'node:assert/strict';
import { imageExportFilenames } from '../src/sessionImages.ts';

const session = { id: 'session', title: '雨夜街景', titleSource: 'automatic' };
const image = (id, createdAt, extra = {}) => ({ id, createdAt, title: '旧提示词片段', sessionId: 'session', ...extra });
const previous = image('legacy', '01');
const first = image('z', '04');
const second = image('a', '04');
const latest = image('latest', '05');
const document = { sessions: [session], assets: [latest, second, first, previous] };
const jobs = [{ id: 'failed', createdAt: '02', assetIds: [] }, { id: 'batch', createdAt: '03', assetIds: ['z', 'a'] }];

test('single and filtered batch exports share the conversation round and within-round order', async () => {
  const loadJobs = async id => { assert.equal(id, session.id); return jobs; };
  assert.deepEqual(await imageExportFilenames([latest, second, previous, first], document, 'webp', loadJobs),
    ['雨夜街景-003.webp', '雨夜街景-002-02.webp', '雨夜街景-001.webp', '雨夜街景-002-01.webp']);
  assert.deepEqual(await imageExportFilenames([second], document, 'png', loadJobs), ['雨夜街景-002-02.png']);
});

test('manual and legacy titles, unnamed sessions and imports have usable filenames', async () => {
  for (const [title, titleSource, expected] of [
    ['手动/命名', 'manual', '手动_命名'], ['历史标题', undefined, '历史标题'],
    ['新会话', undefined, '未命名会话'], ['派生占位名称', 'default', '未命名会话'],
  ]) {
    const doc = { ...document, sessions: [{ ...session, title, titleSource }] };
    assert.deepEqual(await imageExportFilenames([previous], doc, 'png', async () => []), [expected + '-001.png']);
  }
  const imported = image('imported', '01', { sessionId: '', title: '参考图.png' });
  assert.deepEqual(await imageExportFilenames([imported], document, 'webp', () => assert.fail()), ['参考图.webp']);
});
