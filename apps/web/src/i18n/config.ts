export const locales = ['en', 'zh-CN', 'zh-TW', 'es', 'fr', 'de', 'pt', 'ru', 'ar', 'vi', 'id', 'ja', 'ko'] as const;
export type Locale = (typeof locales)[number];
export const defaultLocale: Locale = 'en';

export const localeMeta: Record<Locale, { name: string; native: string; dir: 'ltr' | 'rtl' }> = {
  en: { name: 'English', native: 'English', dir: 'ltr' },
  'zh-CN': { name: 'Chinese (Simplified)', native: '简体中文', dir: 'ltr' },
  'zh-TW': { name: 'Chinese (Traditional)', native: '繁體中文', dir: 'ltr' },
  es: { name: 'Spanish', native: 'Español', dir: 'ltr' },
  fr: { name: 'French', native: 'Français', dir: 'ltr' },
  de: { name: 'German', native: 'Deutsch', dir: 'ltr' },
  pt: { name: 'Portuguese', native: 'Português', dir: 'ltr' },
  ru: { name: 'Russian', native: 'Русский', dir: 'ltr' },
  ar: { name: 'Arabic', native: 'العربية', dir: 'rtl' },
  vi: { name: 'Vietnamese', native: 'Tiếng Việt', dir: 'ltr' },
  id: { name: 'Indonesian', native: 'Bahasa Indonesia', dir: 'ltr' },
  ja: { name: 'Japanese', native: '日本語', dir: 'ltr' },
  ko: { name: 'Korean', native: '한국어', dir: 'ltr' },
};

const localeSet = new Set<string>(locales);

export function isLocale(v: string): v is Locale {
  return localeSet.has(v);
}

export function normalizeLocale(v: string | null | undefined): Locale {
  if (!v) return defaultLocale;
  if (isLocale(v)) return v;
  const lower = v.toLowerCase();
  const exact = locales.find((l) => l.toLowerCase() === lower);
  if (exact) return exact;
  // common aliases
  if (lower === 'zh' || lower === 'zh-cn' || lower === 'zh-hans') return 'zh-CN';
  if (lower.startsWith('zh-tw') || lower.startsWith('zh-hk') || lower.startsWith('zh-hant')) return 'zh-TW';
  if (lower.startsWith('pt')) return 'pt';
  if (lower.startsWith('es')) return 'es';
  if (lower.startsWith('fr')) return 'fr';
  if (lower.startsWith('de')) return 'de';
  if (lower.startsWith('ru')) return 'ru';
  if (lower.startsWith('ar')) return 'ar';
  if (lower.startsWith('vi')) return 'vi';
  if (lower.startsWith('id')) return 'id';
  if (lower.startsWith('ja')) return 'ja';
  if (lower.startsWith('ko')) return 'ko';
  if (lower.startsWith('en')) return 'en';
  return defaultLocale;
}

export function localeFromPath(pathname: string): Locale {
  const seg = pathname.split('/').filter(Boolean)[0] ?? '';
  return isLocale(seg) ? seg : defaultLocale;
}

export function stripLocale(pathname: string): string {
  const seg = pathname.split('/').filter(Boolean)[0] ?? '';
  if (isLocale(seg)) {
    const rest = pathname.slice(seg.length + 1) || '/';
    return rest.startsWith('/') ? rest : `/${rest}`;
  }
  return pathname || '/';
}

export function withLocale(path: string, locale: Locale): string {
  const clean = path.startsWith('/') ? path : `/${path}`;
  if (locale === defaultLocale) return clean;
  return `/${locale}${clean === '/' ? '' : clean}`;
}

export function switchLocalePath(pathname: string, locale: Locale): string {
  return withLocale(stripLocale(pathname), locale);
}
