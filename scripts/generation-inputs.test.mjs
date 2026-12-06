import test from 'node:test';
import assert from 'node:assert/strict';
import { generationOptions, jobGenerationInput, referenceNeedsNewSession } from '../src/generationInputs.ts';

const image = { providerId:'original', modelId:'gpt-image-2.6' };
const session = { draft:'未提交的草稿', referenceIds:['draft-ref'], size:'1536x1024', quality:'medium', outputFormat:'webp', outputCompression:'0', imageCount:'2' };
const job = { sessionId:'session', prompt:'实际提交', originalPrompt:'原始意图', referenceIds:['ref-b','ref-a'], contextMode:'continue', imageSelection:image };

test('Image and unidentified legacy results open a new session while imports and Responses stay selectable', () => {
  const result = { sessionId:'existing', model:'gpt-image-2' };
  assert.equal(referenceNeedsNewSession(result), true);
  assert.equal(referenceNeedsNewSession({...result, apiMode:'images', responseId:'vendor-id'}), true);
  assert.equal(referenceNeedsNewSession({...result, apiMode:'responses'}), false);
  assert.equal(referenceNeedsNewSession({...result, responseId:'resp-old'}), false);
  assert.equal(referenceNeedsNewSession({...result, referenceOnly:true}), false);
  assert.equal(referenceNeedsNewSession({...result, model:'本地导入'}), false);
});

test('WebP quality presets and lossless survive building and reloading a generation request', () => {
  for (const value of ['80', '85', '90', '95', 'lossless']) {
    const generation = generationOptions({...session,outputCompression:value}, image.modelId, 'images');
    assert.equal(generation.outputFormat, 'webp');
    assert.equal(generation.outputCompression, value === 'lossless' ? value : Number(value));
    assert.deepEqual(jobGenerationInput({...job,generationOptions:generation}, session, image, 'images').outputCompression, generation.outputCompression);
  }
  assert.equal(generationOptions({...session,outputFormat:'png',outputCompression:'85'}, image.modelId, 'images').outputCompression, undefined);
});

test('retry uses the saved request independently of the current editor', () => {
  const generationOptions = { size:'1024x1024', quality:'low', outputFormat:'gif', frameCount:4, frameDurationMs:100 };
  const input = jobGenerationInput({...job, apiMode:'responses', generationOptions}, session, {providerId:'other',modelId:'other'}, 'images');
  assert.deepEqual(input, {...generationOptions, ...job, apiMode:'responses'});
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
