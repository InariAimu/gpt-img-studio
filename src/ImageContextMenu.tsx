import { tr } from './i18n';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { invoke } from '@tauri-apps/api/core';
import { Copy, Download, FileImage, FolderOpen } from 'lucide-react';
import { assetStackKey } from './assetStacks';
import type { Asset } from './types';
import type { Studio } from './useStudio';

type Target = { image: HTMLImageElement; asset: Asset; members: Asset[]; x: number; y: number };

function hitsImage(image: HTMLImageElement, x: number, y: number) {
  if (!image.complete || !image.naturalWidth) return false;
  if (getComputedStyle(image).objectFit !== 'contain') return true;
  const rect=image.getBoundingClientRect();
  const scale=Math.min(rect.width/image.naturalWidth,rect.height/image.naturalHeight);
  return Math.abs(x-rect.left-rect.width/2)<=image.naturalWidth*scale/2
    && Math.abs(y-rect.top-rect.height/2)<=image.naturalHeight*scale/2;
}

export default function ImageContextMenu({studio}: {studio: Studio}) {
  const [target,setTarget] = useState<Target | null>(null);
  const [checked,setChecked] = useState<{target: Target; assets: Asset[]; error?: string}>();
  const menu = useRef<HTMLDivElement>(null);
  const assets = studio.document.assets;
  useEffect(() => {
    function show(event: MouseEvent) {
      event.preventDefault();
      const el = event.target;
      const keyboard = event.clientX === 0 && event.clientY === 0;
      const image = el instanceof HTMLImageElement ? el
        : keyboard && el instanceof HTMLButtonElement ? el.querySelector<HTMLImageElement>('img[data-image-id]') : null;
      const asset = image?.dataset.imageId && assets.find(a=>a.id===image.dataset.imageId);
      if (!image || !asset || (!keyboard && !hitsImage(image,event.clientX,event.clientY))) { setTarget(null); return; }
      const key = assetStackKey(asset);
      const members = image.closest('[data-image-stacks]') && key.startsWith('session:')
        ? [asset,...assets.filter(a=>a.id!==asset.id && assetStackKey(a)===key)] : [asset];
      const rect = image.getBoundingClientRect();
      setTarget({image,asset,members,x:keyboard?rect.left:event.clientX,y:keyboard?rect.top:event.clientY});
    }
    document.addEventListener('contextmenu',show,true);
    return () => document.removeEventListener('contextmenu',show,true);
  },[assets]);
  useEffect(() => {
    if (!target) return;
    let live=true;
    const ids=target.members.filter(a=>!a.demo && ['image/png','image/jpeg','image/webp'].includes(a.mime)).map(a=>a.id);
    if (ids.length) void invoke<string[]>('convertible_assets',{assetIds:ids}).then(ids=>{
      const allowed=new Set(ids);
      if(live)setChecked({target,assets:target.members.filter(a=>allowed.has(a.id))});
    }).catch(e=>{if(live)setChecked({target,assets:[],error:String(e)});});
    return ()=>{live=false;};
  },[target]);
  useLayoutEffect(()=>{
    if(!target || !menu.current)return;
    const panel=menu.current;
    panel.showPopover?.();
    panel.style.left=Math.max(0,Math.min(target.x,innerWidth-panel.offsetWidth))+'px';
    panel.style.top=Math.max(0,Math.min(target.y,innerHeight-panel.offsetHeight))+'px';
    panel.querySelector('button')?.focus({preventScroll:true});
    const dismiss=()=>setTarget(null);
    const outside=(e:PointerEvent)=>{if(!panel.contains(e.target as Node))dismiss();};
    document.addEventListener('pointerdown',outside,true);
    document.addEventListener('scroll',dismiss,true);
    window.addEventListener('blur',dismiss);
    window.addEventListener('resize',dismiss);
    return ()=>{
      panel.hidePopover?.();
      document.removeEventListener('pointerdown',outside,true);
      document.removeEventListener('scroll',dismiss,true);
      window.removeEventListener('blur',dismiss);
      window.removeEventListener('resize',dismiss);
    };
  },[target]);
  if(!target)return null;
  const {image,asset,members}=target;
  const available=checked?.target===target?checked:undefined;
  function run(action:()=>Promise<void> | void) {
    setTarget(null);
    try {void Promise.resolve(action()).catch(studio.report);} catch(e){studio.report(e);}
  }
  async function copy() {
    const png=invoke<ArrayBuffer>('clipboard_png',{assetId:asset.id}).then(bytes=>new Blob([bytes],{type:'image/png'}));
    await navigator.clipboard.write([new ClipboardItem({'image/png':png})]);
    studio.notify(tr("图片已复制"));
  }
  const manager=/Mac/i.test(navigator.platform)?'Finder':/Win/i.test(navigator.platform)?'Explorer':tr("文件管理器");
  return createPortal(<div ref={menu} popover="manual" className="image-context-menu" role="menu" aria-label={tr("图片操作")}
    onKeyDown={event=>{
      event.stopPropagation();
      if(event.key==='Escape'||event.key==='Tab'){event.preventDefault();setTarget(null);image.closest('button')?.focus({preventScroll:true});return;}
      if(!['ArrowDown','ArrowUp','Home','End'].includes(event.key))return;
      event.preventDefault();
      const buttons=Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('button:enabled'));
      const i=buttons.indexOf(document.activeElement as HTMLButtonElement);
      const next=event.key==='Home'?0:event.key==='End'?buttons.length-1:i+(event.key==='ArrowDown'?1:-1);
      buttons[(next+buttons.length)%buttons.length]?.focus();
    }}>
    <button role="menuitem" onClick={()=>run(copy)}><Copy/>{tr("复制图片")}</button>
    <button role="menuitem" onClick={()=>run(()=>studio.exportImage(asset))}><Download/>{tr("保存到本地…")}</button>
    <button role="menuitem" disabled={asset.demo} onClick={()=>run(()=>invoke('reveal_asset',{assetId:asset.id}))}><FolderOpen/>{tr("在 {0} 中显示", manager)}</button>
    <button role="menuitem" disabled={!available?.assets.length} title={available?.error && tr(available.error)} onClick={()=>run(()=>{
      if(available?.assets.length)studio.setConversion({assets:available.assets,total:members.length});
    })}><FileImage/>{members.length>1?tr("转换会话图片格式…"):tr("转换格式…")}</button>
  </div>,image.closest('dialog') || document.fullscreenElement || document.body);
}
