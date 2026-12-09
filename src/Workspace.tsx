import { tr, providerDisplayName, sessionDisplayTitle } from './i18n';
import { OptionSelect } from './OptionSelect';
import { invoke } from '@tauri-apps/api/core';
import SessionDiscardButton from './SessionDiscardButton';
import SessionRollbackDialog from './SessionRollbackDialog';
import ErrorDetails from './ErrorDetails';
import { canRetryGeneration, errorSummary } from './apiErrors';
import { generationOptions, jobGenerationInput, referenceNeedsNewSession } from './generationInputs';
import ReferencePicker from './ReferencePicker';
import ComposerReferences from './ComposerReferences';
import ComposerMenu, { type OpenComposerMenu } from './ComposerMenu';
import ImageSizeMenu from './ImageSizeMenu';
import UserMessage from './UserMessage';
import { compareTurns, completedTurns } from './sessionImages';
import ImageSurface from './ImageSurface';
import GenerationElapsed, { preparingGeneratedImage } from './GenerationElapsed';
import { useEffect, useMemo, useRef, useState, type ClipboardEvent } from 'react';
import { Aperture, ArrowUp, Check, Columns2, FolderInput, ImagePlus, ListTree, LoaderCircle, MessageSquare, Percent, Plus, Ratio, RotateCcw, SlidersHorizontal, Sparkles, Trash2, WandSparkles, X } from 'lucide-react';
import { AssetCard, Empty, PromptDetails, ResultInformation, timeLabel } from './components';
import type { Asset, ImageApiMode, Job, ModelSelection, Session } from './types';
import { desktop, type Studio } from './useStudio';
import { imageConnection, providerSettings } from './modelProviders';
import { availableQualities, flexibleSizes, sizeCaption, standardSizes, validateImageSize } from './imageOptions';

function OptionHelp({ text }: { text: string }) {
  return <span className="option-help-tip"><button type="button" className="option-help-button" aria-label={text}>?</button><span role="tooltip" className="option-help-popup">{text}</span></span>;
}

export default function Workspace({ studio, session, onWorkspace, onOpen, onBranch, onCopyInputs, onPreset, onSettings, onMove, onDelete }: { studio: Studio; session: Session; onWorkspace: (workspaceId:string)=>void; onOpen: (id: string, scopeIds?:string[]) => void; onBranch: (asset: Asset) => void; onCopyInputs: (asset: Asset) => void; onPreset: (asset: Asset) => void; onSettings: () => void; onMove: (sessionId:string)=>void; onDelete: (sessionId:string)=>void }) {
  const [draft, setDraft] = useState(session.draft);
  const [original, setOriginal] = useState(session.originalPrompt || session.draft);
  const [referenceIds, setReferenceIds] = useState(session.referenceIds);
  const [apiMode, setApiMode] = useState<ImageApiMode>(session.apiMode ?? studio.document.settings.generation.apiMode);
  const [size, setSize] = useState(session.size || 'auto');
  const [quality, setQuality] = useState(session.quality || 'auto');
  const [complexity, setComplexity] = useState(session.complexity || 'auto');
  const [moderation, setModeration] = useState(session.moderation || 'auto');
  const [background, setBackground] = useState(session.background || 'auto');
  const [outputFormat, setOutputFormat] = useState(session.outputFormat || 'png');
  const [outputCompression, setOutputCompression] = useState(session.outputCompression || '');
  const [imageCount, setImageCount] = useState(session.imageCount || '1');
  const [frameCount, setFrameCount] = useState(session.frameCount || '9');
  const [frameDurationMs, setFrameDurationMs] = useState(session.frameDurationMs || '200');
  const [imageSelection,setImageSelection]=useState<ModelSelection|null>(session.imageSelection??null);
  const [openMenu, setOpenMenu] = useState<OpenComposerMenu>(null);
  const menus = { openMenu, setOpenMenu };
  const [pasting, setPasting] = useState(false);
  const [naming, setNaming] = useState(false);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const [view, setView] = useState<'conversation' | 'results' | 'compare'>('conversation');
  const [picking, setPicking] = useState(false);
  const [refining, setRefining] = useState(false);
  const [structuring, setStructuring] = useState(false);
  const [candidate, setCandidate] = useState<{ prompt: string; model: string; source: string } | null>(null);
  const [submission, setSubmission] = useState<'draft' | 'retry' | null>(null);
  const generating = submission !== null;
  const [rollback, setRollback] = useState<{ assetId: string; round: number } | null>(null);
  const [compareIds, setCompareIds] = useState<string[]>([]);
  const threadRef = useRef<HTMLDivElement>(null);
  const latest = useRef({ draft, original, referenceIds, apiMode, size, quality, complexity, moderation, background, outputFormat, outputCompression, imageCount, frameCount, frameDurationMs, imageSelection });
  const moveInProgress=useRef(false),saveTimeout=useRef(0),editorBusy=useRef(false);
  editorBusy.current=pasting||refining||structuring||generating;
  latest.current = { draft, original, referenceIds, apiMode, size, quality, complexity, moderation, background, outputFormat, outputCompression, imageCount, frameCount, frameDurationMs, imageSelection };
  const sessionAssets = useMemo(() => studio.document.assets.filter(a => a.sessionId === session.id).sort((a, b) => a.createdAt.localeCompare(b.createdAt)), [studio.document.assets, session.id]);
  const [history, setHistory] = useState<Job[]>([]);
  useEffect(() => {
    if (!desktop) return;
    let current = true;
    void invoke<Job[]>('session_jobs', {sessionId: session.id})
      .then(jobs => { if (current) setHistory(jobs); })
      .catch(error => { if (current) studio.report(error); });
    return () => { current = false; };
  }, [session.id, studio.document.revision, studio.report]);
  const sessionJobs = useMemo(() => {
    if (!desktop) return studio.document.jobs.filter(job => job.sessionId === session.id).sort(compareTurns);
    return history;
  }, [studio.document.jobs, session.id, history]);
  const turns = useMemo(() => completedTurns(sessionAssets, sessionJobs), [sessionAssets, sessionJobs]);
  const hasResults = sessionAssets.some(asset => !asset.referenceOnly && asset.model !== '本地导入');
  const referenceAssets = referenceIds.map(id => studio.document.assets.find(a => a.id === id)).filter((a): a is Asset => !!a);
  const runningJob = sessionJobs.find(job => job.status === 'running');
  const latestJob = sessionJobs.at(-1);
  const failedJob=latestJob&&['failed','interrupted'].includes(latestJob.status)?latestJob:undefined;
  const workspace = studio.document.workspaces.find(w => w.id === session.workspaceId);
  const defaults = studio.document.settings;
  const settings = providerSettings({...defaults, generation: {...defaults.generation, apiMode}});
  const connection=imageConnection(settings,imageSelection),defaultImage=imageConnection(settings);
  const lastResult = session.lastResponseId && sessionAssets.find(asset => asset.responseId === session.lastResponseId);
  const canContinue=!(lastResult && lastResult.apiMode === 'images')&&!connection.error&&!!session.lastResponseId&&apiMode==='responses'&&(!session.lastProviderId||session.lastProviderId===connection.provider?.id)&&session.lastProviderBaseUrl===connection.provider?.baseUrl&&session.lastMainModel===connection.mainModel?.id;
  const hasImageKey=studio.providerKeys?!!studio.providerKeys[connection.selection.providerId]:studio.hasImageKey;
  const initial = useRef(true);
  const persistedSession=useRef(session);
  useEffect(()=>{
    const previous=persistedSession.current;persistedSession.current=session;
    if(editorBusy.current||moveInProgress.current)return;
    const value=latest.current;
    if(value.draft===previous.draft)setDraft(session.draft);
    if(value.original===(previous.originalPrompt||previous.draft))setOriginal(session.originalPrompt||session.draft);
    if(JSON.stringify(value.referenceIds)===JSON.stringify(previous.referenceIds))setReferenceIds(session.referenceIds);
    if (session.apiMode && value.apiMode === (previous.apiMode ?? defaults.generation.apiMode)) setApiMode(session.apiMode);
    if(value.size===(previous.size||'auto'))setSize(session.size||'auto');
    if(value.quality===(previous.quality||'auto'))setQuality(session.quality||'auto');
    if(value.complexity===(previous.complexity||'auto'))setComplexity(session.complexity||'auto');
    if(value.moderation===(previous.moderation||'auto'))setModeration(session.moderation||'auto');
    if(value.background===(previous.background||'auto'))setBackground(session.background||'auto');
    if(value.outputFormat===(previous.outputFormat||'png'))setOutputFormat(session.outputFormat||'png');
    if(value.outputCompression===(previous.outputCompression||''))setOutputCompression(session.outputCompression||'');
    if(value.imageCount===(previous.imageCount||'1'))setImageCount(session.imageCount||'1');
    if(value.frameCount===(previous.frameCount||'9'))setFrameCount(session.frameCount||'9');
    if(value.frameDurationMs===(previous.frameDurationMs||'200'))setFrameDurationMs(session.frameDurationMs||'200');
    if(JSON.stringify(value.imageSelection)===JSON.stringify(previous.imageSelection??null))setImageSelection(session.imageSelection??null);
  },[session]);
  const model=connection.model?.id??connection.selection.modelId;
  const supportsImageControls=/(?:^|\/)gpt-image-/i.test(model);
  const supportsComplexity=/(?:^|\/)gpt-image-2\.6(?:-|$)/i.test(model);
  const imageValue=imageSelection?JSON.stringify([imageSelection.providerId,imageSelection.modelId]):'';
  const supportsCustom = flexibleSizes(model);
  const qualities = availableQualities(model);
  const sizeError = validateImageSize(size, model);
  const compressible = outputFormat==='jpeg' || outputFormat==='webp';
  const lossless = outputFormat === 'webp' && outputCompression === 'lossless';
  const compressionError = !lossless && outputCompression!=='' && (!/^\d+$/.test(outputCompression) || Number(outputCompression)>100) ? tr("压缩率必须是 0–100 的整数。") : '';
  const formatError = supportsImageControls && background==='transparent' && !['png','webp'].includes(outputFormat) ? tr("透明背景需要 PNG 或 WebP 格式。") : outputFormat==='svg' && referenceIds.length ? tr("SVG 不支持参考图编辑，请先移除参考图。") : '';
  const frameError = outputFormat==='gif' && (!/^\d+$/.test(frameCount) || Number(frameCount)<2 || Number(frameCount)>16 || !/^\d+$/.test(frameDurationMs) || Number(frameDurationMs)<20 || Number(frameDurationMs)>2000) ? tr("GIF 帧数须为 2–16，每帧时长须为 20–2000 毫秒。") : '';
  const referenceError = hasResults && referenceAssets.some(referenceNeedsNewSession)
    ? tr("此成品需在新会话中用作参考图，请在该图上选择「以此图新建」。") : '';
  const toolbarError = referenceError || formatError || (openMenu !== 'size' && sizeError) || (openMenu !== 'quality' && frameError)
    || (openMenu !== 'compression' && supportsImageControls && compressible && compressionError);

  useEffect(() => {
    if (!availableQualities(model).some(option => option.value === quality)) setQuality('auto');
    if (!flexibleSizes(model) && !standardSizes.some(option => option.value === size)) setSize('auto');
    if (!supportsComplexity && ['svg','gif'].includes(outputFormat)) setOutputFormat('png');
  }, [model]);
  useEffect(() => { const el=textareaRef.current; if (el) { el.style.height='auto'; el.style.height=`${Math.min(el.scrollHeight,160)}px`; } }, [draft]);
  useEffect(() => {
    if (submission !== 'draft' || !runningJob) return;
    setDraft(''); setOriginal(''); setReferenceIds([]); setCandidate(null);
    latest.current = { ...latest.current, draft:'', original:'', referenceIds:[] };
  }, [submission, runningJob?.id]);

  useEffect(() => {
    if (!desktop || moveInProgress.current) return;
    if (initial.current) { initial.current = false; return; }
    const timeout = window.setTimeout(() => {
      void studio.mutate({ type: 'update_session', id: session.id, draft, originalPrompt: original, referenceIds, apiMode, size, quality, complexity, moderation, background, outputFormat, outputCompression, imageCount, frameCount, frameDurationMs, imageSelection }).catch(studio.report);
    }, 650);
    saveTimeout.current=timeout;
    return () => window.clearTimeout(timeout);
  }, [draft, original, referenceIds, apiMode, size, quality, complexity, moderation, background, outputFormat, outputCompression, imageCount, frameCount, frameDurationMs, imageSelection, session.id, studio.mutate, studio.report]);
  useEffect(() => () => {
    if (!desktop || moveInProgress.current) return;
    const value = latest.current;
    if (value.draft !== session.draft || value.original !== session.originalPrompt || value.referenceIds.join() !== session.referenceIds.join() || value.apiMode !== (session.apiMode ?? defaults.generation.apiMode) || value.size !== session.size || value.quality !== session.quality || value.complexity !== (session.complexity||'auto') || value.moderation !== (session.moderation||'auto') || value.background !== (session.background||'auto') || value.outputFormat !== (session.outputFormat||'png') || value.outputCompression !== (session.outputCompression||'') || value.imageCount !== (session.imageCount||'1') || value.frameCount !== (session.frameCount||'9') || value.frameDurationMs !== (session.frameDurationMs||'200') || JSON.stringify(value.imageSelection)!==JSON.stringify(session.imageSelection??null)) {
      void studio.mutate({ type: 'update_session', id: session.id, draft: value.draft, originalPrompt: value.original, referenceIds: value.referenceIds, apiMode: value.apiMode, size: value.size, quality: value.quality, complexity:value.complexity, moderation:value.moderation, background:value.background, outputFormat:value.outputFormat, outputCompression:value.outputCompression, imageCount:value.imageCount, frameCount:value.frameCount, frameDurationMs:value.frameDurationMs, imageSelection:value.imageSelection }).catch(studio.report);
    }
  }, [session.id]);
  useEffect(()=>studio.registerSessionEditor(session.id,async action=>{
    if(moveInProgress.current||editorBusy.current)throw new Error(tr("请等待图片输入或 Prompt 处理完成后再操作会话"));
    moveInProgress.current=true;window.clearTimeout(saveTimeout.current);
    let removed=false;
    try {
      const value=latest.current;
      const saved=await studio.mutate({type:'update_session',id:session.id,draft:value.draft,originalPrompt:value.original,referenceIds:value.referenceIds,apiMode:value.apiMode,size:value.size,quality:value.quality,complexity:value.complexity,moderation:value.moderation,background:value.background,outputFormat:value.outputFormat,outputCompression:value.outputCompression,imageCount:value.imageCount,frameCount:value.frameCount,frameDurationMs:value.frameDurationMs,imageSelection:value.imageSelection});
      if(action.type==='flush_session')return saved;
      const document=await studio.mutate(action);
      const current=document.sessions.find(s=>s.id===session.id);
      removed=!current;
      if(current){
        latest.current={...value,referenceIds:current.referenceIds,apiMode:current.apiMode ?? value.apiMode};
        setReferenceIds(current.referenceIds);
        setApiMode(current.apiMode ?? value.apiMode);
      }
      return document;
    } finally {moveInProgress.current=removed;}
  }),[session.id,studio.registerSessionEditor,studio.mutate]);
  useEffect(() => {
    const element=threadRef.current;if(!element)return;
    let frame=0;
    const align=()=>{
      if(view!=='conversation'){element.scrollTop=0;return;}
      if(runningJob){element.scrollTop=element.scrollHeight;return;}
      const heading=element.querySelector('.conversation-turn:last-of-type .assistant-heading');
      if(heading)element.scrollTop+=heading.getBoundingClientRect().top-element.getBoundingClientRect().top-8;
    };
    const resize=()=>{
      const heading=element.querySelector<HTMLElement>('.conversation-turn:last-of-type .assistant-heading');
      const headingSpace=heading?heading.getBoundingClientRect().height+parseFloat(getComputedStyle(heading).marginBottom):32;
      // Leave room for the assistant heading and 8px above/below the complete card.
      element.style.setProperty('--result-card-height',`${Math.max(0,element.clientHeight-headingSpace-16)}px`);
      cancelAnimationFrame(frame);frame=requestAnimationFrame(align);
    };
    const observer=new ResizeObserver(resize);observer.observe(element);resize();
    return()=>{observer.disconnect();cancelAnimationFrame(frame);};
  }, [sessionAssets.length, session.id, view, runningJob?.id]);
  useEffect(() => { if (!compareIds.length && sessionAssets.length) setCompareIds(sessionAssets.slice(-2).map(a => a.id)); }, [sessionAssets, compareIds.length]);

  async function importReferences() {
    try { const ids = await studio.importImages(false, session.workspaceId, session.id); setReferenceIds(current => [...new Set([...current, ...ids])].slice(0, 8)); } catch (error) { studio.report(error); }
  }
  async function pasteImages(event: ClipboardEvent<HTMLDivElement>) {
    const itemFiles=Array.from(event.clipboardData.items).filter(item=>item.kind==='file'&&item.type.startsWith('image/')).map(item=>item.getAsFile()).filter((file):file is File=>!!file);
    const files=itemFiles.length?itemFiles:Array.from(event.clipboardData.files).filter(file=>file.type.startsWith('image/'));
    if (!files.length) return;
    event.preventDefault();
    if (pasting) return;
    if (referenceIds.length+files.length>8) { studio.notify(tr("每个会话最多添加 8 张参考图"),true); return; }
    setPasting(true);
    try { const ids=await studio.importClipboardImages(files,session.workspaceId,session.id);setReferenceIds(current=>[...new Set([...current,...ids])]); }
    catch(error){studio.report(error);}finally{setPasting(false);}
  }
  async function nameSession() {
    setNaming(true);
    try {
      await studio.mutate({ type:'update_session',id:session.id,draft,originalPrompt:original,referenceIds,apiMode,size,quality,complexity,moderation,background,outputFormat,outputCompression,imageCount,frameCount,frameDurationMs,imageSelection });
      await studio.nameSession(session.id); studio.notify(tr("会话已自动命名"));
    } catch(error){studio.report(error);}finally{setNaming(false);}
  }
  async function refinePrompt() {
    if (structuring || refining) return;
    if (!studio.hasRefineKey) { studio.notify(tr("请先在设置中配置 Prompt 优化服务和密钥")); onSettings(); return; }
    setRefining(true);
    try { const source = draft; const result = await studio.refine(source, referenceIds, 'experimental', session.id); setCandidate({ ...result, source }); } catch (error) { studio.report(error); } finally { setRefining(false); }
  }
  async function structurePrompt() {
    if (structuring || refining || pasting || generating || runningJob || !draft.trim()) return;
    if (!studio.hasRefineKey) { studio.notify(tr("请先在设置中配置 Prompt 优化模型和密钥")); onSettings(); return; }
    const source = draft;
    setStructuring(true);
    try {
      const result = await studio.refine(source, [], 'structure', session.id);
      if (latest.current.draft !== source) { studio.notify(tr("输入已修改，未覆盖当前文本，请重新整理")); return; }
      setDraft(result.prompt);
      setOriginal(value => value || source);
      setCandidate(null);
      textareaRef.current?.focus();
      studio.notify(tr("已按类型分行整理"));
    } catch (error) { studio.report(error); } finally { setStructuring(false); }
  }
  async function generate() {
    if (pasting || structuring || generating || runningJob) return;
    if (referenceError) { studio.notify(referenceError, true); return; }
    if (connection.error) { studio.notify(tr(connection.error),true); return; }
    if (sizeError) { studio.notify(sizeError,true); return; }
    if (formatError || frameError || (supportsImageControls && compressible && compressionError)) { studio.notify(formatError || frameError || compressionError,true); return; }
    if (!draft.trim()) { studio.notify(tr("先写下你想生成或修改的内容")); return; }
    if (!hasImageKey) { studio.notify(tr("请先在设置中配置生成服务和 API Key")); onSettings(); return; }
    setSubmission('draft');
    try {
      const effectiveContext = canContinue && outputFormat !== 'svg' ? 'continue' : 'new';
      await studio.mutate({ type: 'update_session', id: session.id, draft, originalPrompt: original || draft, referenceIds, apiMode, contextMode: effectiveContext, size, quality, complexity, moderation, background, outputFormat, outputCompression, imageCount, frameCount, frameDurationMs, imageSelection });
      await studio.generate({ ...generationOptions({size, quality, complexity, moderation, background, outputFormat, outputCompression, imageCount, frameCount, frameDurationMs}, model, apiMode), apiMode, sessionId: session.id, prompt: draft, originalPrompt: original || draft, referenceIds, contextMode: effectiveContext, imageSelection:connection.selection });
      setView('conversation');
    } catch (error) { studio.report(error); } finally { setSubmission(null); }
  }
  const failedInput = failedJob && jobGenerationInput(failedJob, session, settings.modelAssignments.image, apiMode);
  const retryAvailable = !!failedJob && canRetryGeneration(failedJob.status, failedJob.error);
  async function retry() {
    if (!retryAvailable || !failedInput || !failedJob || generating || runningJob) return;
    setSubmission('retry');
    try {
      await studio.generate(failedInput, failedJob.id);
    } catch (error) { studio.report(error); } finally { setSubmission(null); }
  }
  function editFailedInput() {
    if (!failedInput) return;
    setDraft(failedInput.prompt);
    setOriginal(failedInput.originalPrompt);
    setReferenceIds(failedInput.referenceIds);
    setApiMode(failedInput.apiMode);
    setImageSelection(failedInput.imageSelection ?? null);
    setSize(failedInput.size);
    setQuality(failedInput.quality);
    setComplexity(failedInput.complexity ?? 'auto');
    setModeration(failedInput.moderation ?? 'auto');
    setBackground(failedInput.background ?? 'auto');
    setOutputFormat(failedInput.outputFormat ?? 'png');
    setOutputCompression(String(failedInput.outputCompression ?? ''));
    setImageCount(String(failedInput.imageCount ?? 1));
    setFrameCount(String(failedInput.frameCount ?? 9));
    setFrameDurationMs(String(failedInput.frameDurationMs ?? 200));
    setCandidate(null);
    textareaRef.current?.focus();
  }
  const compared = compareIds.map(id => studio.document.assets.find(a => a.id === id)).filter((a): a is Asset => !!a);
  return <>
    <header className="page-header workspace-header"><div className="workspace-heading"><button type="button" className="workspace-breadcrumb" title={tr("返回工作区：{0}", workspace?.name || tr("工作区"))} aria-label={tr("返回工作区：{0}", workspace?.name || tr("工作区"))} disabled={!workspace} onClick={()=>onWorkspace(session.workspaceId)}>{workspace?.name || tr("工作区")}</button><span className="workspace-header-divider">/</span><h1 title={sessionDisplayTitle(session)}>{sessionDisplayTitle(session)}</h1>{session.discarded&&<span className="subtle-badge session-discarded-label">{tr("已废弃")}</span>}</div><div className="segment" role="group" aria-label={tr("工作区视图")}><button aria-pressed={view === 'conversation'} onClick={() => setView('conversation')}><MessageSquare />{tr("会话")}</button><button aria-pressed={view === 'results'} onClick={() => setView('results')}><ImagePlus />{tr("结果")}</button><button aria-pressed={view === 'compare'} onClick={() => setView('compare')}><Columns2 />{tr("对比")}</button></div><div className="header-actions"><SessionDiscardButton sessions={[session]} studio={studio}/><button className="icon-button" aria-label={tr("移动当前会话")} title={tr("移动到其他工作区")} onClick={()=>onMove(session.id)} disabled={studio.document.workspaces.length<2||!!runningJob||session.titleStatus==='pending'}><FolderInput/></button><button className="icon-button session-delete-button" aria-label={tr("删除当前会话")} title={tr("删除会话")} onClick={()=>onDelete(session.id)} disabled={!!runningJob||naming||refining||structuring||generating||pasting||session.titleStatus==='pending'}><Trash2/></button><button className="button ghost small" onClick={() => void nameSession()} disabled={naming || session.titleStatus==='pending' || (!draft.trim()&&!sessionAssets.length)} title={session.titleError ? tr(errorSummary(session.titleError)) : tr("用 Prompt 优化模型概括会话内容")}>{naming || session.titleStatus==='pending' ? <LoaderCircle className="spin" /> : <WandSparkles />}{naming || session.titleStatus==='pending' ? tr("正在命名") : tr("自动命名")}</button><span className="subtle-badge">{tr("{0} 张作品", sessionAssets.length)}</span></div></header>
    {session.titleStatus === "failed" && session.titleError && <div className="session-api-error"><ErrorDetails error={session.titleError} /></div>}
    <div className="workspace-layout">
      <section className="workspace-stage" aria-label={tr("会话内容")}>
        <div className="thread-scroll" ref={threadRef}>
          {view === 'conversation' && <div className="conversation-content">
            {!sessionAssets.length && !runningJob && !failedJob && <Empty title={tr("从一个想法开始")} description={tr("添加参考图，写下 Prompt。生成结果和每一次修改都会留在这里。")} icon={<Sparkles />} />}
            {turns.map(({ order, job, assets }, index) => {
              const first = assets[0];
              const round = index + 1;
              const startedAt = studio.generationStartedAt(job);
              const hasLater = round < turns.length || !!latestJob && compareTurns(latestJob, order) > 0;
              const canRollback = desktop && !first.demo && !first.referenceOnly && first.model !== '本地导入' && hasLater;
              return <article className="conversation-turn" key={order.id}>
                <div className="turn-heading">
                  <span className="avatar user-avatar">{tr("你")}</span><span>{timeLabel(order.createdAt)}</span><span className="turn-number">{tr("第 {0} 次生成", round)}</span>
                  {canRollback && <button type="button" className="button ghost small turn-rollback"
                    aria-label={tr("回退到第 {0} 轮", round)} disabled={!!runningJob || naming || editorBusy.current || session.titleStatus === 'pending' || studio.syncBusy || !!studio.sync?.status.running || !!studio.sync?.status.pausedForGallery}
                    onClick={() => setRollback({ assetId: first.id, round })}><RotateCcw />{tr("回退到此轮")}</button>}
                </div>
                <UserMessage text={job?.originalPrompt || first.originalPrompt || job?.prompt || first.submittedPrompt || tr("导入的图片")}
                  referenceIds={job?.referenceIds ?? first.referenceIds} assets={studio.document.assets} imageUrl={studio.imageUrl} onOpen={onOpen}/>
                <div className="assistant-heading"><span className="assistant-mark"><Sparkles size={13} /></span><span>GPT Image Studio</span><span className="muted">{first.demo ? tr("设计示例") : job&&preparingGeneratedImage(job,startedAt) ? tr("正在加载图片") : tr("生成完成")}{!first.demo&&<GenerationElapsed job={job} startedAt={startedAt}/>}</span></div>
                {assets.map(asset => <div className="result-card" key={asset.id}>
                  <button className="conversation-image" aria-label={tr("放大 {0}", asset.title)} onClick={() => onOpen(asset.id)}><ImageSurface assetId={asset.id} src={studio.imageUrl(asset)} alt={asset.title} width={asset.width} height={asset.height} noUpscale loading={startedAt!==undefined?'eager':'lazy'} /></button>
                  <ResultInformation asset={asset} studio={studio} expanded onOpen={() => onOpen(asset.id)} onBranch={() => onBranch(asset)} onCopyInputs={()=>onCopyInputs(asset)} onPreset={() => onPreset(asset)} />
                </div>)}
              </article>;
            })}
            {runningJob&&<article className="conversation-turn"><div className="turn-heading"><span className="avatar user-avatar">{tr("你")}</span><span>{timeLabel(runningJob.createdAt)}</span><span className="turn-number">{tr("正在生成")}</span></div><UserMessage text={runningJob.originalPrompt||runningJob.prompt} referenceIds={runningJob.referenceIds} assets={studio.document.assets} imageUrl={studio.imageUrl} onOpen={onOpen}/><div className="pending-generation"><LoaderCircle className="spin"/><div>{tr("正在生成图片")}<GenerationElapsed job={runningJob} startedAt={studio.generationStartedAt(runningJob)}/><p>{tr("可以切换页面，任务会继续运行。")}</p></div></div></article>}
            {failedJob && <article className="conversation-turn">
              <div className="turn-heading"><span className="avatar user-avatar">{tr("你")}</span><span>{timeLabel(failedJob.createdAt)}</span><span className="turn-number">{tr("未完成")}</span></div>
              <UserMessage text={failedJob.originalPrompt || failedJob.prompt} referenceIds={failedJob.referenceIds} assets={studio.document.assets} imageUrl={studio.imageUrl} onOpen={onOpen}/>
              <div className="generation-error">
                <span>{tr("最近一次任务未完成")}</span>
                <ErrorDetails error={failedJob.error || tr("任务未完成")} />
                <div className="generation-error-actions">
                  {retryAvailable && <button type="button" className="button primary small" disabled={generating || !!runningJob} onClick={() => void retry()}>
                    {submission === 'retry' ? <LoaderCircle className="spin"/> : <RotateCcw/>}{submission === 'retry' ? tr("正在重试") : tr("重试")}
                  </button>}
                  <button type="button" className={`button ${retryAvailable ? 'secondary' : 'primary'} small`} disabled={generating || !!runningJob || pasting || refining || structuring} onClick={editFailedInput}>{tr("载入并编辑")}</button>
                </div>
              </div>
            </article>}
          </div>}
          {view === 'results' && <div className="results-grid">{[...sessionAssets].reverse().map(asset => <AssetCard key={asset.id} asset={asset} studio={studio} onSelect={() => onOpen(asset.id)} onOpen={() => onOpen(asset.id)} />)}{!sessionAssets.length && <Empty title={tr("还没有生成结果")} description={tr("完成生成后，可以在这里集中浏览作品。")} />}</div>}
          {view === 'compare' && <div className="comparison-content"><div className="comparison-title"><h2>{tr("并排比较")}</h2><p>{tr("选择两张结果，比较画面与实际提交的 Prompt。")}</p></div><div className="compare-selectors">{[0, 1].map(index => <label className="field" key={index}><span className="field-label">{index ? tr("B · 对照结果") : tr("A · 基准结果")}</span><OptionSelect value={compareIds[index] || ''} onValueChange={value=> setCompareIds(current => { const next = [...current]; next[index] = value; return next; })}><option value="">{tr("选择图片")}</option>{studio.document.assets.filter(a => a.workspaceId === session.workspaceId).map(asset => <option key={asset.id} value={asset.id}>{asset.title} · {timeLabel(asset.createdAt)}</option>)}</OptionSelect></label>)}</div><div className="comparison-grid">{[0, 1].map(index => { const asset = compared[index]; return asset ? <article key={index}><button className="compare-image" aria-label={tr("放大对比图片 {0}", index ? 'B' : 'A')} onClick={() => onOpen(asset.id)}><img data-image-id={asset.id} src={studio.imageUrl(asset)} alt={asset.title} /></button><div className="compare-caption"><strong>{index ? 'B' : 'A'} · {asset.title}</strong><span>{asset.width} × {asset.height}</span></div><PromptDetails key={asset.id} asset={asset} studio={studio} compact /></article> : <div className="compare-empty" key={index}>{tr("选择一张图片")}</div>; })}</div></div>}
        </div>
        <div className="composer-dock" onPaste={event => void pasteImages(event)} aria-label={tr("Prompt 与图片输入区")}>
          {candidate && <section className="refine-candidate dock-candidate"><div className="panel-label"><span><Sparkles size={12} />{tr("优化建议")}</span><button className="icon-button" aria-label={tr("关闭优化建议")} onClick={() => setCandidate(null)}><X /></button></div><p>{candidate.prompt}</p><div className="candidate-footer"><span>{candidate.model}</span><button className="button secondary small" disabled={structuring || draft !== candidate.source} onClick={() => { setDraft(candidate.prompt); setCandidate(null); studio.notify(tr("已采用建议，原始意图仍会保留")); }}><Check />{tr("采用建议")}</button></div>{draft !== candidate.source && <p className="muted">{tr("Prompt 已修改，请重新优化。")}</p>}</section>}
          <div className={`composer-card ${pasting ? 'pasting' : ''}`}>
            {referenceAssets.length > 0 && <ComposerReferences assets={referenceAssets} count={referenceIds.length} imageUrl={studio.imageUrl} onOpen={onOpen} setReferenceIds={setReferenceIds}/>}
            <div className="composer-input-row"><button className="composer-attach" aria-label={tr("选择参考图")} title={tr("选择或导入参考图")} onClick={() => setPicking(true)} disabled={referenceIds.length >= 8 || pasting}><Plus /></button><textarea ref={textareaRef} rows={1} id="prompt-editor" aria-label="Prompt" className="composer-textarea" placeholder={canContinue && outputFormat !== 'svg' ? tr("描述要对上一轮结果做的修改…") : tr("描述你想要的图片，或粘贴图片进行编辑…")} value={draft} onChange={event => { setDraft(event.target.value); setOriginal(event.target.value); }} onKeyDown={event => { if (event.ctrlKey && event.key === 'Enter') { event.preventDefault(); void generate(); } }} /></div>
            <div className="composer-toolbar">
              <div className="composer-model-control"><span className="composer-model-icon"><Aperture/></span><OptionSelect className="composer-model" aria-label={tr("绘图模型")} title={connection.provider?`${connection.model?.name||model} · ${providerDisplayName(connection.provider)}`:tr("选择绘图模型")} disabled={generating||!!runningJob} value={imageValue} onValueChange={value=>setImageSelection(value?{providerId:JSON.parse(value)[0],modelId:JSON.parse(value)[1]}:null)}><option value="">{tr("默认 · {0}", defaultImage.model?.name||defaultImage.selection.modelId)}</option>{imageSelection&&!connection.model&&<option value={imageValue} disabled>{tr("已移除 · {0}", imageSelection.modelId)}</option>}{settings.providers.map(provider=><optgroup key={provider.id} label={providerDisplayName(provider)}>{provider.models.filter(m=>m.kind==='image').map(m=><option key={m.id} value={JSON.stringify([provider.id,m.id])}>{m.name||m.id}</option>)}</optgroup>)}</OptionSelect></div>
              <ComposerMenu {...menus} name="size" label={tr("图片尺寸")} trigger={<><Ratio/><span>{tr(sizeCaption(size))}</span></>}>
                {close => <ImageSizeMenu size={size} flexible={supportsCustom} error={sizeError} onChange={setSize} onClose={close}/>}
              </ComposerMenu>
              {supportsImageControls && <>
                <OptionSelect className="composer-tool composer-format" aria-label={tr("输出格式")} title={tr("输出格式")} value={outputFormat}
                  onValueChange={value => {
                    setOpenMenu(null); setOutputFormat(value);
                    if (value !== 'webp' && outputCompression === 'lossless') setOutputCompression('85');
                  }}>
                  <option value="png">PNG</option><option value="jpeg">JPEG</option><option value="webp">WebP</option>
                  {supportsComplexity && <><option value="gif">GIF</option><option value="svg">SVG</option></>}
                </OptionSelect>
                <ComposerMenu {...menus} name="compression" label={tr("输出压缩率")} disabled={!compressible}
                  hint={compressible ? tr("输出压缩率") : tr("JPEG 和 WebP 支持设置压缩率")}
                  trigger={<><Percent/><span>{lossless ? tr("无损") : compressible && outputCompression !== '' ? outputCompression + '%' : tr("压缩率")}</span></>}>
                  <div className="compression-presets" role="group" aria-label={tr("压缩率快捷选项")}>
                    {['80','85','90','95'].map(value => <button key={value} type="button" aria-pressed={outputCompression === value}
                      onClick={() => setOutputCompression(value)}>{value}%</button>)}
                    <button type="button" aria-pressed={lossless} title={tr("生成 PNG 后在本机无损编码为 WebP")}
                      onClick={() => { setOutputFormat('webp'); setOutputCompression('lossless'); }}>{outputFormat === 'jpeg' ? tr("无损 WebP") : tr("无损")}</button>
                  </div>
                  <label className="field"><span className="field-label">{tr("压缩率（0–100）")}</span>
                    <input aria-label={tr("输出压缩率")} type="number" min={0} max={100} step={1} value={lossless ? '' : outputCompression}
                      placeholder={lossless ? tr("无损") : tr("默认")} onChange={event => setOutputCompression(event.target.value)}/>
                  </label>
                  {compressionError ? <p className="option-error" role="alert">{compressionError}</p> : <p className="option-help">{lossless ? tr("请求 PNG 原图，在本机无损保存为 WebP。") : tr("留空时使用服务默认值。")}</p>}
                </ComposerMenu>
              </>}
              <ComposerMenu {...menus} name="quality" label={tr("质量设置")} trigger={<><SlidersHorizontal/><span>{quality === 'auto' ? tr("自动质量") : tr('质量：{0}', tr(qualities.find(option => option.value === quality)?.label || quality))}</span></>}>
                  <div className="field"><span className="field-label">{tr("图片质量")} <OptionHelp text={tr("较高质量通常需要更长时间与更多费用。")}/></span><OptionSelect aria-label={tr("图片质量")} value={quality} onValueChange={setQuality}>{qualities.map(option=><option value={option.value} key={option.value}>{tr(option.label)}</option>)}</OptionSelect></div>
                  {supportsComplexity&&<div className="field"><span className="field-label">{tr("画面复杂度")} <OptionHelp text={tr("控制画面规划程度，与图片质量分开设置；模型默认使用高复杂度。")}/></span><OptionSelect aria-label={tr("画面复杂度")} value={complexity} onValueChange={setComplexity}><option value="auto">{tr("模型默认（高）")}</option><option value="low">{tr("低")}</option><option value="medium">{tr("中")}</option><option value="high">{tr("高")}</option></OptionSelect></div>}
                  {supportsImageControls&&<><div className="field"><span className="field-label">{tr("内容审核")} <OptionHelp text={tr("较宽松的审核仍受服务提供商内容政策约束。")}/></span><OptionSelect aria-label={tr("内容审核")} value={moderation} onValueChange={setModeration}><option value="auto">{tr("标准（默认）")}</option><option value="low">{tr("较宽松")}</option></OptionSelect></div><div className="field"><span className="field-label">{tr("图片背景")} <OptionHelp text={tr("透明背景需使用 PNG 或 WebP 格式。")}/></span><OptionSelect aria-label={tr("图片背景")} value={background} onValueChange={setBackground}><option value="auto">{tr("自动")}</option><option value="opaque">{tr("不透明")}</option><option value="transparent">{tr("透明")}</option></OptionSelect></div>
                    {outputFormat==='gif'&&<><div className="form-columns custom-dimensions"><label className="field"><span className="field-label">{tr("GIF 帧数")}</span><input aria-label={tr("GIF 帧数")} type="number" min={2} max={16} step={1} value={frameCount} onChange={event=>setFrameCount(event.target.value)}/></label><label className="field"><span className="field-label">{tr("每帧时长（毫秒）")}</span><input aria-label={tr("GIF 每帧时长")} type="number" min={20} max={2000} step={10} value={frameDurationMs} onChange={event=>setFrameDurationMs(event.target.value)}/></label></div><div className="option-size-help"><span>{tr("GIF 限制")}</span><OptionHelp text={tr("帧数 2–16，每帧 20–2000 毫秒（按 10 毫秒取整）。总像素受模型限制，GIF 需要预览权限。")}/></div>{frameError&&<p className="option-error" role="alert">{frameError}</p>}</>}</>}
                  {apiMode==='images'&&<div className="field"><span className="field-label">{tr("生成数量")} <OptionHelp text={tr("Images API 一次可生成 1–10 张，SVG 仅支持 1 张；数量越多通常费用越高。")}/></span><OptionSelect aria-label={tr("生成数量")} value={outputFormat==='svg'?'1':imageCount} onValueChange={setImageCount} disabled={outputFormat==='svg'}>{Array.from({length:10},(_,i)=><option key={i+1} value={String(i+1)}>{tr("{0} 张", i+1)}</option>)}</OptionSelect></div>}
              </ComposerMenu>
              <ComposerMenu {...menus} name="ai" label={tr("AI 优化")} trigger={<>{refining || structuring ? <LoaderCircle className="spin"/> : <Sparkles/>}<span>{refining ? tr("优化中") : structuring ? tr("整理中") : tr("AI 优化")}</span></>}>
                <button disabled={refining||structuring||!draft.trim()||pasting} onClick={()=>{setOpenMenu(null);void refinePrompt();}}><Sparkles/><span><strong>{tr("优化（实验性）")}</strong><small>{tr("将抽象描述转为可见的画面与瞬间")}</small></span></button>
                <button disabled={structuring||refining||generating||!!runningJob||pasting||!draft.trim()} onClick={()=>{setOpenMenu(null);void structurePrompt();}}><ListTree/><span><strong>{tr("整理文字")}</strong><small>{tr("按内容分类分行，直接替换输入")}</small></span></button>
              </ComposerMenu>
              <span className="composer-toolbar-spacer" />
              <div className="composer-api"><label htmlFor="composer-api-type">API</label><OptionSelect id="composer-api-type" aria-label={tr("API 类型")} title={apiMode === 'images' ? tr("Image · 单次生成或参考图编辑。要修改成品，请选「以此图新建」。") : tr("Responses · 自动接续当前会话中兼容的上一轮结果")} value={apiMode} disabled={generating || !!runningJob} onValueChange={value=>setApiMode(value as ImageApiMode)}><option value="images">Image</option><option value="responses">Responses</option></OptionSelect></div>
              <button className="composer-send" aria-label={tr("生成图片")} title={tr("生成图片（Ctrl+Enter）")} disabled={generating||!!runningJob||pasting||structuring||!draft.trim()||!!sizeError||!!formatError||!!frameError||!!(supportsImageControls&&compressible&&compressionError)||!!connection.error||!!referenceError} onClick={()=>void generate()}>{generating||runningJob||pasting?<LoaderCircle className="spin" />:<ArrowUp />}</button>
            </div>
          </div>
          {toolbarError && <p className="composer-model-error" role="alert">{toolbarError}</p>}
          {connection.error&&<p className="composer-model-error" role="alert">{tr(connection.error)}</p>}
        </div>
      </section>
    </div>
    {picking && <ReferencePicker studio={studio} hasResults={hasResults} onBranch={asset=>{setPicking(false);onBranch(asset);}} workspaceId={session.workspaceId} selectedIds={referenceIds} onChange={setReferenceIds} onImport={importReferences} onClose={()=>setPicking(false)}/>}
    {rollback && <SessionRollbackDialog studio={studio} sessionId={session.id} assetId={rollback.assetId} round={rollback.round}
      onClose={() => setRollback(null)}
      onRolledBack={() => { setRollback(null); requestAnimationFrame(() => textareaRef.current?.focus()); }}
    />}
  </>;
}
