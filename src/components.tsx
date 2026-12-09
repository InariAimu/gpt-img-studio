import { tr, getLocale, assetModelLabel, sessionDisplayTitle } from './i18n';
import { useEffect, useId, useRef, useState, type ReactNode, type RefObject } from 'react';
import { Ban, Check, ChevronDown, Copy, Download, GitBranch, Heart, Image as ImageIcon, Layers, Maximize2, Pencil, WandSparkles, X } from 'lucide-react';
import { AssetFileInfo, ConversionButton } from './AssetFileInfo';
import GalleryImportButton from './GalleryImportButton';
import ImageSurface from './ImageSurface';
import { AutoSaveInput } from './AutoSaveInput';
import { assetStackKey } from './assetStacks';
import type { Asset, PromptLayer, Session } from './types';
import type { Studio } from './useStudio';

export function Modal({ title, children, onClose, className = '', initialFocus }: { title: string; children: ReactNode; onClose: () => void; className?: string; initialFocus?: RefObject<HTMLButtonElement | null> }) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  useEffect(() => { ref.current?.showModal(); initialFocus?.current?.focus(); }, [initialFocus]);
  return <dialog ref={ref} aria-labelledby={titleId} className={`modal ${className}`} onCancel={e => { e.preventDefault(); onClose(); }} onClick={e => { if (e.target === ref.current) onClose(); }}>
    <header className="modal-heading"><h2 id={titleId}>{title}</h2><button className="icon-button" aria-label={tr("关闭弹窗")} onClick={onClose}><X /></button></header>{children}
  </dialog>;
}
export function Empty({ icon, title, description, children }: { icon?: ReactNode; title: string; description: string; children?: ReactNode }) {
  return <div className="empty"><div className="empty-icon">{icon || <ImageIcon />}</div><h3>{title}</h3><p>{description}</p>{children}</div>;
}
export function EmptySessionCard({ session, selecting, selected, onSelect }: { session: Session; selecting: boolean; selected: boolean; onSelect: () => void }) {
  return <article className={`asset-card empty-session-card ${selected ? 'selected' : ''}`}>
    <button className="asset-main" onClick={onSelect} aria-pressed={selecting ? selected : undefined}
      aria-label={tr("{0} {1} · 尚未出图{2}", selecting ? tr("选择会话") : tr("打开会话"), sessionDisplayTitle(session), session.discarded ? tr("· 已废弃") : '')}>
      <span className="asset-frame">
        <span className="session-placeholder"><ImageIcon aria-hidden="true" />{tr("尚未出图")}</span>
        {session.discarded && <span className="discarded-overlay"><span className="discarded-badge"><Ban size={14}/>{tr("已废弃")}</span></span>}
        {selecting && <span className={`asset-selection-check ${selected ? 'checked' : ''}`} aria-hidden="true">{selected && <Check size={14}/>}</span>}
      </span>
      <span className="asset-title" title={sessionDisplayTitle(session)}>{sessionDisplayTitle(session)}</span>
    </button>
  </article>;
}
export function AssetCard({ asset, studio, title = asset.title, workspaceName, discarded = studio.document.sessions.some(session => session.id === asset.sessionId && session.discarded), showSubtitle = true, active, selecting = false, wall = false, versions = 1, showFormatBadge = false, pendingThumbnailKey, onSelect, onOpen }: { asset: Asset; studio: Studio; title?: string; workspaceName?: string; discarded?: boolean; showSubtitle?: boolean; active?: boolean; selecting?: boolean; wall?: boolean; versions?: number; showFormatBadge?: boolean; pendingThumbnailKey?: string; onSelect: () => void; onOpen?: () => void }) {
  const [hovered,setHovered] = useState(false);
  const format = showFormatBadge ? asset.mime === 'image/gif' ? 'GIF' : asset.mime === 'image/svg+xml' ? 'SVG' : '' : '';
  return <article className={`asset-card ${active ? 'selected' : ''} ${asset.favorite?'has-favorite':''} ${discarded?'is-discarded':''}`} data-thumbnail-id={pendingThumbnailKey ? asset.id : undefined} data-thumbnail-key={pendingThumbnailKey}>
    <button className="asset-main" onMouseEnter={()=>setHovered(true)} onFocus={()=>setHovered(true)} onClick={onSelect} onDoubleClick={selecting?undefined:onOpen} aria-label={`${selecting?tr("选择会话"):tr("查看")} ${title}${format ? ` · ${format}` : ''}${discarded?tr("· 已废弃"):''}`} aria-pressed={active}>
      <span className="asset-frame">{pendingThumbnailKey ? <span className="image-surface" aria-hidden="true" /> : <ImageSurface assetId={asset.id} src={studio.imageUrl(asset, true)} alt={title} width={asset.width} height={asset.height} />}
        {!asset.demo && <span className="file-info-overlay"><AssetFileInfo asset={asset} active={hovered}/></span>}
        {discarded&&<span className="discarded-overlay"><span className="discarded-badge"><Ban size={14}/>{tr("已废弃")}</span></span>}
        {format && <span className="format-badge" aria-hidden="true">{format}</span>}
        {selecting&&<span className={`asset-selection-check ${active?'checked':''}`} aria-hidden="true">{active&&<Check size={14}/>}</span>}{asset.demo && <span className="sample-badge">{tr("示例")}</span>}{versions > 1 && <span className="version-badge" title={tr("{0} 个版本", versions)}><Layers size={12} />{wall ? versions : tr("{0} 个版本", versions)}</span>}{wall&&selecting&&asset.favorite&&<span className="wall-favorite-marker" aria-label={tr("已收藏")}><Heart size={14} fill="currentColor"/></span>}
      </span><span className="asset-title" title={title}>{title}</span>{showSubtitle&&<span className="asset-subtitle">{(workspaceName ?? studio.document.workspaces.find(w => w.id === asset.workspaceId)?.name) || tr('本地导入')}<span>·</span>{asset.width} × {asset.height}</span>}
    </button>{!selecting&&<button className={`favorite-button ${asset.favorite ? 'is-favorite' : ''}`} aria-label={asset.favorite ? tr("取消收藏 {0}", title) : tr("收藏 {0}", title)} onClick={() => void studio.mutate({ type: 'favorite', id: asset.id }).catch(studio.report)}><Heart size={14} fill={asset.favorite ? 'currentColor' : 'none'} /></button>}
  </article>;
}
export function PromptDetails({ asset, studio, compact = false }: { asset: Asset; studio: Studio; compact?: boolean }) {
  const [layer, setLayer] = useState<PromptLayer>('originalPrompt');
  const [copied, setCopied] = useState(false);
  const labels: [PromptLayer, string][] = [['originalPrompt', tr("原始意图")], ['submittedPrompt', tr("实际提交")], ['revisedPrompt', tr("API 修订")]];
  async function copy() {
    if (!asset[layer]) return;
    try { await navigator.clipboard.writeText(asset[layer]!); setCopied(true); window.setTimeout(() => setCopied(false), 1600); } catch (error) { studio.report(error); }
  }
  return <div className={`prompt-details ${compact ? 'compact' : ''}`}>
    <div className="prompt-tabs" role="group" aria-label={tr("Prompt 来源")}>{labels.map(([key, label]) => <button key={key} aria-pressed={layer === key} onClick={() => setLayer(key)}>{label}</button>)}<button className="copy-prompt icon-button" aria-label={tr("复制当前 Prompt")} onClick={() => void copy()} disabled={!asset[layer]}>{copied ? <Check /> : <Copy />}</button></div>
    <div className={`prompt-body ${!asset[layer] ? 'muted' : ''}`}>{asset[layer] || (layer === 'revisedPrompt' ? tr("服务未返回修订文本") : tr("此图片没有关联的 Prompt"))}</div>
    <div className="prompt-provenance">{layer === 'originalPrompt' ? tr("最初的创作意图") : layer === 'submittedPrompt' ? tr("实际提交给生成服务的文本") : tr("仅展示服务返回的修订文本")}{asset.demo && tr("· 设计示例")}</div>
  </div>;
}
export function AssetInspector({ asset, studio, onClose, onOpen, onBranch, onCopyInputs, onPreset, onSession, onSelect }: { asset: Asset; studio: Studio; onClose: () => void; onOpen: () => void; onBranch: () => void; onCopyInputs: () => void; onPreset: () => void; onSession: () => void; onSelect: (id: string) => void }) {
  const versions = studio.document.assets.filter(a => assetStackKey(a) === assetStackKey(asset)).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  const workspace = studio.document.workspaces.find(w => w.id === asset.workspaceId);
  const session = studio.document.sessions.find(s => s.id === asset.sessionId);
  return <aside className="inspector" aria-label={tr("图片详情")}><div className="inspector-heading"><span>{tr("作品详情")}</span><button className="icon-button" aria-label={tr("关闭详情")} onClick={onClose}><X /></button></div>
    <button className="inspector-preview" onClick={onOpen} aria-label={tr("放大查看原图")}><ImageSurface assetId={asset.id} src={studio.imageUrl(asset)} alt={asset.title} width={asset.width} height={asset.height} /><span className="preview-expand"><Maximize2 size={14} /></span></button>
    {asset.demo?<div className="inspector-name">{asset.title}<span className="subtle-badge">{tr("示例")}</span></div>:<label className="inspector-name editable-asset-name" title={tr("修改显示名称，按 Enter 或移开焦点保存")}><AutoSaveInput key={asset.id} aria-label={tr("图片名称")} className="asset-name-input" value={asset.title} maxLength={200} onCommit={async title=>{try{await studio.mutate({type:'rename_asset',id:asset.id,title});}catch(error){studio.report(error);throw error;}}}/><Pencil aria-hidden="true"/></label>}
    <button className="breadcrumb-link" disabled={!session} onClick={onSession}>{workspace?.name || tr("本地图库")}{session && <> / {sessionDisplayTitle(session)}</>}</button>
    <dl className="properties"><dt>{tr("模型")}</dt><dd>{assetModelLabel(asset)}</dd><dt>{tr("原图文件")}</dt><dd>{asset.width} × {asset.height} · <AssetFileInfo asset={asset}/></dd><dt>{tr("质量")}</dt><dd>{qualityLabel(asset.quality)}</dd><dt>{tr("保存状态")}</dt><dd><span className="status-dot" />{asset.demo ? tr("内置示例插画") : tr("原图已保存到本地")}</dd></dl>
    <PromptDetails key={asset.id} asset={asset} studio={studio} />
    <GalleryImportButton asset={asset} studio={studio}/><div className="inspector-actions"><button className="button secondary" onClick={onBranch} title={tr("将此图作为参考图，带入本轮提示词并新建会话")}><GitBranch />{tr("以此图新建")}</button><button className="button secondary" onClick={onCopyInputs} disabled={!asset.submittedPrompt.trim()&&!asset.originalPrompt.trim()} title={tr("复制本轮提示词、原参考图和生成参数到新会话，不会立即生成")}><Copy/>{tr("复制输入新建")}</button></div>
    <div className="inspector-actions"><button className="button secondary" onClick={() => void studio.exportImage(asset).catch(studio.report)} disabled={asset.demo}><Download />{tr("导出")}</button><ConversionButton asset={asset} studio={studio} variant="inspector"/></div>
    <button className="button primary full" onClick={onPreset}><WandSparkles />{tr("保存为效果预设")}</button>
    {!asset.demo && <button className="button ghost full" onClick={() => void studio.mutate({ type: 'toggle_reference', id: asset.id }).catch(studio.report)}><ImageIcon />{asset.isReference ? tr("从全局参考图移除") : tr("加入全局参考图")}</button>}
    <div className="inspector-section"><span>{tr("版本记录")}</span><span className="muted">{versions.length}</span></div><div className="version-thumbnails">{versions.map((version, index) => <button key={version.id} onClick={() => onSelect(version.id)} aria-label={tr("查看版本 {0}", index + 1)} aria-pressed={version.id === asset.id}><img data-image-id={version.id} src={studio.imageUrl(version, true)} alt="" /><span>v{index + 1}</span></button>)}</div>
  </aside>;
}
export function ResultInformation({ asset, studio, onBranch, onCopyInputs, onPreset, onOpen, expanded = false }: { asset: Asset; studio: Studio; onBranch: () => void; onCopyInputs: () => void; onPreset: () => void; onOpen: () => void; expanded?: boolean }) {
  return <div className="result-information"><div className="result-meta"><span>{assetModelLabel(asset)}</span><span>{asset.width} × {asset.height}</span><AssetFileInfo asset={asset}/><span>{qualityLabel(asset.quality)}</span><span className="saved-state"><span className="status-dot" />{asset.demo ? tr("示例插画") : tr("本地已保存")}</span></div>
    <div className="result-toolbar"><GalleryImportButton asset={asset} studio={studio}/><button className="button ghost small" onClick={onBranch} title={tr("将此图作为参考图，带入本轮提示词并新建会话")}><GitBranch />{tr("以此图新建")}</button><button className="button ghost small" onClick={onCopyInputs} disabled={!asset.submittedPrompt.trim()&&!asset.originalPrompt.trim()} title={tr("复制本轮提示词、原参考图和生成参数到新会话，不会立即生成")}><Copy/>{tr("复制输入新建")}</button><button className="button ghost small" onClick={onPreset}><WandSparkles />{tr("保存效果")}</button><button className="button ghost small" onClick={onOpen}><Maximize2 />{tr("原图")}</button><button className="button ghost small" onClick={() => void studio.exportImage(asset).catch(studio.report)} disabled={asset.demo}><Download />{tr("导出")}</button><ConversionButton asset={asset} studio={studio}/></div>
    <details className="result-record" open={expanded}><summary><ChevronDown size={14} />{tr("Prompt 与生成记录")}{asset.demo && <span className="subtle-badge">{tr("示例")}</span>}</summary><PromptDetails asset={asset} studio={studio} compact /><dl className="properties inline-properties"><dt>{tr("参考图")}</dt><dd>{tr("{0} 张", asset.referenceIds.length)}</dd><dt>{tr("生成方式")}</dt><dd>{asset.apiMode === 'images' ? tr("Image · 单次请求") : asset.previousResponseId ? tr("Responses · 接续上一轮") : asset.responseId || asset.apiMode === 'responses' ? tr("Responses · 首轮生成") : asset.demo ? tr("示例记录") : tr("独立生成")}</dd>{asset.apiMode !== 'images' && asset.responseId && <><dt>Response ID</dt><dd>{asset.responseId}</dd></>}{asset.previousResponseId && <><dt>{tr("接续自")}</dt><dd>{asset.previousResponseId}</dd></>}</dl></details>
  </div>;
}
export function qualityLabel(quality: string) { return ({ auto: tr("自动质量"), low: tr("低质量"), medium: tr("标准质量"), high: tr("高质量"), xhigh: tr("超高质量"), max: tr("最高质量"), original: tr("原始文件") } as Record<string, string>)[quality] || quality; }
export function timeLabel(value: string) { return new Intl.DateTimeFormat(getLocale(), { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(value)); }
