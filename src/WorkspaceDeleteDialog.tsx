import { tr } from './i18n';
import { useEffect, useRef, useState } from 'react';
import { LoaderCircle, RefreshCw, Trash2 } from 'lucide-react';
import { Modal } from './components';
import type { StudioDocument, WorkspaceDeletePreview } from './types';
import type { Studio } from './useStudio';

export default function WorkspaceDeleteDialog({studio, workspaceId, onClose, onDeleted}: {
  studio: Studio;
  workspaceId: string;
  onClose: () => void;
  onDeleted: (document: StudioDocument) => void;
}) {
  const [preview, setPreview] = useState<WorkspaceDeletePreview | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [name, setName] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const cancel = useRef<HTMLButtonElement>(null);
  const workspace = studio.document.workspaces.find(w => w.id === workspaceId);
  const {previewDeleteWorkspace} = studio;

  useEffect(() => {
    let active = true;
    previewDeleteWorkspace(workspaceId).then(
      result => { if (active) setPreview(result); },
      reason => { if (active) setError(String(reason)); }
    );
    return () => { active = false; };
  }, [workspaceId, previewDeleteWorkspace, attempt]);

  const canDelete = !!workspace && !!preview && !saving && (preview.sessionCount === 0 || name === workspace.name);

  async function remove() {
    if (!canDelete || !preview) return;
    setSaving(true);
    try {
      onDeleted(await studio.deleteWorkspace(workspaceId, preview.token));
    } catch (reason) {
      setError(String(reason));
      setPreview(null);
      setName('');
      setSaving(false);
    }
  }

  return <Modal title={tr("删除整个「{0}」工作区？", workspace?.name ?? tr("工作区"))} initialFocus={cancel} onClose={() => { if (!saving) onClose(); }}>
    <div className="modal-content">
      {preview ? <>
        <p className="workspace-delete-impact"><Trash2/><strong>{tr("将移除整个工作区、全部 {0} 个会话和 {1} 张生成图。", preview.sessionCount, preview.removedResultCount)}</strong></p>
        <p className="delete-session-notice">{tr("会话的全部版本和任务记录将一并移入系统回收站。关联的 {0} 张参考图会保留。", preview.referenceCount)}</p>
        {preview.preservedResultCount > 0 && <p className="delete-session-notice">{tr("另有 {0} 张生成图被其他会话、参考图库或预设使用，会保留为参考素材。", preview.preservedResultCount)}</p>}
        {preview.sessionCount > 0 && <label className="field workspace-name-confirmation">
          <span className="field-label">{tr("输入工作区名称「{0}」以确认删除", workspace?.name)}</span>
          <input value={name} onChange={event => setName(event.target.value)} autoComplete="off" spellCheck={false} disabled={saving}/>
        </label>}
      </> : !error && <p role="status" className="delete-session-notice"><LoaderCircle className="spin" size={14}/>{tr("正在检查工作区内容…")}</p>}
      {error && <div role="alert"><p className="option-error">{error}</p>
        <button type="button" className="button secondary small" onClick={() => { setError(''); setAttempt(n => n + 1); }}>
          <RefreshCw/>{tr("重新检查数量")}</button>
      </div>}
    </div>
    <footer className="modal-footer">
      <button ref={cancel} type="button" className="button secondary" disabled={saving} onClick={onClose}>{tr("取消")}</button>
      <button type="button" className="button danger" disabled={!canDelete} onClick={() => void remove()}>
        {saving ? <LoaderCircle className="spin"/> : <Trash2/>}{saving ? tr("正在删除") : tr("删除整个工作区")}
      </button>
    </footer>
  </Modal>;
}
