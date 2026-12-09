import { tr } from './i18n';
import { useEffect, useMemo, useState } from 'react';
import { invoke, isTauri } from '@tauri-apps/api/core';
import { FileImage } from 'lucide-react';
import type { Asset } from './types';
import type { Studio } from './useStudio';

export function fileSize(bytes: number) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 ** 2) return `${+(bytes / 1024).toFixed(1)} KiB`;
  if (bytes >= 1024 ** 3) return `${+(bytes / 1024 ** 3).toFixed(2)} GiB`;
  return `${+(bytes / 1024 ** 2).toFixed(2)} MiB`;
}

const sizes = new Map<string, number>();

export function LibraryStorageSummary({assets, dataDir}: {assets: Asset[]; dataDir: string}) {
  const local = useMemo(() => assets.filter(a => !a.demo), [assets]);
  const desktop = isTauri();
  // A draft save or a rename also replaces the document, but does not change its files.
  const fileKey = useMemo(() => desktop ? JSON.stringify([...new Set(local.map(a => a.path))].sort()) : '', [desktop, local]);
  const [disk, setDisk] = useState<{key: string; sizes?: Record<string, number>}>();
  const key = dataDir + fileKey;
  const diskSizes = disk?.key === key ? disk.sizes : undefined;
  const count = diskSizes ? local.filter(asset => Object.hasOwn(diskSizes, asset.path)).length : local.length;
  useEffect(() => {
    if (!desktop || !dataDir) return;
    let active = true;
    let sequence = 0;
    async function read() {
      const request = ++sequence;
      try {
        const result = await invoke<Record<string, number>>('asset_file_sizes');
        if (!active || request !== sequence) return;
        for (const [path, bytes] of Object.entries(result)) sizes.set(path, bytes);
        setDisk({key, sizes:result});
      } catch { if (active && request === sequence) setDisk({key}); }
    }
    void read();
    window.addEventListener('focus', read);
    return () => { active = false; window.removeEventListener('focus', read); };
  }, [desktop, dataDir, key]);

  const total = useMemo(() => {
    if (desktop) return diskSizes ? Object.values(diskSizes).reduce((sum, bytes) => sum + bytes, 0) : undefined;
    const files = new Map<string, number>();
    for (const asset of local) {
      if (files.has(asset.path)) continue;
      if (asset.fileSizeBytes !== undefined) files.set(asset.path, asset.fileSizeBytes);
      else if (asset.path.startsWith('data:image/') && asset.path.includes(';base64,')) {
        const length = asset.path.length - asset.path.indexOf(',') - 1;
        files.set(asset.path, length * 3 / 4 - (asset.path.endsWith('==') ? 2 : asset.path.endsWith('=') ? 1 : 0));
      } else return undefined;
    }
    return [...files.values()].reduce((sum, bytes) => sum + bytes, 0);
  }, [desktop, diskSizes, local]);

  return <div className="sidebar-storage-summary" title={tr("张数包含成品图与参考图，大小按已在本机保存的原文件去重统计")}>
    <span>{tr("{0} 张本地图片", count)}</span><span aria-hidden="true">·</span>
    <span>{total !== undefined ? fileSize(total) : desktop && disk?.key !== key ? tr("统计中…") : tr("大小未知")}</span>
  </div>;
}

type Lookup = { id: string; path: string; resolve: (bytes?: number) => void };
let pending: Lookup[] = [];
function requestSize(asset: Asset): Promise<number | undefined> {
  return new Promise(resolve => {
    if (!pending.length) window.setTimeout(async () => {
      const batch = pending;
      pending = [];
      let result: Record<string, number> = {};
      try { result = await invoke('asset_file_sizes', { assetIds: [...new Set(batch.map(x => x.id))] }); } catch { /* A missing local file may arrive through sync. */ }
      for (const lookup of batch) {
        const bytes = result[lookup.path];
        if (bytes !== undefined) sizes.set(lookup.path, bytes);
        lookup.resolve(bytes);
      }
    }, 0);
    pending.push({id: asset.id, path: asset.path, resolve});
  });
}

export function AssetFileInfo({ asset, active = true }: { asset: Asset; active?: boolean }) {
  const [loaded, setLoaded] = useState<{path: string; bytes?: number}>();
  const bytes = asset.fileSizeBytes ?? sizes.get(asset.path) ?? (loaded?.path === asset.path ? loaded.bytes : undefined);
  useEffect(() => {
    if (!active || asset.demo || !isTauri() || bytes !== undefined) return;
    let live = true;
    void requestSize(asset).then(value => { if (live) setLoaded({path: asset.path, bytes: value}); });
    return () => { live = false; };
  }, [active, asset.demo, asset.id, asset.path, bytes]);
  const format = asset.mime === 'image/svg+xml' ? 'SVG' : asset.mime === 'image/webp' ? 'WebP' : asset.mime.replace('image/', '').toUpperCase();
  return <span className="asset-file-info">{format}{!asset.demo && <> · {bytes !== undefined ? fileSize(bytes) : loaded?.path === asset.path ? tr("大小未知") : '…'}</>}</span>;
}

export function ConversionButton({asset, studio, variant = 'toolbar'}: {asset: Asset; studio: Studio; variant?: 'toolbar' | 'inspector' | 'icon'}) {
  if (asset.demo || !['image/png','image/jpeg','image/webp'].includes(asset.mime)) return null;
  const className = { toolbar: 'button ghost small', inspector: 'button secondary', icon: 'icon-button' }[variant];
  return <button type="button" className={className} aria-label={tr("转换格式")} title={tr("转换格式")} onClick={() => studio.setConversion({assets:[asset], total:1})}>
    <FileImage/>{variant !== 'icon' && tr("转换格式…")}
  </button>;
}
