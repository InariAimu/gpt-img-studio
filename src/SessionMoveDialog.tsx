import { tr, sessionDisplayTitle } from './i18n';
import { OptionSelect } from './OptionSelect';
import { useState } from 'react';
import { FolderInput, LoaderCircle } from 'lucide-react';
import { Modal } from './components';
import type { Studio } from './useStudio';

export default function SessionMoveDialog({studio,sessionId,onClose,onMoved}:{studio:Studio;sessionId:string;onClose:()=>void;onMoved:(sessionId:string,workspaceId:string)=>void}) {
  const [target,setTarget]=useState(''),[saving,setSaving]=useState(false);
  const session=studio.document.sessions.find(s=>s.id===sessionId);
  if(!session)return null;
  const workspace=studio.document.workspaces.find(w=>w.id===session.workspaceId);
  const destinations=studio.document.workspaces.filter(w=>w.id!==session.workspaceId);
  const images=studio.document.assets.filter(a=>a.sessionId===sessionId).length;
  const busy=studio.runningJobCount > 0||studio.document.sessions.some(s=>s.titleStatus==='pending');
  async function move(){if(!target||saving)return;setSaving(true);try{await studio.moveSession(sessionId,target);onMoved(sessionId,target);}catch(error){studio.report(error);}finally{setSaving(false);}}
  return <Modal title={tr("移动会话")} onClose={()=>{if(!saving)onClose();}}><form onSubmit={event=>{event.preventDefault();void move();}}><div className="modal-content"><div className="move-session-summary"><FolderInput/><div><strong>{sessionDisplayTitle(session)}</strong><span>{tr("{0} · {1} 张生成图片", workspace?.name, images)}</span></div></div><label className="field"><span className="field-label">{tr("目标工作区")}</span><OptionSelect aria-label={tr("目标工作区")} value={target} onValueChange={value=>setTarget(value)} disabled={saving} required><option value="" disabled>{tr("选择目标工作区")}</option>{destinations.map(w=><option key={w.id} value={w.id}>{w.name}</option>)}</OptionSelect></label><p className="move-session-description">{tr("生成图片、会话输入和历史记录一起移动。共享参考图在各工作区保留独立引用，并复用原图文件。")}</p>{!destinations.length&&<p className="option-error">{tr("请先创建另一个工作区。")}</p>}{busy&&<p className="option-error">{tr("后台任务完成后即可移动。")}</p>}</div><footer className="modal-footer"><button className="button secondary" type="button" disabled={saving} onClick={onClose}>{tr("取消")}</button><button className="button primary" type="submit" disabled={!target||saving||busy}>{saving?<LoaderCircle className="spin"/>:<FolderInput/>}{tr("移动会话")}</button></footer></form></Modal>;
}
