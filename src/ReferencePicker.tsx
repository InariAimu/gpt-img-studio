import { tr, assetModelLabel, sessionDisplayTitle } from './i18n';
import { useEffect, useRef, useState, type Dispatch, type KeyboardEvent, type SetStateAction } from 'react';
import { Check, LoaderCircle, Plus, Search, X } from 'lucide-react';
import { referenceNeedsNewSession } from './generationInputs';
import { Empty, Modal } from './components';
import { desktop, type Studio } from './useStudio';
import { invoke } from '@tauri-apps/api/core';
import { selectSketchReference, sketchUrl } from './sketch/library';
import type { Asset, SketchRecord } from './types';
import './sketch/sketch.css';

type ImageTab = 'global' | 'workspace' | 'generated';
type PickerTab = ImageTab | 'sketch';
const tabs: {id:PickerTab;label:string}[] = [{id:'global',label:'全局参考图'},{id:'workspace',label:'工作区参考图'},{id:'generated',label:'生成图片'},{id:'sketch',label:'草图'}];

export default function ReferencePicker({studio,workspaceId,hasResults,onBranch,selectedIds,onChange,onImport,onClose}:{studio:Studio;hasResults:boolean;onBranch:(asset:Asset)=>void;workspaceId:string;selectedIds:string[];onChange:Dispatch<SetStateAction<string[]>>;onImport:()=>Promise<void>;onClose:()=>void}) {
  const [tab,setTab]=useState<PickerTab>('global');
  const [query,setQuery]=useState('');
  const [importing,setImporting]=useState(false);
  const [preparing,setPreparing]=useState('');
  const selectedRef=useRef(selectedIds);selectedRef.current=selectedIds;
  const scrollRef=useRef<HTMLDivElement>(null);
  const assets=studio.document.assets.filter(asset=>!asset.demo&&(!asset.sketchSnapshot||asset.isReference||asset.sketchPromotedAt));
  const references=assets.filter(asset=>asset.isReference||asset.referenceOnly||asset.model==='本地导入'||!asset.sessionId);
  const referenceIds=new Set(references.map(asset=>asset.id));
  const sessions=new Map(studio.document.sessions.map(session=>[session.id,session]));
  const workspaces=new Map(studio.document.workspaces.map(workspace=>[workspace.id,workspace]));
  const workspaceSessions=new Set(studio.document.sessions.filter(session=>session.workspaceId===workspaceId).map(session=>session.id));
  const [historyReferences,setHistoryReferences]=useState<string[]>([]);
  useEffect(()=>{
    if(!desktop)return;
    let current=true;
    const sessionIds=studio.document.sessions.filter(session=>session.workspaceId===workspaceId).map(session=>session.id);
    void invoke<string[]>('job_reference_ids',{sessionIds}).then(ids=>{if(current)setHistoryReferences(ids);})
      .catch(error=>{if(current)studio.report(error);});
    return ()=>{current=false;};
  },[workspaceId,studio.document.sessions,studio.document.revision,studio.report]);
  const usedInWorkspace=new Set([...selectedIds,...historyReferences]);
  for(const record of [...studio.document.sessions.filter(session=>workspaceSessions.has(session.id)),...assets.filter(asset=>asset.workspaceId===workspaceId||workspaceSessions.has(asset.sessionId)),...studio.document.jobs.filter(job=>workspaceSessions.has(job.sessionId))]) {
    for(const id of record.referenceIds??[])usedInWorkspace.add(id);
    if('parentAssetId' in record&&record.parentAssetId)usedInWorkspace.add(record.parentAssetId);
  }
  const global=references.filter(asset=>asset.isReference||!asset.workspaceId);
  const globalIds=new Set(global.map(asset=>asset.id));
  const groups={global,workspace:references.filter(asset=>!globalIds.has(asset.id)&&(asset.workspaceId===workspaceId||usedInWorkspace.has(asset.id))),generated:assets.filter(asset=>!referenceIds.has(asset.id))};
  const words=query.trim().toLocaleLowerCase().split(/\s+/u).filter(Boolean);
  const filtered=Object.fromEntries((['global','workspace','generated'] as ImageTab[]).map(id=>[id,groups[id].filter(asset=>{
    const session=sessions.get(asset.sessionId||asset.sourceSessionId||'');
    const searchable=[asset.title,asset.path.split(/[\\/]/u).at(-1),asset.originalPrompt,asset.submittedPrompt,asset.revisedPrompt,asset.model,assetModelLabel(asset),session?.title,session && sessionDisplayTitle(session),workspaces.get(asset.workspaceId)?.name].filter(Boolean).join(' ').toLocaleLowerCase();
    return words.every(word=>searchable.includes(word));
  })])) as typeof groups;
  const sketches=(studio.document.sketches??[]).filter(s=>!s.trashedAt).sort((a,b)=>b.updatedAt.localeCompare(a.updatedAt));
  const matchingSketches=sketches.filter(s=>words.every(word=>s.name.toLocaleLowerCase().includes(word)));
  const sketchAsset=(item:SketchRecord)=>studio.document.assets.find(a=>a.sketchId===item.id&&a.sketchRevision===item.documentPath&&selectedIds.includes(a.id));
  async function pickSketch(item:SketchRecord){
    const selected=sketchAsset(item);if(selected){onChange(ids=>ids.filter(id=>id!==selected.id));return;}
    if(preparing||selectedRef.current.length>=8)return;
    setPreparing(item.id);
    try{const id=await selectSketchReference(studio,item);onChange(ids=>ids.includes(id)||ids.length>=8?ids:[...ids,id]);}catch(e){studio.report(e);}finally{setPreparing('');}
  }
  useEffect(()=>{scrollRef.current?.scrollTo({top:0});},[tab,query]);
  function navigateTabs(event:KeyboardEvent<HTMLButtonElement>){
    if(!['ArrowLeft','ArrowRight','Home','End'].includes(event.key))return;
    event.preventDefault();
    const current=tabs.findIndex(item=>item.id===tab);
    const next=event.key==='Home'?0:event.key==='End'?tabs.length-1:(current+(event.key==='ArrowRight'?1:-1)+tabs.length)%tabs.length;
    setTab(tabs[next].id);
    event.currentTarget.parentElement?.querySelectorAll<HTMLButtonElement>('[role="tab"]')[next]?.focus();
  }
  async function importImages(){
    setImporting(true);
    try{await onImport();setQuery('');setTab('workspace');scrollRef.current?.scrollTo({top:0});}finally{setImporting(false);}
  }
  return <Modal title={tr("选择参考图")} onClose={onClose} className="reference-picker">
    <div className="picker-topline"><div className="segment picker-tabs" role="tablist" aria-label={tr("图片来源")}>{tabs.map(item=><button key={item.id} id={`picker-tab-${item.id}`} role="tab" aria-selected={tab===item.id} aria-controls="reference-picker-panel" tabIndex={tab===item.id?0:-1} onKeyDown={navigateTabs} onClick={()=>setTab(item.id)}>{tr(item.label)}<span className="picker-tab-count">{item.id==='sketch'?(words.length?`${matchingSketches.length} / ${sketches.length}`:sketches.length):words.length?`${filtered[item.id].length} / ${groups[item.id].length}`:groups[item.id].length}</span></button>)}</div><button className="button secondary" disabled={importing} onClick={()=>void importImages()}>{importing?<LoaderCircle className="spin"/>:<Plus/>}{tr("导入图片")}</button></div>
    <div className="picker-search-row"><div className="search-input"><Search aria-hidden="true"/><input aria-label={tr("搜索参考图片")} placeholder={tab==='sketch'?tr("搜索草图名称…"):tr("搜索名称、Prompt、会话或模型…")} value={query} onChange={event=>setQuery(event.target.value)}/>{query&&<button className="icon-button" aria-label={tr("清空参考图搜索")} onClick={()=>setQuery('')}><X/></button>}</div><span className="picker-scope" title={tab==='workspace'?workspaces.get(workspaceId)?.name:undefined}>{tab==='workspace'?tr("当前工作区：{0}", workspaces.get(workspaceId)?.name||tr("工作区")):tab==='global'?tr("全局可用的参考素材"):tab==='sketch'?tr("全部可用草图"):tr("全部工作区的生成图片")}</span></div>
    <div className="picker-scroll" ref={scrollRef} id="reference-picker-panel" role="tabpanel" aria-labelledby={`picker-tab-${tab}`} tabIndex={0}>
      {tab==='sketch'?<><p className="sketch-picker-note">{tr("选择当前画面作为参考；提交生成时自动保存到参考图库。之后修改或删除草图，不影响这张参考图。")}</p>{matchingSketches.length?<div className="picker-grid">{matchingSketches.map(item=>{const selected=!!sketchAsset(item);return <button key={item.id} className={`picker-item ${selected?'picked':''}`} title={item.name} aria-label={tr("选择草图 {0}", item.name)} aria-pressed={selected} disabled={!!preparing||(!selected&&selectedIds.length>=8)} onClick={()=>void pickSketch(item)}><span className="sketch-picker-preview">{preparing===item.id?<LoaderCircle className="spin"/>:item.previewPath?<img src={sketchUrl(studio,item)} alt="" loading="lazy"/>:<span>{tr("选择时生成预览")}</span>}</span><span>{item.name}</span>{selected&&<span className="picked-check"><Check size={13}/></span>}</button>;})}</div>:<Empty title={words.length?tr("没有匹配的草图"):tr("还没有草图")} description={words.length?tr("换一个名称试试。"):tr("在左侧“草图”中新增构图，保存后即可在这里选择。")}/>}</>:filtered[tab].length?<div className="picker-grid">{filtered[tab].map(asset=>{
        const selected=selectedIds.includes(asset.id);
        if (!selected && hasResults && referenceNeedsNewSession(asset)) {
          return <button key={asset.id} className="picker-item" title={asset.apiMode ? tr("以这张 Image 成品为参考图，开始新会话") : tr("这张历史成品缺少 API 记录，可在新会话中用作参考图")} aria-label={tr("以此图新建：{0}", asset.title)} onClick={()=>onBranch(asset)}><img data-image-id={asset.id} src={studio.imageUrl(asset,true)} alt="" loading="lazy"/><span>{asset.title}</span><small>{tr("以此图新建 ↗")}</small></button>;
        }
        return <button key={asset.id} className={`picker-item ${selected?'picked':''}`} title={asset.title} aria-label={asset.title} aria-pressed={selected} disabled={!selected&&selectedIds.length>=8} onClick={()=>onChange(current=>current.includes(asset.id)?current.filter(id=>id!==asset.id):current.length<8?[...current,asset.id]:current)}><img data-image-id={asset.id} src={studio.imageUrl(asset,true)} alt="" loading="lazy"/><span>{asset.title}</span>{selected&&<span className="picked-check"><Check size={13}/></span>}</button>;
      })}</div>:<Empty title={words.length?tr("没有匹配的图片"):tab==='global'?tr("还没有全局参考图"):tab==='workspace'?tr("当前工作区还没有参考图"):tr("还没有生成图片")} description={words.length?tr("换个关键词，或清空搜索查看此页签的全部图片。"):tab==='global'?tr("在参考图库导入图片，或将已有作品加入全局参考图。"):tab==='workspace'?tr("在当前工作区导入或粘贴的参考素材会显示在这里。"):tr("生成后的作品会显示在这里，也可以选作参考图。")}/>}
    </div>
    <footer className="modal-footer"><span className="muted">{tr("已选 {0} / 8 张", selectedIds.length)}</span><button className="button primary" disabled={!!preparing} onClick={onClose}>{preparing?tr("正在准备草图…"):tr("完成选择")}</button></footer>
  </Modal>;
}
