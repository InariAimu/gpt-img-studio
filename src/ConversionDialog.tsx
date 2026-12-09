import { tr } from './i18n';
import { useEffect, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { open, save } from '@tauri-apps/plugin-dialog';
import { join } from '@tauri-apps/api/path';
import { Check, Scan, ZoomIn } from 'lucide-react';
import { Modal } from './components';
import { AssetFileInfo, fileSize } from './AssetFileInfo';
import type { Asset } from './types';
import type { Studio } from './useStudio';

type Format = 'webp' | 'jpeg';
type Quality = 60 | 75 | 85 | 90 | 95 | 'lossless';
type Info = { bytes: number; width: number; height: number; transparent: boolean; eightBit: boolean; usage: { sessions: string[]; copies: string[]; direct: boolean; otherFiles: boolean; token: string } };
type Preview = { key: string; url: string; bytes: number; path: string };
const levels: Quality[] = [60, 75, 85, 90, 95];

export default function ConversionDialog({selection,studio,onClose}: {selection:{assets:Asset[]; total:number}; studio:Studio; onClose:()=>void}) {
  const [entries,setEntries] = useState<{asset:Asset; info:Info}[]>([]);
  const [inspectionErrors,setInspectionErrors] = useState<string[]>([]);
  const [progress,setProgress] = useState('');
  const [finished,setFinished] = useState(false);
  const asset = entries[0]?.asset ?? selection.assets[0];
  const info = entries[0]?.info;
  const batch = selection.total > 1;
  const transparent = entries.some(entry=>entry.info.transparent);
  const [format,setFormat] = useState<Format>('webp');
  const [quality,setQuality] = useState<Quality>(85);
  const [flatten,setFlatten] = useState(false);
  const [color,setColor] = useState('#ffffff');
  const [mode,setMode] = useState<'export'|'replace'>('export');
  const [updateRefs,setUpdateRefs] = useState(false);
  const [original,setOriginal] = useState(false);
  const [zoom,setZoom] = useState(false);
  const [preview,setPreview] = useState<Preview>();
  const [estimates,setEstimates] = useState<{key:string; values:Record<string,number>}>();
  const [error,setError] = useState('');
  const [estimateError,setEstimateError] = useState('');
  const [saving,setSaving] = useState(false);
  const sourcePath=asset.path, assetId=asset.id;
  const matte = transparent && format==='jpeg' && flatten ? color : null;
  const background = matte ? [1,3,5].map(i => parseInt(matte.slice(i,i+2),16)) : null;
  const groupKey = JSON.stringify([sourcePath,format,matte]);
  const variantKey = JSON.stringify([groupKey,quality]);
  const variant = {format,quality:quality==='lossless'?null:quality,background};
  const current = preview?.key===variantKey ? preview : undefined;

  useEffect(() => {
    let live=true;
    async function inspect() {
      await studio.flushSessionEditors();
      const inspected=[];
      const problems=[];
      for(const item of selection.assets) {
        if(!live)return;
        try {
          const info=await invoke<Info>('inspect_conversion',{assetId:item.id,sourcePath:item.path});
          inspected.push({asset:item,info});
        } catch(e) {problems.push(tr("{0}：{1}", item.title, tr(String(e))));}
      }
      if(live){setEntries(inspected);setInspectionErrors(problems);}
    }
    void inspect().catch(e=>{if(live)setError(String(e));});
    return () => {live=false;};
  },[selection,studio.flushSessionEditors]);

  useEffect(() => {
    if (!info) return;
    let live=true;
    setEstimateError('');
    const timer=window.setTimeout(() => {
      void invoke<Record<string,number>>('conversion_estimates',{assetId,sourcePath,format,background})
        .then(values=>{if(live)setEstimates({key:groupKey,values});})
        .catch(e=>{if(live)setEstimateError(String(e));});
    },180);
    return () => {live=false;window.clearTimeout(timer);};
  },[assetId,info,groupKey]);

  useEffect(() => {
    if (!info) return;
    let live=true, url='';
    setError('');
    const timer=window.setTimeout(async () => {
      try {
        const data=await invoke<ArrayBuffer>('conversion_preview',{assetId,sourcePath,variant});
        if (!live) return;
        const digest=await crypto.subtle.digest('SHA-256',data);
        if (!live) return;
        const hash=Array.from(new Uint8Array(digest),byte=>byte.toString(16).padStart(2,'0')).join('');
        url=URL.createObjectURL(new Blob([data],{type:'image/'+format}));
        setPreview({key:variantKey,url,bytes:data.byteLength,path:'assets/'+hash+(format==='jpeg'?'.jpg':'.webp')});
      } catch(e) {if(live)setError(String(e));}
    },80);
    return () => {live=false;window.clearTimeout(timer);if(url)URL.revokeObjectURL(url);};
  },[assetId,info,variantKey]);

  function chooseFormat(next:Format) {
    setFormat(next);
    if(next==='jpeg' && quality==='lossless')setQuality(85);
  }
  const knownRefs=entries.some(({info})=>info.usage.direct || info.usage.copies.length>0);
  const keepSource=info && (info.usage.otherFiles || (knownRefs && !updateRefs));
  const alreadySaved=current && studio.document.assets.some(a=>a.path===current.path);
  const net=info && current ? (keepSource?0:info.bytes)-(alreadySaved?0:current.bytes) : undefined;
  async function submit() {
    if (!current || !info || saving || finished) return;
    setSaving(true);setError('');
    try {
      const ext=format==='jpeg'?'jpg':'webp';
      let filenames: string[] = [];
      let output:string|null=null;
      if(mode==='export'){
        filenames=await studio.exportFilenames(entries.map(entry=>entry.asset),ext);
        output=batch ? await open({directory:true,multiple:false,title:tr("选择转换副本保存目录")})
          : await save({title:tr("另存转换副本"),defaultPath:filenames[0],filters:[{name:format.toUpperCase(),extensions:[ext]}]});
        if(!output)return;
      }
      let completed=0;
      const failures=[];
      for(const [index,{asset:item,info:source}] of entries.entries()){
        if(batch)setProgress(tr("正在转换 {0} / {1}", index+1, entries.length));
        const args={assetId:item.id,sourcePath:item.path,variant,token:source.usage.token,updateReferences:mode==='replace' && updateRefs};
        try {
          if(output){
            const destination=batch ? await join(output,filenames[index]) : output;
            await invoke('save_conversion',{...args,destination,noOverwrite:batch});
          } else {
            await studio.replaceConverted(args);
          }
          completed++;
        } catch(e){failures.push(tr("{0}：{1}", item.title, tr(String(e))));}
      }
      if(failures.length || inspectionErrors.length){
        setError(failures.join('\n'));
        if(batch){setFinished(true);setProgress(tr("已完成 {0} / {1} 张", completed, selection.total));}
      } else {
        studio.notify(batch ? tr("已转换 {0} 张，跳过 {1} 张", completed, selection.total-completed) : mode==='export'?tr("转换副本已保存"):tr("图库文件已压缩"));
        onClose();
      }
    } catch(e) {setError(String(e));} finally {setSaving(false);}
  }
  const visibleLevels=format==='webp' && info && entries.every(entry=>entry.info.eightBit) ? [...levels,'lossless' as const] : levels;
  const ratio=typeof devicePixelRatio==='number'?devicePixelRatio:1;
  return <Modal title={tr("转换格式")} className="conversion-dialog" onClose={()=>{if(!saving)onClose();}}>
    {batch && <p className="batch-conversion-summary">{tr("会话共 {0} 张 · {1}。预览和大小估算仅显示当前样图。", selection.total, info || inspectionErrors.length ? tr("可转换 {0} 张", entries.length):tr("正在检查图片…"))}</p>}
    <div className="conversion-layout">
      <section className="conversion-preview">
        <div className="conversion-preview-bar"><div className="segment" role="group" aria-label={tr("对照预览")}>
          <button aria-pressed={original} onClick={()=>setOriginal(true)}>{tr("原图")}</button>
          <button aria-pressed={!original} onClick={()=>setOriginal(false)}>{tr("转换后")}</button>
        </div><button className="button ghost small" aria-pressed={zoom} onClick={()=>setZoom(!zoom)}>{zoom?<Scan/>:<ZoomIn/>}{zoom?tr("适应窗口"):'1:1'}</button></div>
        <div className={'conversion-canvas image-checkerboard'+(zoom?' zoomed':'')}>
          {original || current ? <img className="image-checkerboard" data-loaded={!!info?.transparent && (original || format==='webp')} alt={original?tr("原图预览"):tr("转换后预览")} src={original?studio.imageUrl(asset):current?.url}
            style={zoom?{width:(info?.width??asset.width)/ratio}:undefined}/> : <span role="status">{error?tr("预览不可用"):tr("正在生成预览…")}</span>}
        </div>
        <div className="conversion-source"><strong title={asset.title}>{asset.title}</strong><span>{info?.width??asset.width} × {info?.height??asset.height} · <AssetFileInfo asset={asset}/></span></div>
      </section>
      <fieldset className="conversion-settings" disabled={saving||finished||!info}>
        <legend className="sr-only">{tr("转换选项")}</legend>
        <div className="field"><span className="field-label">{tr("输出格式")}</span><div className="segment">
          <button aria-pressed={format==='webp'} onClick={()=>chooseFormat('webp')}>WebP</button>
          {info && (!transparent||flatten) && <button aria-pressed={format==='jpeg'} onClick={()=>chooseFormat('jpeg')}>JPEG</button>}
        </div></div>
        {transparent && <div><label className="conversion-check"><input type="checkbox" checked={flatten} onChange={e=>{setFlatten(e.target.checked);if(!e.target.checked)chooseFormat('webp');}}/>{tr("合成底色以启用 JPEG")}</label>
          {flatten && <label className="conversion-check">{tr("JPEG 底色")} <input type="color" aria-label={tr("JPEG 底色")} value={color} onChange={e=>setColor(e.target.value)}/></label>}</div>}
        <div><span className="field-label">{tr("质量与预计大小")}</span><div className="conversion-levels" role="group" aria-label={tr("压缩质量")}>
          {visibleLevels.map(q=>{
            const size=q===quality && current?current.bytes:estimates?.key===groupKey?estimates.values[q]:undefined;
            return <button key={q} aria-pressed={quality===q} onClick={()=>setQuality(q)}><span>{q==='lossless'?tr("无损"):'Q'+q}{quality===q&&<Check size={13}/>}</span><small>{size!==undefined?fileSize(size):'…'}</small></button>;
          })}
        </div>{estimateError && <small role="status">{tr(estimateError)}</small>}</div>
        <div className="field"><span className="field-label">{tr("保存方式")}</span>
          <label className="conversion-check"><input type="radio" name="conversion-mode" checked={mode==='export'} onChange={()=>setMode('export')}/>{tr("另存为副本")}</label>
          <label className="conversion-check"><input type="radio" name="conversion-mode" checked={mode==='replace'} onChange={()=>{setMode('replace');setUpdateRefs(true);}}/>{tr("压缩图库文件")}</label>
        </div>
        {mode==='replace' && info && <>
          {knownRefs && <div className="conversion-ref-option"><label className="conversion-check"><input type="checkbox" checked={updateRefs} onChange={e=>setUpdateRefs(e.target.checked)}/>{tr("同时更新参考图")}</label>
            <p>{batch?tr("部分图片用作参考素材。"):info.usage.sessions.length?tr("{0} 个会话使用此图。", info.usage.sessions.length):tr("此图用作参考素材。")}{updateRefs?tr("相关引用将使用转换后的图片。"):tr("已有引用继续使用原件。")}</p></div>}
          <p className="conversion-note">{batch?tr("逐张压缩，仅替换变小的文件。仍被使用的原件会保留，其余旧原件移入系统回收站。"):<>{keepSource?tr("原件仍被使用，将保留。"):tr("替换完成后，旧原件将移入系统回收站。")}{net!==undefined && tr(" 预计图库原图{0} {1}。", net>=0?tr("减少"):tr("增加"), fileSize(Math.abs(net)))}</>}</p>
        </>}
      </fieldset>
    </div>
    {(error || inspectionErrors.length>0) && <p className="conversion-error" role="alert">{[...inspectionErrors,tr(error)].filter(Boolean).join('\n')}</p>}
    <footer className="modal-footer"><span className="muted">{info && current && `${fileSize(info.bytes)} → ${fileSize(current.bytes)}（${current.bytes<=info.bytes?tr("减少"):tr("增加")} ${Math.abs(100-current.bytes/info.bytes*100).toFixed(1)}%）`}</span>
      {progress && <span role="status">{progress}</span>}
      <button className="button secondary" disabled={saving} onClick={onClose}>{finished?tr("关闭"):tr("取消")}</button>
      <button className="button primary" disabled={finished||saving||!current||!info||(!batch&&mode==='replace'&&current.bytes>=info.bytes)} onClick={()=>void submit()}>{saving?tr("正在保存…"):batch?(mode==='export'?tr("批量另存为…"):tr("批量压缩图库文件")):mode==='export'?tr("另存为…"):tr("压缩图库文件")}</button></footer>
  </Modal>;
}
