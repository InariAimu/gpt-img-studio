import { tr } from './i18n';
import { Copy, Plug } from 'lucide-react';
import { desktop, type Studio } from './useStudio';

function label(studio: Studio) {
  if (!desktop || studio.mcp?.supported === false) return tr("不可用");
  if (studio.mcpBusy) return tr("切换中");
  if (!studio.mcp) return tr("读取中");
  if (studio.mcp.error) return tr("异常");
  return studio.mcp.listening ? tr("监听中") : tr("已关闭");
}

function McpSwitch({ studio }: { studio: Studio }) {
  return <button
    className="mcp-switch"
    type="button"
    role="switch"
    aria-label="MCP Server"
    aria-checked={!!studio.mcp?.listening}
    title={studio.mcp?.listening ? tr("关闭 MCP Server") : tr("开启 MCP Server")}
    disabled={!studio.mcp?.supported || studio.mcpBusy}
    onClick={() => void studio.setMcpEnabled(!studio.mcp?.listening)}
  />;
}

export function McpStatus({ studio, onSettings }: { studio: Studio; onSettings: () => void }) {
  const state = label(studio);
  return <div className="titlebar-mcp">
    <button className="mcp-indicator" aria-label={tr("MCP 状态：{0}，打开设置", state)} onClick={onSettings}>
      <span className={`mcp-dot${studio.mcp?.error ? ' error' : studio.mcp?.listening ? ' listening' : ''}`} aria-hidden="true" />
      <span>MCP {state}</span>
    </button>
    <McpSwitch studio={studio} />
  </div>;
}

export default function McpSettings({ studio }: { studio: Studio }) {
  const path = studio.mcp?.bridgePath;
  const config = path && `[mcp_servers.gpt_img_studio]\ncommand = ${JSON.stringify(path)}`;
  return <section className="settings-section">
    <div className="settings-section-heading">
      <Plug />
      <div><h2>MCP Server</h2><p>{tr("让本机 Agent 浏览工作区作品、提示词和缩略图，按指定的参考图顺序提交生图批次并查看进度。")}</p></div>
    </div>
    <div className="model-assignment mcp-setting-row">
      <div>
        <strong role="status">{label(studio)}</strong>
        <p>{tr("关闭后暂停后续排队任务，已经开始的生成会继续。")}</p>
      </div>
      <McpSwitch studio={studio} />
    </div>
    {studio.mcp?.error && <p className="sync-problem mcp-settings-note" role="alert">{tr(studio.mcp.error)}</p>}
    {config ? <div className="mcp-config">
      <div className="mcp-config-heading">
        <h3>{tr("Codex 本地配置")}</h3>
        <button className="button secondary small" onClick={() => {
          void navigator.clipboard.writeText(config).then(() => studio.notify(tr("已复制 MCP 配置"))).catch(studio.report);
        }}><Copy />{tr("复制配置")}</button>
      </div>
      <pre>{config}</pre>
      <p>{tr("桥接程序通过 stdio 启动，并连接当前 Windows 登录会话中运行的 Studio。")}</p>
    </div> : studio.mcp?.supported && <p className="mcp-settings-note">{tr("应用目录中缺少 MCP 桥接程序。")}</p>}
  </section>;
}
