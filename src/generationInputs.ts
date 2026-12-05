import type { GenerationOptions, GenerationRequest, Job, ModelSelection, Session, Settings } from './types';

type EditorOptions = Pick<Session, keyof GenerationOptions>;

export function generationOptions(input: EditorOptions, model: string, apiMode: Settings['generation']['apiMode']): GenerationOptions {
  const imageControls = /(?:^|\/)gpt-image-/i.test(model);
  const complexityControl = /(?:^|\/)gpt-image-2\.6(?:-|$)/i.test(model);
  const format = input.outputFormat || 'png';
  return {
    size: input.size || 'auto', quality: input.quality || 'auto',
    complexity: complexityControl ? input.complexity : undefined,
    moderation: imageControls ? input.moderation : undefined,
    background: imageControls ? input.background : undefined,
    outputFormat: imageControls ? format : undefined,
    outputCompression: imageControls && ['jpeg', 'webp'].includes(format) && input.outputCompression ? Number(input.outputCompression) : undefined,
    imageCount: apiMode === 'images' ? (format === 'svg' ? 1 : Number(input.imageCount || '1')) : undefined,
    frameCount: format === 'gif' ? Number(input.frameCount || '9') : undefined,
    frameDurationMs: format === 'gif' ? Number(input.frameDurationMs || '200') : undefined,
  };
}

export function jobGenerationInput(job: Job, session: Session, defaultModel: ModelSelection, apiMode: Settings['generation']['apiMode']): GenerationRequest {
  const imageSelection = job.imageSelection ?? session.imageSelection ?? defaultModel;
  return {
    ...(job.generationOptions ?? generationOptions(session, imageSelection.modelId, apiMode)),
    sessionId: job.sessionId, prompt: job.prompt, originalPrompt: job.originalPrompt || job.prompt,
    referenceIds: job.referenceIds ?? [], contextMode: job.contextMode ?? 'new', imageSelection,
  };
}
