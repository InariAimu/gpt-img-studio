import { useEffect, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { save } from '@tauri-apps/plugin-dialog';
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

export default function ConversionDialog({asset,studio,onClose}: {asset:Asset; studio:Studio; onClose:()=>void}) {
  const [info,setInfo] = useState<Info>();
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
  const matte = info?.transparent && format==='jpeg' && flatten ? color : null;
  const background = matte ? [1,3,5].map(i => parseInt(matte.slice(i,i+2),16)) : null;
  const groupKey = JSON.stringify([sourcePath,format,matte]);
  const variantKey = JSON.stringify([groupKey,quality]);
  const variant = {format,quality:quality==='lossless'?null:quality,background};
  const current = preview?.key===variantKey ? preview : undefined;

  useEffect(() => {
    let live=true;
    void studio.flushSessionEditors().then(() => invoke<Info>('inspect_conversion',{assetId,sourcePath}))
      .then(result => {if(live)setInfo(result);}).catch(e=>{if(live)setError(String(e));});
    return () => {live=false;};
  },[assetId,sourcePath,studio.flushSessionEditors]);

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
  const knownRefs=!!info && (info.usage.direct || info.usage.copies.length>0);
  const keepSource=info && (info.usage.otherFiles || (knownRefs && !updateRefs));
  const alreadySaved=current && studio.document.assets.some(a=>a.path===current.path);
  const net=info && current ? (keepSource?0:info.bytes)-(alreadySaved?0:current.bytes) : undefined;
  async function submit() {
    if (!current || !info || saving) return;
    setSaving(true);setError('');
    try {
      const args={assetId,sourcePath,variant,token:info.usage.token,updateReferences:mode==='replace' && knownRefs && updateRefs};
      if(mode==='export') {
        const ext=format==='jpeg'?'jpg':'webp';
        const name=asset.title.replace(/[<>:"/\\|?*\x00-\x1f]/g,'_').slice(0,80)||'image';
        const destination=await save({title:'另存转换副本',defaultPath:name+'.'+ext,filters:[{name:format.toUpperCase(),extensions:[ext]}]});
        if(!destination)return;
        await invoke('save_conversion',{...args,destination});
        studio.notify('转换副本已保存');
      } else {
        await studio.replaceConverted(args);
        studio.notify('图库文件已压缩');
      }
      onClose();
    } catch(e) {setError(String(e));} finally {setSaving(false);}
  }
  const visibleLevels=format==='webp' && info?.eightBit ? [...levels,'lossless' as const] : levels;
  const ratio=typeof devicePixelRatio==='number'?devicePixelRatio:1;
  return <Modal title="转换格式" className="conversion-dialog" onClose={()=>{if(!saving)onClose();}}>
    <div className="conversion-layout">
      <section className="conversion-preview">
        <div className="conversion-preview-bar"><div className="segment" role="group" aria-label="对照预览">
          <button aria-pressed={original} onClick={()=>setOriginal(true)}>原图</button>
          <button aria-pressed={!original} onClick={()=>setOriginal(false)}>转换后</button>
        </div><button className="button ghost small" aria-pressed={zoom} onClick={()=>setZoom(!zoom)}>{zoom?<Scan/>:<ZoomIn/>}{zoom?'适应窗口':'1:1'}</button></div>
        <div className={'conversion-canvas image-checkerboard'+(zoom?' zoomed':'')}>
          {original || current ? <img className="image-checkerboard" data-loaded={!!info?.transparent && (original || format==='webp')} alt={original?'原图预览':'转换后预览'} src={original?studio.imageUrl(asset):current?.url}
            style={zoom?{width:(info?.width??asset.width)/ratio}:undefined}/> : <span role="status">{error?'预览不可用':'正在生成预览…'}</span>}
        </div>
        <div className="conversion-source"><strong title={asset.title}>{asset.title}</strong><span>{info?.width??asset.width} × {info?.height??asset.height} · <AssetFileInfo asset={asset}/></span></div>
      </section>
      <fieldset className="conversion-settings" disabled={saving||!info}>
        <legend className="sr-only">转换选项</legend>
        <div className="field"><span className="field-label">输出格式</span><div className="segment">
          <button aria-pressed={format==='webp'} onClick={()=>chooseFormat('webp')}>WebP</button>
          {info && (!info.transparent||flatten) && <button aria-pressed={format==='jpeg'} onClick={()=>chooseFormat('jpeg')}>JPEG</button>}
        </div></div>
        {info?.transparent && <div><label className="conversion-check"><input type="checkbox" checked={flatten} onChange={e=>{setFlatten(e.target.checked);if(!e.target.checked)chooseFormat('webp');}}/>合成底色以启用 JPEG</label>
          {flatten && <label className="conversion-check">JPEG 底色 <input type="color" aria-label="JPEG 底色" value={color} onChange={e=>setColor(e.target.value)}/></label>}</div>}
        <div><span className="field-label">质量与预计大小</span><div className="conversion-levels" role="group" aria-label="压缩质量">
          {visibleLevels.map(q=>{
            const size=q===quality && current?current.bytes:estimates?.key===groupKey?estimates.values[q]:undefined;
            return <button key={q} aria-pressed={quality===q} onClick={()=>setQuality(q)}><span>{q==='lossless'?'无损':'Q'+q}{quality===q&&<Check size={13}/>}</span><small>{size!==undefined?fileSize(size):'…'}</small></button>;
          })}
        </div>{estimateError && <small role="status">{estimateError}</small>}</div>
        <div className="field"><span className="field-label">保存方式</span>
          <label className="conversion-check"><input type="radio" name="conversion-mode" checked={mode==='export'} onChange={()=>setMode('export')}/>另存为副本</label>
          <label className="conversion-check"><input type="radio" name="conversion-mode" checked={mode==='replace'} onChange={()=>{setMode('replace');setUpdateRefs(true);}}/>压缩图库文件</label>
        </div>
        {mode==='replace' && info && <>
          {knownRefs && <div className="conversion-ref-option"><label className="conversion-check"><input type="checkbox" checked={updateRefs} onChange={e=>setUpdateRefs(e.target.checked)}/>同时更新参考图</label>
            <p>{info.usage.sessions.length?`${info.usage.sessions.length} 个会话使用此图。`:'此图用作参考素材。'}{updateRefs?'相关引用将使用转换后的图片。':'已有引用继续使用原件。'}</p></div>}
          <p className="conversion-note">{keepSource?'原件仍被使用，将保留。':'替换完成后，旧原件将移入系统回收站。'}{net!==undefined && ` 预计图库原图${net>=0?'减少':'增加'} ${fileSize(Math.abs(net))}。`}</p>
        </>}
      </fieldset>
    </div>
    {error && <p className="conversion-error" role="alert">{error}</p>}
    <footer className="modal-footer"><span className="muted">{info && current && `${fileSize(info.bytes)} → ${fileSize(current.bytes)}（${current.bytes<=info.bytes?'减少':'增加'} ${Math.abs(100-current.bytes/info.bytes*100).toFixed(1)}%）`}</span>
      <button className="button secondary" disabled={saving} onClick={onClose}>取消</button>
      <button className="button primary" disabled={saving||!current||!info||(mode==='replace'&&current.bytes>=info.bytes)} onClick={()=>void submit()}>{saving?'正在保存…':mode==='export'?'另存为…':'压缩图库文件'}</button></footer>
  </Modal>;
}
