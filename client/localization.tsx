import { createContext, useContext, type ReactNode } from "react";
import type { Language } from "../shared/display";
import { vietnamese } from "./vietnamese";

export type Translator = (message: string, values?: Readonly<Record<string, string | number>>) => string;

const english: Translator = (message, values) => interpolate(message, values);
const vietnameseTranslator: Translator = (message, values) =>
  interpolate(Object.hasOwn(vietnamese, message) ? vietnamese[message]! : message, values);
const TranslatorContext = createContext(english);

function interpolate(message: string, values?: Readonly<Record<string, string | number>>): string {
  return values ? message.replace(/\{(\w+)\}/g, (placeholder, key: string) =>
    Object.hasOwn(values, key) ? String(values[key]) : placeholder) : message;
}

export function translator(language?: Language): Translator {
  return language === "vi" ? vietnameseTranslator : english;
}

export function LanguageProvider({ language, children }: { language?: Language; children: ReactNode }) {
  return <TranslatorContext.Provider value={translator(language)}>{children}</TranslatorContext.Provider>;
}

export function useTranslator(): Translator {
  return useContext(TranslatorContext);
}
