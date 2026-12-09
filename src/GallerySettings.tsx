import { tr, providerDisplayName } from './i18n';
import { useEffect, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { Images, LoaderCircle, Save, ShieldCheck, Tags } from 'lucide-react';
import { OptionSelect } from './OptionSelect';
import type { ModelSelection } from './types';
import { desktop, type Studio } from './useStudio';

interface GalleryConfig {
  apiUrl: string; username: string; direct: boolean;
  uploadMode: 'manual' | 'afterGeneration'; safety: 'safe' | 'sketchy' | 'unsafe';
  defaultTags: string[]; includePrompt: boolean; includeGeneration: boolean; labelModel: ModelSelection|null;
}
interface GalleryState { config: GalleryConfig; hasToken: boolean }
const defaults: GalleryConfig = {
  apiUrl: '', username: '', direct: true, uploadMode: 'manual', safety: 'sketchy',
  defaultTags: [], includePrompt: true, includeGeneration: true, labelModel:null,
};
const splitTags = (value: string) => [...new Set(value.split(/[\s,，]+/u).filter(Boolean))];

export default function GallerySettings({ studio }: { studio: Studio }) {
  const [saved, setSaved] = useState<GalleryState>();
  const [config, setConfig] = useState(defaults);
  const [tags, setTags] = useState('');
  const [token, setToken] = useState('');
  const [forgetToken, setForgetToken] = useState(false);
  const [loading, setLoading] = useState(desktop);
  const [loadError, setLoadError] = useState('');
  const [refresh, setRefresh] = useState(0);
  const [busy, setBusy] = useState<'save' | 'test'>();
  const [result, setResult] = useState<{ error: boolean; message: string }>();
  useEffect(() => {
    if (!desktop) return;
    let active = true;
    setLoading(true); setLoadError('');
    void invoke<GalleryState>('gallery_settings').then(value => {
      if (!active) return;
      setSaved(value); setConfig(value.config); setTags(value.config.defaultTags.join(' '));
    }).catch(error => { if (active) setLoadError(String(error)); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [refresh]);
  const disabled = loading || !!busy || (desktop && !saved);
  const sameAccount = !!saved && config.apiUrl.trim().replace(/\/+$/, '') === saved.config.apiUrl && config.username.trim() === saved.config.username;
  const hasToken = sameAccount && saved.hasToken;
  const current = { ...config, uploadMode:'manual' as const, defaultTags: splitTags(tags).filter(t=>t!=='ai_generated') };
  const models=(studio.document.settings.providers||[]).flatMap(p=>p.models.filter(m=>m.kind==='text'&&m.vision).map(m=>({key:JSON.stringify({providerId:p.id,modelId:m.id}),label:`${providerDisplayName(p)} · ${m.name||m.id}`})));
  const dirty = !!token || forgetToken || JSON.stringify(current) !== JSON.stringify(saved?.config ?? defaults);
  function update(patch: Partial<GalleryConfig>) {
    setConfig(previous => ({ ...previous, ...patch })); setResult(undefined);
    if ('apiUrl' in patch || 'username' in patch) { setToken(''); setForgetToken(false); }
  }
  async function run(action: 'save' | 'test') {
    setBusy(action); setResult(undefined);
    try {
      if (action === 'save') {
        const next = desktop
          ? await invoke<GalleryState>('save_gallery_settings', { config: current, token: token.trim() || null, forgetToken })
          : { config: current, hasToken: false };
        setSaved(next); setConfig(next.config); setTags(next.config.defaultTags.join(' ')); setToken(''); setForgetToken(false);
        studio.notify(desktop ? tr("图库配置已保存") : tr("图库配置已更新，仅用于本次界面预览"));
      } else {
        const test = await invoke<{ authenticated: boolean; rank: string | null; elapsedMs: number }>('test_gallery_settings', { config: current, token: token.trim() || null });
        setResult({ error: false, message: test.authenticated
          ? tr("连接成功，账号 {0} 已验证 · {1} ms", config.username.trim(), test.elapsedMs)
          : tr("服务可达 · {0} ms；未填写令牌，尚未验证账号和上传权限。", test.elapsedMs) });
      }
    } catch (error) { setResult({ error: true, message: String(error) }); }
    finally { setBusy(undefined); }
  }
  return <section className="settings-section gallery-settings" aria-labelledby="gallery-settings-title">
    <div className="settings-section-heading"><Images /><div><h2 id="gallery-settings-title">{tr("szurubooru 图库")}</h2><p>{tr("将展示图库与 Studio 的本地创作记录分开管理。")}</p></div></div>
    <p className="gallery-config-notice">{tr("手动选择生成结果，或在工作区多选后导入。任务在后台逐张执行，不会自动上传新生成的图片。")}</p>
    {loading && <p role="status" className="field-help">{tr("正在读取图库配置…")}</p>}
    {loadError && <div role="alert" className="network-result error">{tr("读取失败：{0}", tr(loadError))}<button className="button ghost small" onClick={() => setRefresh(n => n + 1)}>{tr("重新读取")}</button></div>}
    <fieldset disabled={disabled} className="gallery-fields">
      <label className="field"><span className="field-label">{tr("szurubooru API 地址")}</span><input aria-label={tr("szurubooru API 地址")} value={config.apiUrl} type="url" autoComplete="off" spellCheck={false} placeholder="https://booru.example.com/api" onChange={e => update({ apiUrl: e.target.value })} /></label>
      <p className="field-help">{tr("填写图库网址加 /api，支持端口和子路径；不是 NAS 文件夹路径。图片将由图库服务管理。")}</p>
      <div className="form-columns">
        <label className="field"><span className="field-label">{tr("图库用户名")}</span><input aria-label={tr("图库用户名")} value={config.username} autoComplete="off" spellCheck={false} onChange={e => update({ username: e.target.value })} /></label>
        <label className="field"><span className="field-label">API Token{hasToken && !forgetToken && <span className="key-saved">{tr("已保存")}</span>}</span><input aria-label={tr("图库 API Token")} value={token} type="password" disabled={forgetToken} autoComplete="new-password" spellCheck={false} placeholder={hasToken && !forgetToken ? tr("留空保持现有令牌") : tr("从图库账号设置中创建令牌")} onChange={e => { setToken(e.target.value); setResult(undefined); }} /></label>
      </div>
      <p className="field-help provider-key-note"><ShieldCheck size={12} />{tr("令牌存入 Windows 凭据管理器，不写入创作数据库或同步到其他电脑。更换地址或用户名后需重新填写。")}</p>
      {hasToken && <label className="checkbox-label"><input type="checkbox" checked={forgetToken} onChange={e => { setForgetToken(e.target.checked); setToken(''); setResult(undefined); }} />{tr("保存时清除此账号的已存令牌")}</label>}
      <label className="checkbox-label"><input type="checkbox" checked={config.direct} onChange={e => update({ direct: e.target.checked })} />{tr("直连图库（关闭后使用应用的网络设置）")}</label>
      <div className="gallery-preferences">
        <h3>{tr("上传偏好")}</h3>
        <label className="field"><span className="field-label">{tr("标签模型")}</span><OptionSelect aria-label={tr("图库标签模型")} disabled={disabled} value={config.labelModel?JSON.stringify({providerId:config.labelModel.providerId,modelId:config.labelModel.modelId}):'default'} onValueChange={v=>update({labelModel:v==='default'?null:JSON.parse(v)})}><option value="default">{tr("跟随 Prompt 优化模型（须支持视觉）")}</option>{models.map(m=><option key={m.key} value={m.key}>{m.label}</option>)}</OptionSelect></label>
        <p className="field-help">{tr("同一次读图返回标签、中文描述和 Safe / Sketchy / Unsafe 分级。以实际画面为准；识别失败会暂停该图片，重试不会重复已完成的打标。")}</p>
        <h3><Tags size={15} />{tr("标签与附带信息")}</h3>
        <label className="field"><span className="field-label">{tr("默认标签")}</span><input aria-label={tr("图库默认标签")} value={tags} spellCheck={false} placeholder={tr("例如：character_design landscape")} onChange={e => { setTags(e.target.value); setResult(undefined); }} /></label>
        <p className="field-help">{tr("用空格或逗号分隔，标签内使用下划线；重复标签会合并。将与模型标签合并；不添加 ai_generated。")}</p>
        <label className="checkbox-label"><input type="checkbox" checked={config.includePrompt} onChange={e => update({ includePrompt: e.target.checked })} />{tr("附带 Prompt（作为帖子评论）")}</label>
        <label className="checkbox-label"><input type="checkbox" checked={config.includeGeneration} onChange={e => update({ includeGeneration: e.target.checked })} />{tr("附带模型、尺寸和质量参数")}</label>
      </div>
    </fieldset>
    <div className="network-actions">
      <button className="button secondary" disabled={disabled || !desktop || !config.apiUrl.trim() || forgetToken} onClick={() => void run('test')}>{busy === 'test' && <LoaderCircle className="spin" />}{busy === 'test' ? tr("正在测试…") : tr("测试图库连接")}</button>
      <button className="button primary" disabled={disabled || !dirty} onClick={() => void run('save')}>{busy === 'save' ? <LoaderCircle className="spin" /> : <Save />}{busy === 'save' ? tr("正在保存…") : tr("保存图库配置")}</button>
      {dirty && <span className="field-help">{tr("有未保存的更改")}</span>}
    </div>
    {result && <p role={result.error ? 'alert' : 'status'} className={`network-result ${result.error ? 'error' : ''}`}>{result.error ? tr(result.message) : result.message}</p>}
    <p className="field-help network-test-help">{tr("测试使用当前填写的配置，仅访问服务信息和账号；不会保存配置、上传图片或调用模型。没有填写或保存令牌时只检查服务可达性。")}</p>
  </section>;
}
