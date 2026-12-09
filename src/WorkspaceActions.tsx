import { tr } from './i18n';
import { useEffect, useRef, useState } from 'react';
import { Ellipsis, Pencil, Trash2 } from 'lucide-react';

export default function WorkspaceActions({onRename, onDelete}: {onRename: () => void; onDelete: () => void}) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    const dismiss = (event: PointerEvent) => {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener('pointerdown', dismiss);
    return () => document.removeEventListener('pointerdown', dismiss);
  }, [open]);

  function close() {
    trigger.current?.focus();
    setOpen(false);
  }

  return <div className="workspace-actions" ref={root}
    onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false); }}
    onKeyDown={event => {
      if (open && event.key === 'Escape') { event.stopPropagation(); close(); }
    }}>
    <button type="button" className="button secondary" ref={trigger} aria-label={tr("更多工作区操作")}
      aria-expanded={open} aria-controls={open ? 'workspace-actions-panel' : undefined} onClick={() => setOpen(!open)}>
      <Ellipsis/>{tr("更多")}</button>
    {open && <div className="workspace-actions-panel" id="workspace-actions-panel" role="group" aria-label={tr("工作区操作")}>
      <button type="button" className="button ghost" onClick={() => { close(); onRename(); }}><Pencil/>{tr("重命名工作区…")}</button>
      <button type="button" className="button danger-text" onClick={() => { close(); onDelete(); }}><Trash2/>{tr("删除工作区…")}</button>
    </div>}
  </div>;
}
