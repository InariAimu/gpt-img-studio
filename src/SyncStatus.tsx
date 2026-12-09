import { tr, getLocale } from './i18n';
import { useEffect, useRef, useState } from 'react';
import { ChevronDown, CircleAlert, Cloud, CloudCheck, LoaderCircle, RefreshCw, Settings2 } from 'lucide-react';
import { desktop, type Studio } from './useStudio';

export default function SyncStatus({studio,onSettings}:{studio:Studio;onSettings:()=>void}) {
  const [open,setOpen]=useState(false);
  const root=useRef<HTMLDivElement>(null);
  const trigger=useRef<HTMLButtonElement>(null);
  const view=studio.sync;
  const busy=studio.syncBusy||!!view?.status.running;
  const paused=!!view?.status.pausedForGallery;
  const configured=!!view?.config.url&&!!view.hasToken;
  const issue=!!view?.status.error||!!view?.conflicts.length;
  const label=busy?tr("正在同步"):paused?tr("导入中 · 同步暂停"):!desktop?tr("同步预览"):!view?tr("读取同步状态"):!configured?tr("未配置同步"):view.conflicts.length?tr("{0} 项冲突", view.conflicts.length):view.status.error?tr("同步失败"):view.pending?tr("{0} 条待同步", view.pending):view.status.lastSuccess?tr("已同步"):tr("等待同步");
  const Icon=busy?LoaderCircle:issue?CircleAlert:view?.status.lastSuccess&&!view.pending?CloudCheck:Cloud;
  useEffect(()=>{
    if(!open)return;
    const close=(e:PointerEvent)=>{if(!root.current?.contains(e.target as Node))setOpen(false);};
    const escape=(e:KeyboardEvent)=>{if(e.key==='Escape'){setOpen(false);trigger.current?.focus();}};
    document.addEventListener('pointerdown',close);document.addEventListener('keydown',escape);
    return()=>{document.removeEventListener('pointerdown',close);document.removeEventListener('keydown',escape);};
  },[open]);
  async function synchronize(){try{await studio.syncNow();}catch(error){studio.report(error);}}
  return <div className="titlebar-sync" ref={root}>
    <button ref={trigger} className={`sync-indicator ${issue?'has-error':''}`} aria-label={tr("同步状态：{0}", label)} aria-expanded={open} aria-controls="titlebar-sync-panel" onClick={()=>{setOpen(!open);if(!open)void studio.refreshSync().catch(studio.report);}}>
      <Icon className={busy?'spin':''}/><span>{label}</span><ChevronDown className="sync-chevron"/>
    </button>
    <button className="sync-now" aria-label={tr("立即同步")} title={tr("立即同步")} disabled={!desktop||!configured||busy||paused} onClick={()=>void synchronize()}><RefreshCw className={busy?'spin':''}/></button>
    {open&&<section className="sync-popover" id="titlebar-sync-panel" aria-label={tr("多设备同步状态")}>
      <div className="sync-popover-heading"><strong>{tr("多设备同步")}</strong><span>{view?.config.enabled?tr("每 300 秒"):tr("手动同步")}</span></div>
      <p className="sync-server">{view?.config.url||tr("配置连接后，可在其他电脑接续创作")}</p>
      <p role="status">{paused?tr("图库导入期间暂停同步，任务结束后恢复定时同步。"):busy?tr("正在同步创作记录与图片…"):view?.status.lastSuccess?tr("最近成功：{0}", new Date(view.status.lastSuccess).toLocaleTimeString(getLocale())):tr("尚未完成同步")}</p>
      {configured&&<p>{tr("待上传 {0} 条记录{1}", view?.pending??0, view?.status.lastSuccess?tr(" · 上传 {0} 张 / 下载 {1} 张", view.status.uploaded, view.status.downloaded):'')}</p>}
      {!!view?.conflicts.length&&<p className="sync-problem">{tr("有 {0} 项冲突，请在同步设置中处理。", view.conflicts.length)}</p>}
      {view?.status.error&&<p className="sync-problem" role="alert">{tr(view.status.error)}</p>}
      <div className="sync-popover-actions"><button className="button secondary small" onClick={()=>{setOpen(false);onSettings();}}><Settings2/>{tr("同步设置")}</button><button className="button primary small" disabled={!desktop||!configured||busy||paused} onClick={()=>void synchronize()}>{busy?<LoaderCircle className="spin"/>:<RefreshCw/>}{tr("立即同步")}</button></div>
    </section>}
  </div>;
}
