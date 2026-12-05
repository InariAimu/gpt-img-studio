import test from 'node:test';
import assert from 'node:assert/strict';
import { jobGenerationInput } from '../src/generationInputs.ts';

const image = { providerId:'original', modelId:'gpt-image-2.6' };
const session = { draft:'未提交的草稿', referenceIds:['draft-ref'], size:'1536x1024', quality:'medium', outputFormat:'webp', outputCompression:'0', imageCount:'2' };
const job = { sessionId:'session', prompt:'实际提交', originalPrompt:'原始意图', referenceIds:['ref-b','ref-a'], contextMode:'continue', imageSelection:image };

test('retry uses the saved request independently of the current editor', () => {
  const generationOptions = { size:'1024x1024', quality:'low', outputFormat:'gif', frameCount:4, frameDurationMs:100 };
  const input = jobGenerationInput({...job, generationOptions}, session, {providerId:'other',modelId:'other'}, 'responses');
  assert.deepEqual(input, {...generationOptions, ...job});
  assert.equal(session.draft, '未提交的草稿');
});

test('older jobs keep their own prompt and references and recover missing options from the session', () => {
  const input = jobGenerationInput(job, session, image, 'images');
  assert.deepEqual(input.referenceIds, job.referenceIds);
  assert.equal(input.prompt, job.prompt);
  assert.equal(input.size, session.size);
  assert.equal(input.outputCompression, 0);
  assert.equal(input.imageCount, 2);
});
