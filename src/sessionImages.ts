import { isSessionResult } from './assetStacks.ts';
import type { Asset, Job, StudioDocument } from './types';

export function compareTurns(a: { createdAt: string; id: string }, b: { createdAt: string; id: string }) {
  const x = a.createdAt === b.createdAt ? a.id : a.createdAt;
  const y = a.createdAt === b.createdAt ? b.id : b.createdAt;
  return x === y ? 0 : x < y ? -1 : 1;
}

export function completedTurns(assets: Asset[], jobs: Job[]) {
  const unlinked = new Map(assets.map(asset => [asset.id, asset]));
  const turns: { order: Job | Asset; job?: Job; assets: Asset[] }[] = [];
  for (const job of jobs) {
    const results: Asset[] = [];
    for (const id of job.assetIds) {
      const asset = unlinked.get(id);
      if (asset) {
        results.push(asset);
        unlinked.delete(id);
      }
    }
    if (results.length) turns.push({ order: job, job, assets: results });
  }
  for (const asset of unlinked.values()) turns.push({ order: asset, assets: [asset] });
  return turns.sort((a, b) => compareTurns(a.order, b.order));
}

function safeStem(name: string) {
  const stem = name.trim().replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').slice(0, 80)
    .replace(/[\uD800-\uDBFF]$/u, '').replace(/[ .]+$/u, '') || 'image';
  return /^(con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])(?:\.|$)/i.test(stem) ? '_' + stem : stem;
}

export async function imageExportFilenames(
  images: Asset[], document: StudioDocument, extension: string, loadJobs: (sessionId: string) => Promise<Job[]>,
) {
  const stems = new Map<string, string>();
  const sessionIds = new Set(images.filter(isSessionResult).map(asset => asset.sessionId));
  for (const sessionId of sessionIds) {
    const session = document.sessions.find(s => s.id === sessionId);
    if (!session) continue;
    const name = session.title.trim();
    const unnamed = session.titleSource === 'default' || (!session.titleSource && ['新会话', '首次创作'].includes(name));
    const title = safeStem(unnamed || !name ? '未命名会话' : name);
    const turns = completedTurns(document.assets.filter(a => a.sessionId === sessionId), await loadJobs(sessionId));
    turns.forEach((turn, index) => {
      const round = String(index + 1).padStart(3, '0');
      turn.assets.forEach((asset, position) => {
        if (!isSessionResult(asset)) return;
        const suffix = turn.assets.length > 1 ? '-' + String(position + 1).padStart(2, '0') : '';
        stems.set(asset.id, title + '-' + round + suffix);
      });
    });
  }
  return images.map(asset => {
    const stem = stems.get(asset.id) ?? safeStem(asset.title.replace(/\.(png|jpe?g|webp|gif|svg)$/i, ''));
    return stem + '.' + extension;
  });
}
