import { tr } from './i18n';
import { useEffect, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { HardDrive, LoaderCircle } from 'lucide-react';
import { Modal } from './components';
import { desktop, type Studio } from './useStudio';

const checkIdle = () => invoke<boolean>('can_relocate_data');

export default function StorageSettings({ studio }: { studio: Studio }) {
  const [draft, setDraft] = useState<string>();
  const [target, setTarget] = useState<string>();
  const [relocating, setRelocating] = useState(false);
  const [availability, setAvailability] = useState<'checking' | 'ready' | 'busy' | 'error'>('checking');
  const directory = draft ?? studio.dataDir;
  const destination = directory.trim();
  const changing = desktop && !!studio.dataDir && !!destination && destination !== studio.dataDir;
  const activeTask = studio.settingsSaving || studio.syncBusy || studio.sync?.status.running
    || studio.runningJobCount > 0
    || studio.document.sessions.some(session => session.titleStatus === 'pending')
    || studio.galleryActivity.count > 0;
  const canMove = changing && !relocating && !activeTask && availability === 'ready';

  useEffect(() => {
    setAvailability('checking');
    if (!changing || relocating) return;
    let active = true;
    let timer: number;
    async function refresh() {
      try {
        const idle = await checkIdle();
        if (active) setAvailability(idle ? 'ready' : 'busy');
      } catch {
        if (active) setAvailability('error');
      }
      if (active) timer = window.setTimeout(refresh, 1000);
    }
    void refresh();
    return () => { active = false; window.clearTimeout(timer); };
  }, [changing, relocating]);

  async function chooseDirectory() {
    try {
      const path = await studio.chooseDataDirectory();
      if (typeof path === 'string') setDraft(path);
    } catch (error) { studio.report(error); }
  }
  async function openConfirmation() {
    if (!canMove) return;
    try {
      if (await checkIdle()) setTarget(destination);
      else setAvailability('busy');
    } catch (error) { setAvailability('error'); studio.report(error); }
  }
  async function confirmMove() {
    if (!target || !canMove) return;
    setRelocating(true);
    try {
      await studio.relocateData(target);
    } catch (error) {
      setRelocating(false);
      setTarget(undefined);
      studio.report(error);
    }
  }
  const status = relocating ? tr("正在准备迁移…")
    : activeTask || availability === 'busy' ? tr("有任务正在执行或排队，全部完成后即可迁移。")
    : availability === 'error' ? tr("暂时无法确认任务状态，正在重试。")
    : changing && availability === 'checking' ? tr("正在检查任务状态…") : '';

  return <section className="settings-section">
    <div className="settings-section-heading"><HardDrive/><div>
      <h2>{tr("图库与存储")}</h2><p>{tr("数据库、原图、预览和用量日志共用此目录。")}</p>
    </div></div>
    <div className="storage-location">
      <div className="field">
        <label className="field-label" htmlFor="library-directory">{tr("本地图库目录")}</label>
        <div className="storage-location-input">
          <input id="library-directory" aria-describedby="library-migration-note" value={directory}
            placeholder={desktop ? tr("输入或选择目录") : tr("请在桌面版中设置目录")}
            disabled={!desktop || relocating} onChange={e => setDraft(e.target.value)}/>
          <button className="button secondary small" disabled={!desktop || relocating} onClick={chooseDirectory}>{tr("选择目录")}</button>
        </div>
      </div>
      <div className="storage-location-footer">
        <p id="library-migration-note" role="status">{status || tr("请选择空目录。确认迁移后，应用将重启并校验图库。")}</p>
        <button className="button secondary small" disabled={!canMove} onClick={openConfirmation}>
          <HardDrive/>{tr("迁移图库")}</button>
      </div>
    </div>
    {target && <Modal title={tr("确认迁移图库？")} onClose={() => { if (!relocating) setTarget(undefined); }}>
      <div className="modal-content">
        <dl className="migration-paths">
          <dt>{tr("当前目录")}</dt><dd>{studio.dataDir}</dd>
          <dt>{tr("目标目录")}</dt><dd>{target}</dd>
        </dl>
        <p className="move-session-description">{tr("应用将重启，把数据库、原图、预览和用量日志一起迁移到目标目录。校验成功后启用新目录。")}</p>
        {status && <p className="option-error" role="status">{status}</p>}
      </div>
      <footer className="modal-footer">
        <button className="button secondary" disabled={relocating} onClick={() => setTarget(undefined)}>{tr("取消")}</button>
        <button className="button primary" disabled={!canMove} onClick={confirmMove}>
          {relocating ? <LoaderCircle className="spin"/> : <HardDrive/>}{tr("确认迁移并重启")}</button>
      </footer>
    </Modal>}
  </section>;
}
