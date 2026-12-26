import { en } from './en';
import { bn } from './bn';
// Add a language: create a file shaped like en.ts and register it here.
export const dictionaries = { en, bn } as const;
export type UiLang = keyof typeof dictionaries;
export type Dict = typeof en;
export const uiNames: Record<UiLang, string> = { en: 'English', bn: 'বাংলা' };
