import { tr, providerDisplayName, getLanguagePreference, setLanguagePreference, type LanguagePreference } from './i18n';
import { useState, type SetStateAction } from 'react';
import { Check, RefreshCw, Globe, HardDrive, Images, KeyRound, LoaderCircle, Paintbrush, Plug, Plus, Info, ChartNoAxesCombined, X, Server, ShieldCheck, Sparkles, Trash2 } from 'lucide-react';
import type { ModelProvider, ModelRole, ProviderModel, Settings as SettingsType } from './types';
import type { Studio } from './useStudio';
import { invalidModelAssignments, modelsForRole, providerSettings, resolvedSettings, textModel } from './modelProviders';
import UsageSettings from './UsageSettings';
import NetworkSettings from './NetworkSettings';
import SyncSettings from './SyncSettings';
import GallerySettings from './GallerySettings';
import StorageSettings from './StorageSettings';
import McpSettings from './McpSettings';
import { OptionSelect } from './OptionSelect';
import { AutoSaveInput } from './AutoSaveInput';
import { desktop } from './useStudio';
import appPackage from '../package.json';

const roles: {id:ModelRole;name:string;description:string}[] = [
  {id:'naming',name:'会话命名模型',description:'概括创作内容，自动生成简短的会话名称'},
  {id:'imageMain',name:'图片主模型',description:'通过 Responses 调用绘图工具，与绘图模型使用同一提供商'},
  {id:'image',name:'默认绘图模型',description:'会话默认使用的绘图模型，可在输入区单独切换'},
  {id:'refine',name:'Prompt 优化模型',description:'用于文字整理和 Prompt 优化；优化建议采用后才会用于生成'},
];
const image26Models:ProviderModel[]=['gpt-image-2.6-sunburst','gpt-image-2.6-flare'].map(id=>({...textModel(id),kind:'image'}));
const presets:Record<ModelProvider['kind'],{name:string;baseUrl:string;models:ProviderModel[]}>={
  openai:{name:'OpenAI',baseUrl:'https://api.openai.com/v1',models:[textModel('gpt-6.1-sol'),{...textModel('gpt-image-2.5-sunburst'),kind:'image'},...image26Models]},
  deepseek:{name:'DeepSeek',baseUrl:'https://api.deepseek.com/v1',models:[textModel('deepseek-v4-flash','chat_completions',false)]},
  opencode:{name:'OpenCode Console',baseUrl:'https://opencode.ai/inference/openai/v1',models:[textModel('gpt-6.1-sol')]},
  custom:{name:'兼容提供商',baseUrl:'https://api.example.com/v1',models:[]},
};
export type SettingsTab = 'general'|'providers'|'network'|'usage'|'storage'|'sync'|'gallery'|'mcp'|'about';
export default function Settings({ studio, tab, setTab }: { studio: Studio; tab:SettingsTab; setTab:(tab:SettingsTab)=>void }) {
  const saved = providerSettings(studio.document.settings);
  const [repairDraft, setRepairDraft] = useState<typeof saved>();
  const repairing = invalidModelAssignments(saved).length > 0;
  const draft = repairing ? repairDraft ?? saved : saved;
  const invalidRoles = repairing ? invalidModelAssignments(draft) : [];
  const [activeId,setActiveId]=useState(draft.providers[0]?.id||''),[preset,setPreset]=useState<ModelProvider['kind']>('openai'),[fetching,setFetching]=useState(false);
  const [addingModel,setAddingModel]=useState(false);
  const changed=studio.settingsSaving;
  const active=draft.providers.find(p=>p.id===activeId)||draft.providers[0];
  const hasKey=!!active&&!!studio.providerKeys?.[active.id]&&saved.providers.some(provider=>provider.id===active.id&&provider.baseUrl===active.baseUrl)&&!studio.settingsSaving;
  function persist(next: SettingsType, keys: Record<string,string> = {}) {
    const result=studio.saveSettings(resolvedSettings(next),keys);
    void result.catch(()=>{});
    return result;
  }
  function setDraft(value:SetStateAction<typeof draft>) {
    const next = typeof value === 'function' ? value(draft) : value;
    if (repairing) {
      setRepairDraft(next);
      return Promise.resolve();
    }
    return persist(next);
  }
  function saveRepair() {
    void persist(draft).then(() => setRepairDraft(undefined)).catch(() => {});
  }
  function updateProvider(patch:Partial<ModelProvider>){return setDraft(previous=>({...previous,providers:previous.providers.map(p=>p.id===active.id?{...p,...patch}:p)}));}
  function updateModel(index:number,patch:Partial<ProviderModel>){return setDraft(previous=>{const p=previous.providers.find(p=>p.id===active.id)!;const old=p.models[index];const next={...previous,providers:previous.providers.map(item=>item.id===p.id?{...item,models:item.models.map((m,i)=>i===index?{...m,...patch}:m)}:item),modelAssignments:{...previous.modelAssignments}};if(patch.id!==undefined)for(const role of roles)if(next.modelAssignments[role.id]?.providerId===p.id&&next.modelAssignments[role.id].modelId===old.id)next.modelAssignments[role.id]={providerId:p.id,modelId:patch.id};return next;});}
  function assign(role:ModelRole,value:string){const [providerId,modelId]=JSON.parse(value) as [string,string];setDraft(previous=>{const assignments={...previous.modelAssignments,[role]:{providerId,modelId}};if(role==='image'&&previous.generation.apiMode==='responses'){const p=previous.providers.find(p=>p.id===providerId)!;const current=assignments.imageMain;const candidates=modelsForRole({...previous,modelAssignments:assignments},p,'imageMain');const match=candidates.find(m=>m.id===current?.modelId)||candidates[0];if(match)assignments.imageMain={providerId,modelId:match.id};}return {...previous,modelAssignments:assignments};});}
  function isAssigned(modelId:string){return roles.some(r=>draft.modelAssignments[r.id]?.providerId===active.id&&draft.modelAssignments[r.id].modelId===modelId);}
  function addProvider(){const id=`provider-${crypto.randomUUID().slice(0,12)}`;const p:ModelProvider={id,kind:preset,...structuredClone(presets[preset])};setDraft(previous=>({...previous,providers:[...previous.providers,p]}));setActiveId(id);}
  async function fetchModels(){setFetching(true);try{const ids=await studio.listModels(active.id);const existing=new Set(active.models.map(m=>m.id));const added=ids.filter(id=>!existing.has(id)).map(id=>({...textModel(id,active.kind==='deepseek'?'chat_completions':'responses',active.kind!=='deepseek'),kind:/gpt-image|dall-e/i.test(id)?'image' as const:'text' as const}));updateProvider({models:[...active.models,...added]});studio.notify(tr("已添加 {0} 个模型，请确认协议和图片输入能力", added.length));}catch(error){studio.report(error);}finally{setFetching(false);}}
  function options(role:ModelRole){return draft.providers.map(p=>{const models=modelsForRole(draft,p,role);return models.length?<optgroup key={p.id} label={providerDisplayName(p)}>{models.map(m=><option key={m.id} value={JSON.stringify([p.id,m.id])}>{m.name||m.id} · {providerDisplayName(p)}</option>)}</optgroup>:null;});}
  return <>
    <header className="page-header"><div><h1>{tr("设置")}</h1></div></header>
    <div className="settings-layout">
      <nav className="settings-nav" aria-label={tr("设置分类")}>{([['general',tr("通用"),Sparkles],['providers',tr("模型提供商"),Server],['network',tr("网络"),Globe],['gallery',tr("图库"),Images],['sync',tr("多设备同步"),RefreshCw],['mcp','MCP Server',Plug],['usage',tr("用量统计"),ChartNoAxesCombined],['storage',tr("数据与存储"),HardDrive],['about',tr("关于"),Info]] as const).map(([id,label,Icon])=><button key={id} className={tab===id?'active':''} aria-current={tab===id?'page':undefined} onClick={()=>setTab(id)}><Icon/>{label}</button>)}</nav>
    <div className="settings-scroll"><div className={`settings-content ${tab==='providers'?'provider-settings-content':tab==='about'?'about-settings-content':''}`}>
      {((tab!=='about'&&(tab!=='storage'||repairing))||studio.settingsSaving||studio.settingsError)&&<p role="status" className={`settings-save-status ${studio.settingsError?'error':''}`}>{studio.settingsSaving?tr("正在保存…"):studio.settingsError?tr("保存失败，已恢复上次有效设置：{0}", tr(studio.settingsError)):repairing?tr("部分默认模型已失效。请在「通用」重新选择后保存设置。"):desktop?(tab==='gallery'?tr("图库配置需点击保存，仅保存在本机。"):(tab==='network'||tab==='sync')?tr("连接设置需点击保存，对后续请求生效。"):tr("更改即时生效并自动保存；文字输入在回车或离开输入框时保存。")):tr("浏览器预览：更改即时显示，不写入本地设置。")}</p>}
      {studio.storageNotice&&<div className="generation-error">{tr(studio.storageNotice)}</div>}
      {tab==='general' && <section className="settings-section">
        <div className="field"><label className="field-label" htmlFor="interface-language">{tr("界面语言")}</label>
          <OptionSelect id="interface-language" value={getLanguagePreference()} onValueChange={value => setLanguagePreference(value as LanguagePreference)}>
            <option value="system">{tr("跟随系统")}</option><option value="zh-CN">简体中文</option><option value="en">English</option><option value="ja">日本語</option>
          </OptionSelect>
        </div>
      </section>}
      {tab==='general'&&<section className="settings-section default-models"><div className="settings-section-heading"><Sparkles/><div><h2>{tr("默认模型")}</h2><p>{tr("为不同任务选择合适的模型，可使用不同提供商。")}</p></div></div>
        {roles.map(role=>{const selected=draft.modelAssignments[role.id];const invalid=invalidRoles.includes(role.id);return <div className="model-assignment" key={role.id}><div><strong>{tr(role.name)}</strong><p>{tr(role.description)}</p></div><OptionSelect aria-label={tr(role.name)} disabled={role.id==='imageMain'&&draft.generation.apiMode==='images'&&!invalid} value={invalid?'':JSON.stringify([selected.providerId,selected.modelId])} onValueChange={value=>assign(role.id,value)}>{invalid&&<option value="" disabled>{selected?.modelId?tr("{0}（不可用）", selected.modelId):tr("请选择模型")}</option>}{options(role.id)}</OptionSelect></div>;})}
        <div className="model-assignment"><div><strong>{tr("默认图像 API")}</strong><p>{tr("新会话使用此 API，可在输入框右侧切换。")}</p></div><OptionSelect aria-label={tr("默认图像 API")} value={draft.generation.apiMode} onValueChange={value=>setDraft({...draft,generation:{...draft.generation,apiMode:value as 'responses'|'images'}})}><option value="responses">{tr("Responses API · 支持多轮")}</option><option value="images">{tr("Image API · 单次请求")}</option></OptionSelect></div>
        <label className="checkbox-label auto-name-setting"><input type="checkbox" checked={draft.autoNameSessions!==false} onChange={e=>setDraft({...draft,autoNameSessions:e.target.checked})}/>{tr("首张图片成功后，自动命名默认名称的会话")}</label><div className="field-help">{tr("手动命名的会话不会被自动覆盖。")}</div>
        {repairing&&<div className="network-actions"><button type="button" className="button primary" disabled={changed||invalidRoles.length>0} onClick={saveRepair}>{tr("保存设置")}</button></div>}
      </section>}
      {tab==='providers'&&<div className="provider-settings"><aside className="provider-list"><div className="provider-add"><OptionSelect aria-label={tr("新增提供商类型")} value={preset} onValueChange={value=>setPreset(value as ModelProvider['kind'])}>{Object.entries(presets).map(([id,p])=><option key={id} value={id}>{tr(p.name)}</option>)}</OptionSelect><button className="icon-button" aria-label={tr("新增模型提供商")} onClick={addProvider}><Plus/></button></div>{draft.providers.map(p=><button key={p.id} className={p.id===active.id?'active':''} onClick={()=>setActiveId(p.id)}><span className="provider-symbol">{providerDisplayName(p).slice(0,1)}</span><span>{providerDisplayName(p)}<small>{tr("{0} 个模型", p.models.length)}</small></span>{studio.providerKeys?.[p.id]&&studio.document.settings.providers?.find(saved=>saved.id===p.id)?.baseUrl===p.baseUrl&&<span className="status-dot"/>}</button>)}</aside>
        {active&&<section className="provider-editor"><div className="settings-section-heading"><Server/><div><h2>{providerDisplayName(active)}</h2><p>{tr("OpenAI 兼容服务，模型协议与图片输入能力可分别设置。")}</p></div><button className="icon-button" aria-label={tr("删除当前提供商")} disabled={roles.some(r=>draft.modelAssignments[r.id]?.providerId===active.id)} title={tr("使用中的提供商需先切换默认模型")} onClick={()=>{setDraft({...draft,providers:draft.providers.filter(p=>p.id!==active.id)});setActiveId(draft.providers.find(p=>p.id!==active.id)?.id||'');}}><Trash2/></button></div>
          <div className="form-columns"><label className="field"><span className="field-label">{tr("提供商名称")}</span><AutoSaveInput aria-label={tr("提供商名称")} value={active.name} onCommit={value=>updateProvider({name:value})}/></label><label className="field"><span className="field-label">{tr("提供商类型")}</span><OptionSelect aria-label={tr("提供商类型")} value={active.kind} onValueChange={value=>updateProvider({kind:value as ModelProvider['kind']})}>{Object.entries(presets).map(([id,p])=><option key={id} value={id}>{tr(p.name)}</option>)}</OptionSelect></label></div>
          <label className="field"><span className="field-label">Base URL</span><AutoSaveInput aria-label={tr("提供商 Base URL")} type="url" value={active.baseUrl} onCommit={value=>updateProvider({baseUrl:value})}/></label>
          <label className="field"><span className="field-label"><KeyRound size={12}/>API Key{hasKey&&<span className="key-saved"><Check size={12}/>{tr("已保存")}</span>}</span><AutoSaveInput aria-label={tr("提供商 API Key")} type="password" disabled={repairing} autoComplete="new-password" spellCheck={false} value="" onCommit={value=>value.trim()?persist(draft,{[active.id]:value}):Promise.resolve()} placeholder={repairing?tr("保存默认模型后可修改 API Key"):hasKey?tr("已安全保存，留空保持现有密钥"):tr("输入此提供商的 API Key")}/></label><p className="field-help provider-key-note"><ShieldCheck size={12}/>{tr("密钥保存在 Windows 凭据管理器，并绑定提供商与服务地址。")}</p>
          <div className="provider-model-heading"><h3>{tr("模型列表")}</h3><div>{image26Models.some(model=>!active.models.some(existing=>existing.id===model.id))&&<button className="button secondary small" disabled={changed} onClick={()=>updateProvider({models:[...active.models,...image26Models.filter(model=>!active.models.some(existing=>existing.id===model.id))]})}><Plus/>{tr("添加 GPT Image 2.6")}</button>}<button className="button secondary small" disabled={changed||!hasKey||fetching} title={tr("获取此提供商的模型列表")} onClick={()=>void fetchModels()}>{fetching?<LoaderCircle className="spin"/>:<DownloadIcon/>}{tr("获取模型")}</button><button className="button secondary small" onClick={()=>setAddingModel(true)}><Plus/>{tr("添加模型")}</button></div></div>
          {addingModel&&<div className="provider-model new-model"><label className="field"><span className="field-label">{tr("新模型 ID")}</span><AutoSaveInput autoFocus aria-label={tr("新模型 ID")} value="" placeholder={tr("输入模型 ID 后回车或移开焦点")} onCommit={async value=>{if(!value.trim())return;await updateProvider({models:[...active.models,textModel(value.trim(),active.kind==='deepseek'?'chat_completions':'responses',active.kind!=='deepseek')]});setAddingModel(false);}}/></label><button className="icon-button" aria-label={tr("取消添加模型")} onPointerDown={event=>event.preventDefault()} onClick={()=>setAddingModel(false)}><X/></button></div>}
          {active.models.map((model,index)=><article className="provider-model" key={index}><div className="provider-model-top"><AutoSaveInput aria-label={tr("模型 ID {0}", index+1)} value={model.id} placeholder={tr("模型 ID")} onCommit={value=>updateModel(index,{id:value.trim()})}/><AutoSaveInput aria-label={tr("模型显示名称 {0}", index+1)} value={model.name} placeholder={tr("显示名称")} onCommit={value=>updateModel(index,{name:value})}/><button className="icon-button" aria-label={tr("移除模型 {0}", index+1)} disabled={isAssigned(model.id)} onClick={()=>updateProvider({models:active.models.filter((_,i)=>i!==index)})}><Trash2/></button></div><div className="provider-model-options"><OptionSelect aria-label={tr("模型类型 {0}", index+1)} disabled={isAssigned(model.id)} value={model.kind} onValueChange={value=>updateModel(index,{kind:value as ProviderModel['kind']})}><option value="text">{tr("语言模型")}</option><option value="image">{tr("绘图模型")}</option></OptionSelect>{model.kind==='text'&&<><OptionSelect aria-label={tr("模型协议 {0}", index+1)} value={model.protocol} onValueChange={value=>updateModel(index,{protocol:value as ProviderModel['protocol']})}><option value="responses">Responses</option><option value="chat_completions">Chat Completions</option></OptionSelect><label><input type="checkbox" checked={model.vision} onChange={e=>updateModel(index,{vision:e.target.checked})}/>{tr("图片输入")}</label></>}</div><details className="model-pricing"><summary>{tr("自定义费率 · USD / 百万 token")}</summary><p>{tr("留空使用已收录的 OpenAI 标准参考价；自定义后，未填写的费率按未知处理。")}</p><div className="model-price-fields">{(model.kind==='image'?[['input',tr("文本输入")],['cachedInput',tr("缓存文本")],['imageInput',tr("图像输入")],['cachedImageInput',tr("缓存图像")],['output',tr("图像输出")]]:[['input',tr("输入")],['cachedInput',tr("缓存读取")],['output',tr("输出")],['cacheWrite',tr("缓存写入")]]).map(([key,label])=><label key={key}><span>{label}</span><AutoSaveInput aria-label={tr("{0} {1}费率", model.id, label)} inputMode="decimal" placeholder={tr("参考价 / 未知")} value={model.pricing?.[key as keyof NonNullable<ProviderModel['pricing']>]||''} onCommit={value=>updateModel(index,{pricing:{...model.pricing,[key]:value}})}/></label>)}</div></details></article>)}
        </section>}
      </div>}
      {tab==='usage'&&<UsageSettings studio={studio}/>}
      {tab==='network'&&<NetworkSettings studio={studio}/>}
      {tab==='sync'&&<SyncSettings studio={studio}/>}
      {tab==='mcp'&&<McpSettings studio={studio}/>}
      {tab==='gallery'&&<GallerySettings studio={studio}/>}
      {tab==='general'&&<section className="settings-section"><div className="settings-section-heading"><Paintbrush/><div><h2>{tr("界面外观")}</h2><p>{tr("浅色、深色或跟随系统。")}</p></div></div><div className="form-columns"><label className="field"><span className="field-label">{tr("主题")}</span><OptionSelect value={draft.theme} onValueChange={value=>setDraft({...draft,theme:value as SettingsType['theme']})}><option value="system">{tr("跟随系统")}</option><option value="light">{tr("浅色")}</option><option value="dark">{tr("深色")}</option></OptionSelect></label><label className="field"><span className="field-label">{tr("强调色")}</span><div className="accent-options">{['#f97316','#3b82f6','#10b981','#8b5cf6','#e85b73'].map(color=><button key={color} style={{background:color}} className={draft.accent===color?'selected':''} aria-label={tr("强调色 {0}", color)} onClick={()=>setDraft({...draft,accent:color})}>{draft.accent===color&&<Check size={13}/>}</button>)}</div></label></div></section>}
      {tab==='storage'&&<StorageSettings studio={studio}/>}
      {tab==='about'&&<section className="settings-section settings-about" aria-labelledby="about-app-title">
        <h2 id="about-app-title">GPT Image Studio</h2>
        <p className="about-version">v{appPackage.version} · {appPackage.license}</p>
        <dl className="about-details">{[
          [tr("构建类型"),import.meta.env.DEV?tr("开发构建"):tr("正式版")],
          [tr("运行环境"),desktop?tr("Windows 桌面版"):tr("浏览器预览")],
          [tr("数据格式"),`v${studio.document.schemaVersion}`],
          [tr("数据目录"),studio.dataDir||tr("在 Windows 桌面版中显示")],
        ].map(([label,value])=><div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
        <p className="about-description">{tr("本地图片生成与实验工作台。")}</p>
        <p className="about-note">{tr("基于 Tauri 2、React 与 TypeScript，支持工作区、参考图和多轮图片编辑。")}</p>
      </section>}
    </div></div></div>
  </>;
}
function DownloadIcon(){return <span aria-hidden="true">↓</span>;}
