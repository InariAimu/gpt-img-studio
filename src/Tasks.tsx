import { useEffect, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import type { GalleryTask, Job } from './types';
import { ArrowUpRight, CircleAlert, CircleCheck, ImagePlus, ListChecks, LoaderCircle, RefreshCw, Upload, X } from 'lucide-react';
import { Empty, timeLabel } from './components';
import ErrorDetails from './ErrorDetails';
import GenerationElapsed, { preparingGeneratedImage } from './GenerationElapsed';
import { OptionSelect } from './OptionSelect';
import { desktop, type Studio } from './useStudio';
export type TaskTab='all'|'generation'|'gallery';
type TaskRow = {kind: 'generation'; job: Job} | {kind: 'gallery'; task: GalleryTask};
type TaskPage = {page: number; total: number; pageSize: number; rows: TaskRow[]};
const emptyPage: TaskPage = {page: 1, total: 0, pageSize: 20, rows: []};
const stages:Record<string,string>={queued:'等待执行',checking:'检查重复图片',labeling:'正在读图生成标签',uploading:'正在上传原图',metadata:'正在写入附加信息',completed:'已完成'};
const statuses:Record<string,string>={queued:'排队中',running:'进行中',completed:'已完成',failed:'有失败项',interrupted:'已中断',cancelled:'已取消'};
export default function Tasks({studio,tab,onTab,onSession}:{studio:Studio;tab:TaskTab;onTab:(tab:TaskTab)=>void;onSession:(id:string)=>void}) {
  const generating=studio.runningJobCount;
  const importing=studio.galleryActivity.count;
  return <><header className="page-header"><div><h1>任务</h1></div><span className="subtle-badge">{generating+importing?`${generating+importing} 个任务进行中`:'没有进行中的任务'}</span></header>
    <div className="tasks-tabs filter-tabs" role="tablist" aria-label="任务类型">{([['all','全部'],['generation','图片生成'],['gallery','图库导入']] as const).map(([key,label])=><button key={key} role="tab" aria-selected={tab===key} className={tab===key?'selected':''} onClick={()=>onTab(key)}>{label}{key==='generation'&&generating>0?` ${generating}`:key==='gallery'&&importing>0?` ${importing}`:''}</button>)}</div>
    <TaskList key={tab} studio={studio} tab={tab} importing={importing} onSession={onSession}/>
  </>;
}

function TaskList({studio, tab, importing, onSession}: {studio: Studio; tab: TaskTab; importing: number; onSession: (id: string) => void}) {
  const [page, setPage] = useState(1);
  const [result, setResult] = useState<TaskPage | null>(desktop ? null : emptyPage);
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!desktop) return;
    let current = true;
    setError('');
    invoke<TaskPage>('task_page', {tab, pageNumber: page}).then(value => {
      if (!current) return;
      setResult(value);
      if (page !== value.page) setPage(value.page);
    }).catch(reason => { if (current) setError(String(reason)); });
    return () => { current = false; };
  }, [tab, page, studio.document.revision, studio.galleryActivity, attempt]);
  const total = result?.total ?? 0;
  const pageSize = result?.pageSize ?? emptyPage.pageSize;
  const pageCount = Math.max(1, Math.ceil(total / pageSize));
  const currentPage = page;
  const start = (page - 1) * pageSize;
  const loading = !result || result.page !== page;
  const visibleRows = result?.page === page ? result.rows : [];
  return <><div className="jobs-scroll" key={currentPage}>{importing>0&&tab!=='generation'&&<p className="task-queue-note">图库导入串行执行 · 多设备同步暂时暂停 · 可以继续生图</p>}{error ? <div role="alert"><p>任务读取失败：{error}</p><button className="button secondary small" onClick={() => setAttempt(n => n + 1)}>重试</button></div> : loading ? <p role="status">正在读取任务…</p> : !visibleRows.length?<Empty title="暂无任务" description="生成图片，或手动选择生成结果导入图库后，任务会出现在这里。" icon={<ListChecks/>}/>:<div className="job-list">{visibleRows.map(row=>{
      if(row.kind==='generation'){const j=row.job;const startedAt=studio.generationStartedAt(j);return <article className={`job-row ${j.status}`} key={`gen-${j.id}`}><div className="job-status-icon">{j.status==='running'?<LoaderCircle className="spin"/>:j.status==='completed'?<CircleCheck/>:<CircleAlert/>}</div><div className="job-content"><div className="job-heading"><strong>{j.prompt.slice(0,60)}</strong><span className="subtle-badge"><ImagePlus size={12}/>图片生成 · {preparingGeneratedImage(j,startedAt)?'加载图片':statuses[j.status]}<GenerationElapsed job={j} startedAt={startedAt}/></span></div><div className="job-subline">{timeLabel(j.createdAt)}<span>·</span>{studio.document.sessions.find(s=>s.id===j.sessionId)?.title||'创作会话'}{j.assetIds.length>0&&<span>{j.assetIds.length} 张图片已保存</span>}</div>{j.error&&<ErrorDetails error={j.error} />}{j.status==='running'&&<div className="indeterminate-track"><span/></div>}</div><button className="button secondary small" onClick={()=>onSession(j.sessionId)}>查看会话<ArrowUpRight/></button></article>;}
      const t=row.task;const active=['queued','running'].includes(t.status);const complete=t.items.filter(i=>i.status==='completed').length;const failed=t.items.filter(i=>i.status==='failed').length;
      return <article className={`gallery-task ${t.status}`} key={`gallery-${t.id}`}><div className="job-row"><div className="job-status-icon">{active?<LoaderCircle className="spin"/>:complete===t.items.length?<CircleCheck/>:<CircleAlert/>}</div><div className="job-content"><div className="job-heading"><strong>{t.items.length===1?t.items[0].title:`导入 ${t.items.length} 张图片到图库`}</strong><span className="subtle-badge"><Upload size={12}/>图库导入 · {statuses[t.status]}</span></div><div className="job-subline">{timeLabel(t.createdAt)}<span>·</span><span>完成 {complete} / {t.items.length}{failed?` · 失败 ${failed}`:''}</span><span>·</span><span>{t.model}</span></div><progress className="import-progress" value={t.items.filter(i=>!['queued','running'].includes(i.status)).length} max={t.items.length}/></div>{(active||complete!==t.items.length)&&<button className="button secondary small" onClick={()=>void studio.controlGalleryImport(t.id,active?'cancel':'retry').catch(studio.report)}>{active?<X/>:<RefreshCw/>}{active?'取消剩余':t.status==='interrupted'?'继续':t.status==='failed'?'重试失败项':'继续'}</button>}</div>
        <details className="import-task-details" open={active||t.status==='failed'||undefined}><summary>图片明细<span>{t.destination}</span></summary><div>{t.items.map(i=>{const asset=studio.document.assets.find(a=>a.id===i.assetId);return <div className="import-task-item" key={i.assetId}>{asset&&<img src={studio.imageUrl(asset,true)} alt=""/>}<div><strong>{i.title}</strong><p>{i.status==='running'?stages[i.stage]||'处理中':statuses[i.status]}{i.existing&&i.status==='completed'?' · 已关联图库已有图片':''}{i.label?` · ${i.label.tags.length} 个标签 · ${i.label.safety}`:''}</p>{i.error&&<ErrorDetails error={i.error} />}{i.label&&<p className="import-tag-preview" title={i.label.tags.join(', ')}>{i.label.tags.join(' · ')}</p>}</div>{i.postUrl&&<button className="button ghost small" onClick={()=>void studio.openGalleryPost(i.postUrl!).catch(studio.report)}>查看图库<ArrowUpRight/></button>}</div>;})}</div></details>
      </article>;
    })}</div>}</div>
    {pageCount > 1 && <nav className="task-pagination" aria-label="任务分页">
      <span aria-live="polite">{loading ? '正在读取…' : `${start + 1}–${start + visibleRows.length}`} / 共 {total} 个任务</span>
      <button className="button secondary small" disabled={currentPage === 1} onClick={() => setPage(currentPage - 1)}>上一页</button>
      <OptionSelect aria-label="跳转到任务页" value={currentPage} onValueChange={value => setPage(Number(value))}>
        {Array.from({length:pageCount}, (_, index) => <option key={index + 1} value={index + 1}>第 {index + 1} / {pageCount} 页</option>)}
      </OptionSelect>
      <button className="button secondary small" disabled={currentPage === pageCount} onClick={() => setPage(currentPage + 1)}>下一页</button>
    </nav>}
  </>;
}
