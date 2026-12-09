import { tr } from './i18n';
import { useEffect, useState } from 'react';
import { LoaderCircle, RotateCcw } from 'lucide-react';
import { Modal } from './components';
import type { SessionRollbackPreview } from './types';
import type { Studio } from './useStudio';

export default function SessionRollbackDialog({ studio, sessionId, assetId, round, onClose, onRolledBack }: {
  studio: Studio;
  sessionId: string;
  assetId: string;
  round: number;
  onClose: () => void;
  onRolledBack: () => void;
}) {
  const [preview, setPreview] = useState<SessionRollbackPreview>();
  const [attempt, setAttempt] = useState(0);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const { previewSessionRollback, rollbackSession } = studio;

  useEffect(() => {
    let active = true;
    queueMicrotask(() => {
      if (!active) return;
      void previewSessionRollback(sessionId, assetId).then(
        value => { if (active) setPreview(value); },
        error => { if (active) setError(String(error)); },
      );
    });
    return () => { active = false; };
  }, [sessionId, assetId, attempt, previewSessionRollback]);

  async function confirm() {
    if (!preview || saving) return;
    setSaving(true);
    try {
      await rollbackSession(sessionId, assetId, preview.token);
      onRolledBack();
    } catch (error) {
      setPreview(undefined);
      setError(String(error));
    } finally {
      setSaving(false);
    }
  }

  return <Modal title={tr("回退到第 {0} 轮", round)} onClose={() => { if (!saving) onClose(); }}>
    <form onSubmit={event => { event.preventDefault(); void confirm(); }}>
      <div className="modal-content">
        {!preview && !error && <p role="status" className="delete-session-notice"><LoaderCircle size={14} className="spin" />{tr("正在检查轮次和图片引用…")}</p>}
        {preview && <>
          <p className="modal-description">{tr("保留第 {0} 轮及之前的内容，将之后 {1} 轮的对话记录和 {2} 张生成图片移入系统回收站。", round, preview.removedTurnCount, preview.removedResultCount)}</p>
          {preview.preservedResultCount > 0 && <p className="delete-session-notice">{tr("另有 {0} 张仍在使用的图片会保留为参考素材。", preview.preservedResultCount)}</p>}
          <p className="delete-session-notice">{preview.hasResponse ? tr("回退后可在原会话输入新 Prompt，接续保留的结果。") : tr("要基于这一轮的图片继续修改，请选「以此图新建」。")}</p>
        </>}
        {error && <div role="alert"><p className="option-error">{error}</p><button type="button" className="button secondary small" onClick={() => { setError(''); setAttempt(value => value + 1); }}>{tr("重新检查")}</button></div>}
      </div>
      <footer className="modal-footer">
        <button type="button" className="button secondary" disabled={saving} onClick={onClose}>{tr("取消")}</button>
        <button type="submit" className="button danger" disabled={!preview || saving}>{saving ? <LoaderCircle className="spin" /> : <RotateCcw />}{saving ? tr("正在回退") : tr("确认回退")}</button>
      </footer>
    </form>
  </Modal>;
}
