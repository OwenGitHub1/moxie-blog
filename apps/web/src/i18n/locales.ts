import type { Locale } from './config';
import { en, zhCN, zhTW, es, fr, de, pt, ru, ar, vi, id, ja, ko, type Messages } from './messages';

const map: Record<Locale, Messages> = {
  en,
  'zh-CN': zhCN,
  'zh-TW': zhTW,
  es,
  fr,
  de,
  pt,
  ru,
  ar,
  vi,
  id,
  ja,
  ko,
};

export function getMessages(locale: Locale): Messages {
  return map[locale] ?? en;
}

export type { Messages };
