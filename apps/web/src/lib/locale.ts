import { defaultLocale, isLocale, type Locale } from '../i18n/config';

export const LOCALE_COOKIE = 'moxie_locale';

export function readLocaleCookie(cookieHeader: string | null | undefined): Locale {
  if (!cookieHeader) return defaultLocale;
  const m = cookieHeader.match(/(?:^|;\s*)moxie_locale=([^;]+)/);
  if (!m) return defaultLocale;
  const v = decodeURIComponent(m[1]);
  return isLocale(v) ? v : defaultLocale;
}

export function detectLocale(request: Request): Locale {
  const url = new URL(request.url);
  const q = url.searchParams.get('lang');
  if (q && isLocale(q)) return q;
  const cookie = request.headers.get('cookie');
  const fromCookie = readLocaleCookie(cookie);
  if (fromCookie !== defaultLocale) return fromCookie;
  // Accept-Language
  const al = request.headers.get('accept-language') ?? '';
  for (const part of al.split(',')) {
    const tag = part.split(';')[0].trim();
    if (!tag) continue;
    if (isLocale(tag)) return tag;
    const lower = tag.toLowerCase();
    if (lower === 'zh' || lower.startsWith('zh-cn') || lower.startsWith('zh-hans')) return 'zh-CN';
    if (lower.startsWith('zh-tw') || lower.startsWith('zh-hk') || lower.startsWith('zh-hant')) return 'zh-TW';
    const base = lower.split('-')[0];
    const map: Record<string, Locale> = { en:'en', es:'es', fr:'fr', de:'de', pt:'pt', ru:'ru', ar:'ar', vi:'vi', id:'id', ja:'ja', ko:'ko' };
    if (map[base]) return map[base];
  }
  return defaultLocale;
}

export function localeCookieSet(locale: Locale): string {
  return `${LOCALE_COOKIE}=${encodeURIComponent(locale)}; Path=/; Max-Age=31536000; SameSite=Lax`;
}
