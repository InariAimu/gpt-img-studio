export interface ApiErrorInfo {
  schema: 'gpt-img-studio.api-error.v1';
  message: string;
  suggestion: string;
  stage: string;
  raw: string;
  provider?: string; model?: string; endpoint?: string; statusCode?: number | null;
  requestId?: string; responseId?: string; code?: string; errorType?: string;
  param?: string; responseStatus?: string; retryAfter?: string;
}

function contentRejected(diagnostic: string): boolean {
  return /content[ _-]?(policy|filter)|moderation[ _-]?(blocked|reject|system)|safety[ _-]?(system|policy|filter|violation)|responsibleaipolicyviolation|["']refusal["']\s*[,}]|安全审核拦截|审核(?:拒绝|未通过)|内容过滤/i.test(diagnostic);
}

export function apiErrorInfo(error: unknown): ApiErrorInfo | null {
  let value = error instanceof Error ? error.message : error;
  if (typeof value === 'string') {
    try { value = JSON.parse(value); } catch { return null; }
  }
  if (!value || typeof value !== 'object') return null;
  const v = value as Record<string, unknown>;
  if (v.schema !== 'gpt-img-studio.api-error.v1' || !['message', 'suggestion', 'stage', 'raw'].every(k => typeof v[k] === 'string')) return null;
  // Validate optional fields too: server diagnostics are untrusted data.
  for (const key of ['provider', 'model', 'endpoint', 'requestId', 'responseId', 'code', 'errorType', 'param', 'responseStatus', 'retryAfter']) {
    if (v[key] !== undefined && typeof v[key] !== 'string') return null;
  }
  if (v.statusCode != null && typeof v.statusCode !== 'number') return null;
  const info = v as unknown as ApiErrorInfo;
  // Some compatible services wrap policy rejections in a generic gateway error.
  if (contentRejected([info.code, info.errorType, info.raw].join(' '))) {
    return { ...info, message: '请求或生成结果被服务的内容审核拦截', suggestion: '请修改提示词或参考图后再提交。' };
  }
  return info;
}

export function errorSummary(error: unknown): string {
  return apiErrorInfo(error)?.message || (error instanceof Error ? error.message : String(error));
}

export function canRetryGeneration(status: string, error: unknown): boolean {
  if (status !== 'failed' && status !== 'interrupted') return false;
  const info = apiErrorInfo(error);
  const diagnostic = info ? [info.code, info.errorType, info.message, info.raw].join(' ') : String(error);
  // Gateways sometimes wrap a policy or quota rejection in a generic 429/5xx.
  const quota = /insufficient[ _-]quota|(?:spend|usage)[ _-]limit[ _-]exceeded|credit[ _-]balance[ _-]exhausted|额度不足|余额不足/i;
  if (info?.code === 'refusal' || info?.errorType === 'refusal' || /审核|审查|内容过滤/i.test(diagnostic) || contentRejected(diagnostic) || quota.test(diagnostic)) return false;
  if (!info) {
    return status === 'interrupted' || /连接服务或读取响应失败|等待服务响应超时|\b(?:ECONNRESET|ETIMEDOUT|ECONNREFUSED)\b/i.test(diagnostic);
  }
  if (info.stage === '下载生成图片' || info.stage === '校验或保存生成图片') return false;
  if (info.statusCode && info.statusCode >= 400 && info.statusCode < 500 && ![408, 429].includes(info.statusCode)) return false;
  const code = info.code || info.errorType || '';
  if (['network_error', 'request_timeout', 'rate_limit_exceeded', 'slow_down', 'server_error', 'server_is_overloaded'].includes(code)) return true;
  return (!code || code === 'rate_limit_error' || code === 'api_error') &&
    [408, 429, 500, 502, 503, 504].includes(info.statusCode ?? 0);
}

export function errorFields(info: ApiErrorInfo): [string, string][] {
  return [
    ['发生阶段', info.stage], ['提供商', info.provider], ['模型', info.model],
    ['请求端点', info.endpoint], ['HTTP 状态', info.statusCode == null ? '' : String(info.statusCode)],
    ['响应状态', info.responseStatus], ['错误码', info.code], ['错误类型', info.errorType],
    ['相关参数', info.param], ['请求 ID', info.requestId], ['响应 ID', info.responseId],
    ['Retry-After', info.retryAfter],
  ].filter((row): row is [string, string] => !!row[1]);
}

export function errorText(info: ApiErrorInfo): string {
  return [info.message, info.suggestion, ...errorFields(info).map(([label, value]) => `${label}：${value}`), '原始错误（已脱敏）：', info.raw].join('\n');
}
