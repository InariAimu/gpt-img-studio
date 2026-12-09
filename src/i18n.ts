import { messages } from './i18n/messages.ts';
import type { Asset, Session } from './types';

export type Locale = 'zh-CN' | 'en' | 'ja';
export type LanguagePreference = Locale | 'system';
const storageKey = 'image-studio.language';
const listeners = new Set<() => void>();

export function resolveLocale(languages: readonly string[]): Locale {
  for (const tag of languages) {
    const language = tag.toLowerCase().split(/[-_]/)[0];
    if (language === 'zh') return 'zh-CN';
    if (language === 'en' || language === 'ja') return language;
  }
  return 'en';
}

function readPreference(): LanguagePreference {
  try {
    const stored = localStorage.getItem(storageKey);
    if (stored === 'zh-CN' || stored === 'en' || stored === 'ja') return stored;
  } catch { /* A session can still switch languages without local storage. */ }
  return 'system';
}

let preference = readPreference();
export const getLanguagePreference = () => preference;
function preferredLocale(): Locale {
  if (preference !== 'system') return preference;
  const system = typeof window !== 'undefined' && (window as Window & { __STUDIO_UI_LANGUAGES__?: string[] }).__STUDIO_UI_LANGUAGES__;
  const preferred = typeof navigator === 'undefined' ? [] : navigator.languages?.length ? navigator.languages : [navigator.language];
  return resolveLocale(system && system.length ? system : preferred);
}

let locale = preferredLocale();
export const getLocale = () => locale;
export const languageSnapshot = () => preference + '/' + locale;
export function subscribeLanguage(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
function refresh() {
  locale = preferredLocale();
  document.documentElement.lang = locale;
  listeners.forEach(listener => listener());
}
export function setLanguagePreference(next: LanguagePreference) {
  preference = next;
  try { localStorage.setItem(storageKey, next); } catch { /* Keep the in-memory preference. */ }
  refresh();
}
if (typeof window !== 'undefined') {
  refresh();
  window.addEventListener('languagechange', refresh);
  window.addEventListener('storage', event => {
    if (event.key === storageKey || event.key === null) { preference = readPreference(); refresh(); }
  });
}

export function tr(source: string, ...values: unknown[]): string {
  const locale = getLocale();
  const pair = locale !== 'zh-CN' && Object.hasOwn(messages, source) ? messages[source] : undefined;
  const template = pair ? pair[locale === 'ja' ? 1 : 0] : source;
  return values.length ? template.replace(/\{(\d+)\}/g, (slot, index) => index < values.length ? String(values[index]) : slot) : template;
}

export function providerDisplayName(provider: { id: string; name: string }): string {
  if (provider.id === 'legacy-image' && provider.name === '现有图像服务' ||
      provider.id === 'legacy-refine' && provider.name === '现有文本服务') return tr(provider.name);
  return provider.name;
}

export function sessionDisplayTitle(session: Pick<Session, 'title' | 'titleSource'>): string {
  return (session.titleSource === 'default' || !session.titleSource) &&
    ['新会话', '首次创作', '未命名会话'].includes(session.title) ? tr(session.title) : session.title;
}

export function assetModelLabel(asset: Asset): string {
  if (asset.demo && asset.model === '设计示例' ||
      asset.model === '本地导入' || asset.sketchSnapshot && asset.model === '草图快照') return tr(asset.model);
  return asset.model;
}
