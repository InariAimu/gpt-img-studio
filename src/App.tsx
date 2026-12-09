import { tr, sessionDisplayTitle, subscribeLanguage, languageSnapshot } from './i18n';
import { OptionSelect } from './OptionSelect';
import SessionDiscardButton from './SessionDiscardButton';
import ErrorDetails from './ErrorDetails';
import { lazy, Suspense, useSyncExternalStore, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { ArrowDownToLine, ArrowUpRight, Check, CircleAlert, CircleCheck, Clock3, Columns3, FolderInput, Heart, History, ImagePlus, Images, Layers, ListChecks, LoaderCircle, Maximize2, Minimize2, Minus, Moon, Pencil, Plus, Search, Settings2, SlidersHorizontal, Sun, Trash2, WandSparkles, X } from 'lucide-react';
import { AssetCard, AssetInspector, Empty, EmptySessionCard, Modal, timeLabel } from './components';
import { Lightbox } from './Lightbox';
import { LibraryStorageSummary } from './AssetFileInfo';
import { messageReferences } from './messageReferences';
import { assetStackKey, countAssetStacks, isSessionResult, stackAssets } from './assetStacks';
import { desktop, useStudio, type Studio } from './useStudio';
import { missingThumbnailKey, useGalleryThumbnails } from './useGalleryThumbnails';
import ConversionDialog from './ConversionDialog';
import ImageContextMenu from './ImageContextMenu';
import Workspace from './Workspace';
import WorkspaceTree from './WorkspaceTree';
import WorkspaceActions from './WorkspaceActions';
import Settings, { type SettingsTab } from './Settings';
import SyncStatus from './SyncStatus';
import { McpStatus } from './McpSettings';
import SessionMoveDialog from './SessionMoveDialog';
import SessionDeleteDialog from './SessionDeleteDialog';
import WorkspaceDeleteDialog from './WorkspaceDeleteDialog';
import BatchSessionDialog from './BatchSessionDialog';
import GalleryImportDialog from './GalleryImportDialog';
import Tasks, { type TaskTab } from './Tasks';
import PhotoWall, { type PreviewSize } from './PhotoWall';
import type { Asset, Page, Session, StudioDocument } from './types';
const SketchWorkspace = lazy(() => import('./sketch/SketchGallery'));

type CreationDialogState = { kind: 'create' | 'workspace'; workspaceId?: string } | { kind: 'preset'; assetId: string } | {kind:'rename-workspace';workspaceId:string};
type DialogState = CreationDialogState | {kind:'move';sessionId:string} | {kind:'delete';sessionId:string} | {kind:'delete-workspace';workspaceId:string} | {kind:'batch';operation:'move'|'delete';workspaceId:string;sessionIds:string[]} | null;
function isGeneratedAsset(asset:Asset){return !asset.demo&&isSessionResult(asset);}
function readNavigation() { try { return JSON.parse(localStorage.getItem('image-studio.navigation') || '{}') as { page?: Page; sessionId?: string; workspaceId?: string }; } catch { return {}; } }
function readGalleryView():{mode:'cards'|'wall';size:PreviewSize;showDiscarded:boolean} {
  try {const saved=JSON.parse(localStorage.getItem('image-studio.gallery-view')||'{}');return {mode:saved.mode==='wall'?'wall':'cards',size:saved.size==='large'||saved.size==='xlarge'?saved.size:'normal',showDiscarded:saved.showDiscarded!==false};}catch{return {mode:'cards',size:'normal',showDiscarded:true};}
}

export default function App() {
  const language = useSyncExternalStore(subscribeLanguage, languageSnapshot);
  const studio = useStudio();
  const initial = useState(readNavigation)[0];
  const [page, setPage] = useState<Page>(initial.page && ['gallery', 'workspace-gallery', 'workspace', 'references', 'sketch', 'presets', 'jobs', 'settings'].includes(initial.page) ? initial.page : 'gallery');
  const sketchOpened = useRef(false);
  const [sketchEntry,setSketchEntry]=useState(0);
  if (page === 'sketch') sketchOpened.current = true;
  const [sessionId, setSessionId] = useState(initial.sessionId || '');
  const [workspaceId, setWorkspaceId] = useState(initial.workspaceId || 'demo-plush');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [lightboxId, setLightboxId] = useState<string | null>(null);
  const [lightboxScope,setLightboxScope]=useState<string[]|null>(null);
  const [dialog, setDialog] = useState<DialogState>(null);
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState('all');
  const [galleryWorkspace, setGalleryWorkspace] = useState('all');
  const [stack, setStack] = useState(true);
  const [galleryView,setGalleryView]=useState(readGalleryView);
  const galleryPanelRef=useRef<HTMLElement>(null);
  const galleryReturn=useRef<{scope:string;scrollTop:number}|null>(null);
  const pendingGalleryScroll=useRef(0);
  useEffect(()=>{try{localStorage.setItem('image-studio.gallery-view',JSON.stringify(galleryView));}catch{/* View preferences are optional. */}},[galleryView]);
  const [selecting,setSelecting]=useState(false);
  const [selectedSessions,setSelectedSessions]=useState<string[]>([]);
  const [showSamples, setShowSamples] = useState(true);
  const [referenceTab, setReferenceTab] = useState('global');
  const [taskTab,setTaskTab]=useState<TaskTab>('all');
  const [settingsTab,setSettingsTab]=useState<SettingsTab>('general');
  const doc = studio.document;
  const currentWorkspace = doc.workspaces.find(w => w.id === workspaceId) || doc.workspaces[0] || {id:'',name:'',createdAt:''};
  const workspaceGallery=page==='workspace-gallery'&&!!currentWorkspace.id;
  const isImageGallery=page==='gallery'||workspaceGallery;
  const isGallery=isImageGallery||page==='references';
  const trackThumbnails = desktop && studio.ready && isGallery;
  const failedThumbnails = useGalleryThumbnails(galleryPanelRef, trackThumbnails, studio.prepareAssetThumbnails);
  const sessionsById = useMemo(() => new Map(doc.sessions.map(session => [session.id, session])), [doc.sessions]);
  const currentSession = sessionsById.get(sessionId);
  const workspacesById = useMemo(() => new Map(doc.workspaces.map(workspace => [workspace.id, workspace])), [doc.workspaces]);
  useEffect(()=>{if(page==='workspace-gallery'&&!currentWorkspace.id)setPage('gallery');},[page,currentWorkspace.id]);
  useEffect(() => {
    if (studio.ready && page === 'workspace' && !currentSession) setPage(currentWorkspace.id ? 'workspace-gallery' : 'gallery');
  }, [studio.ready, page, currentSession, currentWorkspace.id]);
  const galleryScopeId=workspaceGallery?currentWorkspace.id:null;
  useEffect(()=>{setSelecting(false);setSelectedSessions([]);},[page,galleryScopeId]);
  useEffect(()=>{setSelectedSessions([]);},[query,filter,galleryView.showDiscarded]);
  const selected = doc.assets.find(a => a.id === selectedId);
  const lightbox = doc.assets.find(a => a.id === lightboxId);
  const running = studio.runningJobCount + studio.galleryActivity.count;
  const historyReferenceIds = new Set([...doc.sessions.flatMap(s => s.referenceIds), ...doc.assets.flatMap(a => a.referenceIds)]);

  useEffect(() => {
    document.documentElement.dataset.theme = doc.settings.theme;
    document.documentElement.style.setProperty('--accent-base', doc.settings.accent);
  }, [doc.settings.theme, doc.settings.accent]);
  useEffect(() => { localStorage.setItem('image-studio.navigation', JSON.stringify({ page, sessionId, workspaceId })); }, [page, sessionId, workspaceId]);
  useEffect(() => {
    const shortcut = (event: KeyboardEvent) => {
      if (document.querySelector('dialog[open]')) return;
      if (event.ctrlKey && event.key.toLowerCase() === 'n') { event.preventDefault(); setDialog({ kind: 'create', workspaceId }); }
      if (event.ctrlKey && event.key.toLowerCase() === 'f' && (page === 'gallery'||page==='workspace-gallery')) { event.preventDefault(); document.getElementById('gallery-search')?.focus(); }
    };
    window.addEventListener('keydown', shortcut); return () => window.removeEventListener('keydown', shortcut);
  }, [page, workspaceId]);

  function openImage(id:string,scopeIds?:string[]){setLightboxScope(scopeIds??null);setLightboxId(id);}
  function openSession(id: string) {
    const session = doc.sessions.find(s => s.id === id);
    if (!session) return;
    galleryReturn.current=isImageGallery&&galleryPanelRef.current
      ? {scope:workspaceGallery?`workspace:${currentWorkspace.id}`:'gallery',scrollTop:galleryPanelRef.current.scrollTop}
      : null;
    setSessionId(id); setWorkspaceId(session.workspaceId); setPage('workspace');
  }
  function prepareGalleryReturn(scope:string){
    const saved=page==='workspace'&&galleryReturn.current?.scope===scope?galleryReturn.current:null;
    pendingGalleryScroll.current=saved?.scrollTop??0;
    galleryReturn.current=null;
    return !!saved;
  }
  function openNavigationPage(next:Page){
    if(next==='sketch')setSketchEntry(value=>value+1);
    const returning=next==='gallery'&&prepareGalleryReturn('gallery');
    setPage(next);
    if(!returning){setQuery('');setFilter('all');setGalleryWorkspace('all');}
  }
  function openWorkspace(id:string){
    if(!doc.workspaces.some(w=>w.id===id))return;
    if(workspaceGallery&&currentWorkspace.id===id)return;
    const returning=prepareGalleryReturn(`workspace:${id}`);
    setWorkspaceId(id);setPage('workspace-gallery');setSelectedId(null);
    if(!returning){setQuery('');setFilter('all');setGalleryWorkspace('all');setStack(true);}
  }
  function workspaceDeleted(document:StudioDocument) {
    if (!document.sessions.some(session => session.id === sessionId)) setSessionId('');
    setWorkspaceId(document.workspaces[0]?.id||'');setSelectedId(null);setLightboxId(null);
    setGalleryWorkspace('all');setQuery('');setFilter('all');setPage(document.workspaces.length?'workspace-gallery':'gallery');setDialog(null);
  }
  async function createSession(options: { workspaceId: string; title?: string; parentAssetId?: string; copyInputAssetId?: string; presetId?: string }) {
    try {
      const next = await studio.mutate({ type: 'create_session', ...options });
      const session = next.sessions.at(-1)!;
      setSessionId(session.id); setWorkspaceId(session.workspaceId); setPage('workspace'); setDialog(null);
      if (options.copyInputAssetId) {
        const source = doc.assets.find(asset=>asset.id===options.copyInputAssetId);
        studio.notify(source?.previousResponseId ? tr("已复制本轮输入；原会话的历史上下文不会带入，请检查提示词是否完整") : tr("已复制本轮输入到新会话，可修改后生成"));
      }
    } catch (error) { studio.report(error); }
  }
  function branch(asset: Asset) { const title=doc.sessions.find(session=>session.id===asset.sessionId)?.title||asset.title; void createSession({ workspaceId: asset.workspaceId || currentWorkspace.id, parentAssetId: asset.id, title: tr("{0} · 以图创作", title.slice(0, 20)) }); }
  function copyInputs(asset: Asset) { const title=doc.sessions.find(session=>session.id===asset.sessionId)?.title||asset.title; void createSession({ workspaceId: asset.workspaceId || currentWorkspace.id, copyInputAssetId: asset.id, title: tr("{0} · 输入副本", title.slice(0, 20)) }); }
  async function importGallery(asReference: boolean) {
    try { const ids = await studio.importImages(asReference); if (ids.length) setSelectedId(ids[0]); } catch (error) { studio.report(error); }
  }
  const assets = useMemo(() => {
    const normalized = query.trim().toLowerCase();
    const result = doc.assets.filter(asset => {
      if(asset.sketchSnapshot&&!asset.isReference&&!asset.sketchPromotedAt)return false;
      if(workspaceGallery&&(asset.workspaceId!==galleryScopeId||!isGeneratedAsset(asset)))return false;
      if (page === 'references') {
        if (asset.demo) return false;
        if (referenceTab === 'global' && !asset.isReference) return false;
        if (referenceTab === 'history' && !historyReferenceIds.has(asset.id)) return false;
      }
      if (!showSamples && asset.demo) return false;
      if (filter === 'favorites' && !asset.favorite) return false;
      if (filter === 'generated' && !isGeneratedAsset(asset)) return false;
      if (filter === 'imported' && asset.model !== '本地导入') return false;
      if (!workspaceGallery && galleryWorkspace !== 'all' && asset.workspaceId !== galleryWorkspace) return false;
      const workspace = workspacesById.get(asset.workspaceId);
      const session = sessionsById.get(asset.sessionId);
      if(isImageGallery&&!galleryView.showDiscarded&&session?.discarded)return false;
      return !normalized || `${asset.title} ${session ? sessionDisplayTitle(session) : ''} ${session?.title || ''} ${asset.originalPrompt} ${asset.submittedPrompt} ${workspace?.name || ''}`.toLowerCase().includes(normalized);
    });
    return stack && isImageGallery ? stackAssets(result) : result.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
  }, [language, doc.assets, workspacesById, sessionsById, query, page, showSamples, filter, galleryWorkspace, stack, referenceTab, workspaceGallery, galleryScopeId, isImageGallery, galleryView.showDiscarded]);
  const galleryItems = useMemo<(Asset | Session)[]>(() => {
    if (!galleryScopeId || filter !== 'all') return assets;
    const sessionsWithResults = new Set(doc.assets.filter(isSessionResult).map(asset => asset.sessionId));
    const search = query.trim().toLowerCase();
    const emptySessions = doc.sessions.filter(session =>
      session.workspaceId === galleryScopeId && !sessionsWithResults.has(session.id) &&
      (galleryView.showDiscarded || !session.discarded) &&
      (!search || `${sessionDisplayTitle(session)} ${session.title} ${session.draft} ${session.originalPrompt}`.toLowerCase().includes(search))
    );
    if (!emptySessions.length) return assets;
    return [...assets, ...emptySessions].sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
  }, [language, assets, doc.assets, doc.sessions, galleryScopeId, filter, query, galleryView.showDiscarded]);
  const stackCounts = useMemo(() => {
    if (!stack || !isImageGallery) return undefined;
    const scope = galleryScopeId ? doc.assets.filter(asset => asset.workspaceId === galleryScopeId && isGeneratedAsset(asset)) : doc.assets;
    return countAssetStacks(scope);
  }, [doc.assets, galleryScopeId, isImageGallery, stack]);
  useLayoutEffect(()=>{
    if(page==='workspace')return;
    // Only the immediate session round trip restores a position, not workspace switching.
    galleryReturn.current=null;
    const top=pendingGalleryScroll.current;pendingGalleryScroll.current=0;
    const panel=galleryPanelRef.current;
    if(!isImageGallery||!panel)return;
    const content=panel.querySelector<HTMLElement>('.asset-grid, .photo-wall');
    const restore=()=>{
      // PhotoWall first measures its width, then mounts its rows.
      if(top>0&&galleryItems.length&&content&&!content.childElementCount)return false;
      panel.scrollTop=top;
      return true;
    };
    if(restore()||!content)return;
    const observer=new ResizeObserver(()=>{if(restore())observer.disconnect();});
    observer.observe(content);
    return()=>observer.disconnect();
  },[page,galleryScopeId,studio.ready]);
  const showInspector = selected && page === 'references' && assets.some(a => a.id === selected.id);
  const workspaceSessionIds=new Set(doc.sessions.filter(s=>s.workspaceId===galleryScopeId).map(s=>s.id));
  const visibleSessionIds=[...new Set(galleryItems.map(item=>'path' in item ? item.sessionId : item.id).filter(id=>workspaceSessionIds.has(id)))];
  const selectedSessionIds=selectedSessions.filter(id=>workspaceSessionIds.has(id)&&visibleSessionIds.includes(id));
  const selectedImageCount=doc.assets.filter(a=>selectedSessionIds.includes(a.sessionId)&&isGeneratedAsset(a)).length;
  function toggleSession(id:string){if(workspaceSessionIds.has(id))setSelectedSessions(ids=>ids.includes(id)?ids.filter(value=>value!==id):[...ids,id]);}
  const discardedFilter=<label className="sample-toggle discarded-filter"><input type="checkbox" checked={galleryView.showDiscarded} onChange={e=>setGalleryView(current=>({...current,showDiscarded:e.target.checked}))}/>{tr("显示废弃")}</label>;
  function renderItem(item: Asset | Session) {
    if (!('path' in item)) {
      return <EmptySessionCard key={item.id} session={item} selecting={selecting} selected={selecting && selectedSessionIds.includes(item.id)}
        onSelect={() => selecting ? toggleSession(item.id) : openSession(item.id)} />;
    }
    const asset = item;
    const session = sessionsById.get(asset.sessionId);
    const thumbnailKey = trackThumbnails ? missingThumbnailKey(asset) : undefined;
    return <AssetCard key={asset.id} asset={asset} studio={studio}
      title={isImageGallery && session ? sessionDisplayTitle(session) : undefined} discarded={session?.discarded === true}
      workspaceName={workspacesById.get(asset.workspaceId)?.name || tr('本地导入')}
      showFormatBadge={workspaceGallery} showSubtitle={!isImageGallery} wall={isImageGallery && galleryView.mode === 'wall'}
      selecting={workspaceGallery && selecting} active={workspaceGallery && selecting ? selectedSessionIds.includes(asset.sessionId) : page === 'references' ? asset.id === selectedId : undefined}
      versions={stackCounts?.get(assetStackKey(asset)) ?? 1}
      pendingThumbnailKey={thumbnailKey && !failedThumbnails.has(thumbnailKey) ? thumbnailKey : undefined}
      onSelect={() => {
        if (workspaceGallery && selecting) toggleSession(asset.sessionId);
        else if (!isImageGallery) setSelectedId(asset.id);
        else if (session) openSession(session.id);
        else openImage(asset.id);
      }} onOpen={page === 'references' ? () => openImage(asset.id) : undefined} />;
  }

  return <div className="app-shell">
    <Titlebar studio={studio} onSyncSettings={()=>{setSettingsTab('sync');setPage('settings');}} onMcpSettings={()=>{setSettingsTab('mcp');setPage('settings');}} />
    <aside className="sidebar"><div className="sidebar-top"><nav aria-label={tr("主要导航")}>
      <button className={`nav-item ${page === 'workspace' ? 'active' : ''}`} disabled={!studio.ready || !currentSession}
        aria-current={page === 'workspace' ? 'page' : undefined} title={currentSession ? sessionDisplayTitle(currentSession) : tr("还没有可继续的会话")}
        onClick={() => { if (currentSession && page !== 'workspace') openSession(currentSession.id); }}><History/><span>{tr("继续上次会话")}</span></button>
      {([
      ['gallery', Images, tr("图库")], ['references', ImagePlus, tr("参考图")], ['sketch', Pencil, tr("草图")], ['presets', WandSparkles, tr("效果预设")], ['jobs', ListChecks, tr("任务")],
    ] as const).map(([key, Icon, label]) => <button key={key} className={`nav-item ${page === key ? 'active' : ''}`} aria-current={page === key ? 'page' : undefined} onClick={() => openNavigationPage(key)}><Icon /><span>{label}</span>{key === 'jobs' && running > 0 && <span className="nav-count">{running}</span>}</button>)}</nav>
      <div className="workspace-caption"><span>{tr("工作区")}</span><button className="icon-button" aria-label={tr("新建工作区")} onClick={() => setDialog({ kind: 'workspace' })}><Plus /></button></div>
      <WorkspaceTree studio={studio} currentId={workspaceGallery || page === 'workspace' ? workspaceId : undefined} onOpen={openWorkspace} onRename={id => setDialog({kind:'rename-workspace',workspaceId:id})} onCreate={id => setDialog({kind:'create',workspaceId:id})} />
    </div><div className="sidebar-bottom"><button className={`nav-item ${page === 'settings' ? 'active' : ''}`} onClick={() => setPage('settings')}><Settings2 /><span>{tr("设置")}</span><span className="version-label">v0.1</span></button>
      <div className="sidebar-status" aria-label={tr("图库与保存状态")}>
        <div className="local-state"><span className={`status-dot ${studio.loadError ? 'error' : ''}`} /><span>{studio.loadError ? tr("图库载入失败") : desktop ? tr("本地图库{0}", studio.ready ? tr("已就绪") : tr("读取中")) : tr("浏览器预览")}</span></div>
        <LibraryStorageSummary assets={doc.assets} dataDir={studio.dataDir}/>
        <div className="sidebar-save-state">{running ? <button onClick={() => setPage('jobs')}><LoaderCircle className="spin" /><span>{tr("{0} 个任务", running)}</span></button> : <><Check /><span>{desktop ? tr("创作记录自动保存") : tr("Windows 桌面版可使用全部功能")}</span></>}</div>
      </div>
    </div></aside>
    <main className="main-panel">
      {!studio.ready && <div className="loading-screen">{studio.loadError ? <><CircleAlert /><h2>{tr("无法读取本地图库")}</h2><p>{studio.loadError}</p><button className="button secondary" onClick={() => void studio.refresh().catch(studio.report)}>{tr("重试")}</button></> : <><LoaderCircle className="spin" /><p>{tr("正在打开你的创作空间…")}</p></>}</div>}
      {studio.ready && <>
        {isGallery && <><header className={`page-header ${workspaceGallery?'workspace-gallery-header':''}`}>
          <div><h1>{workspaceGallery?<span className="workspace-gallery-title" title={currentWorkspace.name}>{currentWorkspace.name}</span>:page==='gallery'?tr("所有图片"):tr("参考图库")}<span className="heading-count">{galleryItems.length}</span></h1></div>
          <div className="header-actions">
            {workspaceGallery && !selecting && <WorkspaceActions key={currentWorkspace.id}
              onRename={()=>setDialog({kind:'rename-workspace',workspaceId:currentWorkspace.id})}
              onDelete={()=>setDialog({kind:'delete-workspace',workspaceId:currentWorkspace.id})} />}
            {!workspaceGallery && <button className="button secondary" onClick={()=>void importGallery(page==='references')}><ArrowDownToLine/>{page==='references'?tr("导入参考图"):tr("导入图片")}</button>}
            {isImageGallery && <button className="button primary" onClick={()=>setDialog({kind:'create',workspaceId:currentWorkspace.id})}><Plus/>{tr("新建创作")}</button>}
          </div>
        </header>
          <div className={`gallery-layout ${showInspector ? 'has-inspector' : ''}`}><section ref={galleryPanelRef} data-image-stacks={isImageGallery && stack || undefined} className="gallery-panel" aria-label={page === 'references' ? tr("参考图列表") : workspaceGallery ? tr("工作区图片与会话") : tr("图片列表")}>
            <div className="gallery-toolbar"><label className="search-input"><Search /><input id="gallery-search" aria-label={workspaceGallery ? tr("搜索图片或会话") : tr("搜索图片")} title={workspaceGallery ? tr("搜索图片、会话、Prompt…") : undefined} placeholder={workspaceGallery?tr("搜索作品…"):tr("搜索图片、Prompt、工作区…")} value={query} onChange={e => setQuery(e.target.value)} /><kbd>Ctrl F</kbd></label>{isImageGallery&&<><OptionSelect className="gallery-view-select" aria-label={tr("展示模式")} title={tr("展示模式")} value={galleryView.mode} onValueChange={mode=>setGalleryView(current=>({...current,mode:mode==='wall'?'wall':'cards'}))}><option value="cards">{tr("卡片模式")}</option><option value="wall">{tr("照片墙密铺")}</option></OptionSelect><OptionSelect className="gallery-size-select" aria-label={tr("预览图大小")} title={tr("预览图大小")} value={galleryView.size} onValueChange={size=>setGalleryView(current=>({...current,size:size as PreviewSize}))}><option value="normal">{tr("小")}</option><option value="large">{tr("中")}</option><option value="xlarge">{tr("大")}</option></OptionSelect></>}{isImageGallery && <div className="segment" role="group" aria-label={tr("版本显示方式")}><button aria-pressed={!stack} aria-label={tr("平铺显示")} disabled={selecting&&workspaceGallery} onClick={() => setStack(false)}><Columns3 /></button><button aria-pressed={stack} aria-label={tr("堆叠版本")} disabled={selecting&&workspaceGallery} onClick={() => setStack(true)}><Layers /></button></div>}{workspaceGallery&&<div className="workspace-gallery-controls"><div className="filter-tabs" role="group" aria-label={tr("筛选工作区图片")}>{[['all',tr("全部")],['favorites',tr("收藏")]].map(([value,label])=><button className={filter===value?'selected':''} aria-pressed={filter===value} key={value} onClick={()=>setFilter(value)}>{value==='favorites'&&<Heart size={12}/>}{label}</button>)}{discardedFilter}</div><button className="button secondary" aria-pressed={selecting} disabled={!selecting&&!visibleSessionIds.length} onClick={()=>{setSelecting(value=>!value);setSelectedSessions([]);setStack(true);}}>{selecting?<X/>:<ListChecks/>}{selecting?tr("退出多选"):tr("多选")}</button></div>}</div>
            {!workspaceGallery&&<div className="gallery-filters"><div className="filter-tabs">{page === 'references' ? <><button className={referenceTab === 'global' ? 'selected' : ''} onClick={() => setReferenceTab('global')}>{tr("全局参考图")}</button><button className={referenceTab === 'history' ? 'selected' : ''} onClick={() => setReferenceTab('history')}>{tr("会话历史引用")}</button></> : <>{[['all', tr("全部")], ['favorites', tr("收藏")], ['generated', tr("已生成")], ['imported', tr('本地导入')]].map(([value, label]) => <button className={filter === value ? 'selected' : ''} key={value} onClick={() => setFilter(value)}>{value === 'favorites' && <Heart size={12} />}{label}</button>)}{discardedFilter}</>}</div><div className="gallery-filter-actions"><OptionSelect className="workspace-filter" aria-label={tr("筛选工作区")} value={galleryWorkspace} onValueChange={value=> setGalleryWorkspace(value)}><option value="all">{tr("全部工作区")}</option>{doc.workspaces.map(w => <option key={w.id} value={w.id}>{w.name}</option>)}</OptionSelect>{isImageGallery&&<label className="sample-toggle"><input type="checkbox" checked={showSamples} onChange={e => setShowSamples(e.target.checked)} />{tr("显示示例")}</label>}</div></div>}
            {workspaceGallery&&selecting&&<div className="gallery-batch-bar" role="region" aria-label={tr("批量会话操作")}><div className="gallery-batch-summary"><strong aria-live="polite">{tr("已选 {0} 个会话 · {1} 张生成图片", selectedSessionIds.length, selectedImageCount)}</strong><span>{tr("按会话选择，包含全部版本；更改筛选会清空选择。")}</span></div><div className="gallery-batch-actions"><button className="button secondary small" disabled={!visibleSessionIds.length} onClick={()=>setSelectedSessions(selectedSessionIds.length===visibleSessionIds.length?[]:visibleSessionIds)}>{selectedSessionIds.length===visibleSessionIds.length&&visibleSessionIds.length?tr("取消全选"):tr("全选当前结果")}</button><button className="button secondary small" disabled={!selectedSessionIds.length} onClick={()=>setDialog({kind:'batch',operation:'move',workspaceId:currentWorkspace.id,sessionIds:selectedSessionIds})}><FolderInput/>{tr("移动到…")}</button><button className="button secondary small" disabled={!selectedImageCount} onClick={()=>studio.requestGalleryImport(doc.assets.filter(a=>selectedSessionIds.includes(a.sessionId)&&isGeneratedAsset(a)).map(a=>a.id),assets.filter(a=>selectedSessionIds.includes(a.sessionId)).map(a=>a.id))}><ArrowUpRight/>{tr("导入图库…")}</button><SessionDiscardButton sessions={doc.sessions.filter(session=>selectedSessionIds.includes(session.id))} studio={studio}/><button className="button danger-text" disabled={!selectedSessionIds.length} onClick={()=>setDialog({kind:'batch',operation:'delete',workspaceId:currentWorkspace.id,sessionIds:selectedSessionIds})}><Trash2/>{tr("删除所选会话（{0}）", selectedSessionIds.length)}</button></div></div>}
            {isImageGallery&&galleryView.mode==='wall'?<PhotoWall items={galleryItems} size={galleryView.size} renderItem={renderItem}/>:<div className="asset-grid" data-preview-size={isImageGallery?galleryView.size:'normal'}>{galleryItems.map(renderItem)}</div>}
            {!galleryItems.length && <Empty title={query || filter !== 'all' ? (workspaceGallery ? tr("没有匹配的图片或会话") : tr("没有匹配的图片")) : page === 'references' ? tr("为下一次创作准备素材") : workspaceGallery?tr("工作区还没有创作"):tr("你的第一张作品，从这里开始")} description={query || filter !== 'all' ? tr("换一个关键词或筛选条件试试。") : page === 'references' ? tr("导入图片，或在作品详情中将图片加入全局参考图库。") : workspaceGallery?tr("在此工作区开始创作，生成的作品会汇集在这里。"):tr("新建创作，或导入已有的图片。")}>{workspaceGallery?<button className="button secondary" onClick={()=>setDialog({kind:'create',workspaceId:currentWorkspace.id})}><Plus/>{tr("新建创作")}</button>:<button className="button secondary" onClick={() => void importGallery(page === 'references')}><Plus />{tr("导入图片")}</button>}</Empty>}
          </section>{showInspector && <AssetInspector asset={selected} studio={studio} onClose={() => setSelectedId(null)} onOpen={() => openImage(selected.id)} onBranch={() => branch(selected)} onCopyInputs={()=>copyInputs(selected)} onPreset={() => setDialog({ kind: 'preset', assetId: selected.id })} onSession={() => openSession(selected.sessionId)} onSelect={setSelectedId} />}</div>
        </>}
        {page === 'workspace' && currentSession && <Workspace key={currentSession.id} studio={studio} session={currentSession} onWorkspace={openWorkspace} onOpen={openImage} onBranch={branch} onCopyInputs={copyInputs} onPreset={asset => setDialog({ kind: 'preset', assetId: asset.id })} onSettings={() => setPage('settings')} onMove={id=>setDialog({kind:'move',sessionId:id})} onDelete={id=>setDialog({kind:'delete',sessionId:id})} />}
        {page === 'presets' && <><header className="page-header"><div><h1>{tr("效果预设")}<span className="heading-count">{doc.presets.length}</span></h1></div><span className="muted">{tr("从作品详情保存你的常用效果")}</span></header><div className="presets-scroll"><div className="preset-intro"><WandSparkles /><div><h2>{tr("从一个喜欢的效果开始")}</h2><p>{tr("载入 Prompt 与生成参数，换上你的参考图，即可再次创作。")}</p></div></div><div className="preset-grid">{doc.presets.map(preset => { const cover = doc.assets.find(a => a.id === preset.assetId); return <article className="preset-card" key={preset.id}><div className="preset-cover">{cover && <img data-image-id={cover.id} src={studio.imageUrl(cover, true)} alt={preset.name} />}{cover?.demo && <span className="sample-badge">{tr("示例效果")}</span>}</div><div className="preset-body"><h3>{preset.name}</h3><p>{preset.description}</p><div className="preset-details"><span>{preset.size.replace('x', ' × ')}</span><span>{preset.referenceIds.length ? tr("{0} 张参考图", preset.referenceIds.length) : tr("替换参考图使用")}</span></div><button className="button secondary full" onClick={() => void createSession({ workspaceId: currentWorkspace.id, presetId: preset.id, title: preset.name })}><WandSparkles />{tr("使用这个效果")}<ArrowUpRight /></button></div></article>; })}</div></div></>}
        {sketchOpened.current && <div className="sketch-page" hidden={page !== 'sketch'}><Suspense fallback={<div className="loading-screen">{tr("正在打开草图库…")}</div>}><SketchWorkspace studio={studio} entry={sketchEntry} active={page === 'sketch'} /></Suspense></div>}
        {page === 'jobs' && <Tasks studio={studio} tab={taskTab} onTab={setTaskTab} onSession={openSession}/>}
        {page === 'settings' && <Settings studio={studio} tab={settingsTab} setTab={setSettingsTab} />}
      </>}
    </main>
    {studio.apiError && <Modal title={tr("API 请求未完成")} className="api-error-modal" onClose={() => studio.setApiError(null)}><ErrorDetails error={studio.apiError} /></Modal>}
    <div className="toast-container" aria-live="polite">{studio.toasts.map(toast => <div className={`toast ${toast.error ? 'error' : ''}`} key={toast.id}>{toast.error ? <CircleAlert /> : <Check />}<span>{toast.error ? tr(toast.message) : toast.message}</span>{toast.detail && <button className="button ghost small" onClick={() => studio.setApiError(toast.detail!)}>{tr("查看详情")}</button>}</div>)}</div>
    {lightbox && <Lightbox asset={lightbox} document={lightboxScope===null?doc:{...doc,assets:messageReferences(doc.assets,lightboxScope)}} studio={studio} onClose={()=>{setLightboxId(null);setLightboxScope(null);}} onSelect={setLightboxId} onExport={() => void studio.exportImage(lightbox).catch(studio.report)} />}
    {desktop && <ImageContextMenu studio={studio}/>}
    {studio.conversion && <ConversionDialog key={studio.conversion.assets.map(a=>a.id).join(',')} selection={studio.conversion} studio={studio} onClose={()=>studio.setConversion(null)}/>}
    {dialog?.kind==='move'&&<SessionMoveDialog studio={studio} sessionId={dialog.sessionId} onClose={()=>setDialog(null)} onMoved={(id,ws)=>{setSessionId(id);setWorkspaceId(ws);setPage('workspace');setDialog(null);}}/>}
    {dialog?.kind==='delete'&&<SessionDeleteDialog studio={studio} sessionId={dialog.sessionId} onClose={()=>setDialog(null)} onDeleted={ws=>{setSessionId('');setWorkspaceId(ws);setSelectedId(null);setPage('workspace-gallery');setDialog(null);}}/>}
    {dialog?.kind==='delete-workspace'&&<WorkspaceDeleteDialog key={dialog.workspaceId} studio={studio} workspaceId={dialog.workspaceId} onClose={()=>setDialog(null)} onDeleted={workspaceDeleted}/>}
    {studio.galleryDraft&&<GalleryImportDialog studio={studio} {...studio.galleryDraft} onClose={()=>studio.setGalleryDraft(null)} onSettings={()=>{studio.setGalleryDraft(null);setPage('settings');setSettingsTab('gallery');}} onQueued={()=>{studio.setGalleryDraft(null);setSelecting(false);setSelectedSessions([]);setPage('jobs');setTaskTab('gallery');}}/>}
    {dialog?.kind==='batch'&&<BatchSessionDialog studio={studio} {...dialog} onClose={()=>setDialog(null)} onCompleted={()=>{setDialog(null);setSelecting(false);setSelectedSessions([]);}}/>}
    {dialog && dialog.kind!=='move' && dialog.kind!=='delete' && dialog.kind!=='delete-workspace' && dialog.kind!=='batch' && <CreationDialog key={dialog.kind} dialog={dialog} studio={studio} currentWorkspaceId={workspaceId} onClose={() => setDialog(null)} onSession={(id, ws) => { setSessionId(id); setWorkspaceId(ws); setPage('workspace'); setDialog(null); }} onCreateSession={createSession} />}
  </div>;
}

function Titlebar({ studio, onSyncSettings, onMcpSettings }: { studio: Studio; onSyncSettings:()=>void; onMcpSettings:()=>void }) {
  const report=studio.report;
  const [maximized, setMaximized] = useState(false);
  useEffect(() => { if (!desktop) return; let stop: (() => void) | undefined; let active = true; const window = getCurrentWindow(); const refresh = () => void window.isMaximized().then(value => active && setMaximized(value)); refresh(); void window.onResized(refresh).then(fn => active ? stop = fn : fn()); return () => { active = false; stop?.(); }; }, []);
  async function act(action: 'minimize' | 'maximize' | 'close') { if (!desktop) return; try { const window = getCurrentWindow(); if (action === 'minimize') await window.minimize(); if (action === 'close') await window.close(); if (action === 'maximize') { await window.toggleMaximize(); setMaximized(await window.isMaximized()); } } catch (error) { report(error); } }
  return <header className="titlebar"><div className="titlebar-drag" data-tauri-drag-region onDoubleClick={() => void act('maximize')}><span className="brand-mark" data-tauri-drag-region><img src="/app-icon.png" alt="" width={24} height={24} draggable={false} data-tauri-drag-region /></span><span className="brand-name" data-tauri-drag-region>GPT Image Studio</span></div><McpStatus studio={studio} onSettings={onMcpSettings}/><SyncStatus studio={studio} onSettings={onSyncSettings}/><div className="window-controls"><button aria-label={tr("最小化窗口")} onClick={() => void act('minimize')}><Minus /></button><button aria-label={maximized ? tr("还原窗口") : tr("最大化窗口")} onClick={() => void act('maximize')}>{maximized ? <Minimize2 /> : <Maximize2 />}</button><button className="window-close" aria-label={tr("关闭窗口")} onClick={() => void act('close')}><X /></button></div></header>;
}

function CreationDialog({ dialog, studio, currentWorkspaceId, onClose, onSession, onCreateSession }: { dialog: CreationDialogState; studio: Studio; currentWorkspaceId: string; onClose: () => void; onSession: (sessionId: string, workspaceId: string) => void; onCreateSession: (options: { workspaceId: string; title: string }) => Promise<void> }) {
  const [name, setName] = useState(dialog.kind === 'preset' ? studio.document.assets.find(a => a.id === dialog.assetId)?.title || '' : dialog.kind==='rename-workspace'?studio.document.workspaces.find(w=>w.id===dialog.workspaceId)?.name||'':'');
  const [workspace, setWorkspace] = useState((dialog.kind === 'create' ? dialog.workspaceId || currentWorkspaceId : currentWorkspaceId) || 'new');
  const [newWorkspace, setNewWorkspace] = useState('');
  const [saving, setSaving] = useState(false);
  async function submit() {
    setSaving(true);
    try {
      if(dialog.kind==='rename-workspace'){await studio.mutate({type:'rename_workspace',id:dialog.workspaceId,name});studio.notify(tr("工作区名称已更新"));onClose();}
      else if (dialog.kind === 'preset') { await studio.mutate({ type: 'save_preset', assetId: dialog.assetId, name }); studio.notify(tr("已保存为效果预设")); onClose(); }
      else if (dialog.kind === 'workspace' || workspace === 'new') {
        const document = await studio.mutate({ type: 'create_workspace', name: dialog.kind === 'workspace' ? name : newWorkspace }); const session = document.sessions.at(-1)!;
        if (dialog.kind === 'create' && name.trim()) await studio.mutate({ type: 'update_session', id: session.id, title: name.trim() });
        onSession(session.id, session.workspaceId);
      } else await onCreateSession({ workspaceId: workspace, title: name.trim() || '新会话' });
    } catch (error) { studio.report(error); } finally { setSaving(false); }
  }
  return <Modal title={dialog.kind==='rename-workspace'?tr("重命名工作区"):dialog.kind === 'preset' ? tr("保存为效果预设") : dialog.kind === 'workspace' ? tr("新建工作区") : tr("新建创作")} onClose={()=>{if(!saving)onClose();}}><form onSubmit={e => { e.preventDefault(); void submit(); }}><div className="modal-content"><p className="modal-description">{dialog.kind==='rename-workspace'?tr("更新工作区的显示名称。"):dialog.kind === 'preset' ? tr("保存当前结果的 Prompt 和参数，下次换上参考图即可复用。") : dialog.kind === 'workspace' ? tr("围绕一个创作目标，组织多次实验和不同会话。") : tr("在工作区中开始一个独立会话，也可以从已有结果派生。")}</p>{dialog.kind === 'create' && <label className="field"><span className="field-label">{tr("工作区")}</span><OptionSelect value={workspace} onValueChange={value=> setWorkspace(value)}>{studio.document.workspaces.map(w => <option key={w.id} value={w.id}>{w.name}</option>)}<option value="new">{tr("＋ 新建工作区")}</option></OptionSelect></label>}{dialog.kind === 'create' && workspace === 'new' && <label className="field"><span className="field-label">{tr("新工作区名称")}</span><input required value={newWorkspace} onChange={e => setNewWorkspace(e.target.value)} placeholder={tr("例如：角色材质研究")} /></label>}<label className="field"><span className="field-label">{dialog.kind === 'preset' ? tr("效果名称") : (dialog.kind === 'workspace'||dialog.kind==='rename-workspace') ? tr("工作区名称") : tr("会话名称")}</span><input autoFocus required={dialog.kind !== 'create'} maxLength={80} value={name} onChange={e => setName(e.target.value)} placeholder={(dialog.kind === 'workspace'||dialog.kind==='rename-workspace') ? tr("例如：魔幻卷轴商店") : dialog.kind === 'preset' ? tr("例如：柔软毛绒质感") : tr("例如：材质与光照")} /></label></div><footer className="modal-footer"><button type="button" className="button secondary" disabled={saving} onClick={onClose}>{tr("取消")}</button><button className="button primary" type="submit" disabled={saving||(dialog.kind==='rename-workspace'&&!name.trim())}>{saving && <LoaderCircle className="spin" />}{dialog.kind==='rename-workspace'?tr("保存名称"):dialog.kind === 'preset' ? tr("保存效果") : tr("开始创作")}</button></footer></form></Modal>;
}
