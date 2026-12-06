import type { Asset, GenerationOptions, GenerationRequest, Job, ModelSelection, Session, Settings } from './types';

export function referenceNeedsNewSession(asset: Asset): boolean {
  if (!asset.sessionId || asset.demo || asset.referenceOnly || asset.model === '本地导入') return false;
  return asset.apiMode === 'images' || (!asset.apiMode && !asset.responseId);
}

type EditorOptions = Pick<Session, keyof GenerationOptions>;

export function generationOptions(input: EditorOptions, model: string, apiMode: Settings['generation']['apiMode']): GenerationOptions {
  const imageControls = /(?:^|\/)gpt-image-/i.test(model);
  const complexityControl = /(?:^|\/)gpt-image-2\.6(?:-|$)/i.test(model);
  const format = input.outputFormat || 'png';
  const compression = input.outputCompression === 'lossless' ? 'lossless' : Number(input.outputCompression);
  return {
    size: input.size || 'auto', quality: input.quality || 'auto',
    complexity: complexityControl ? input.complexity : undefined,
    moderation: imageControls ? input.moderation : undefined,
    background: imageControls ? input.background : undefined,
    outputFormat: imageControls ? format : undefined,
    outputCompression: imageControls && ['jpeg', 'webp'].includes(format) && input.outputCompression ? compression : undefined,
    imageCount: apiMode === 'images' ? (format === 'svg' ? 1 : Number(input.imageCount || '1')) : undefined,
    frameCount: format === 'gif' ? Number(input.frameCount || '9') : undefined,
    frameDurationMs: format === 'gif' ? Number(input.frameDurationMs || '200') : undefined,
  };
}

export function jobGenerationInput(job: Job, session: Session, defaultModel: ModelSelection, apiMode: Settings['generation']['apiMode']): GenerationRequest {
  const imageSelection = job.imageSelection ?? session.imageSelection ?? defaultModel;
  const savedMode = job.apiMode ?? apiMode;
  return {
    ...(job.generationOptions ?? generationOptions(session, imageSelection.modelId, savedMode)),
    apiMode: savedMode,
    sessionId: job.sessionId, prompt: job.prompt, originalPrompt: job.originalPrompt || job.prompt,
    referenceIds: job.referenceIds ?? [], contextMode: job.contextMode ?? 'new', imageSelection,
  };
}
