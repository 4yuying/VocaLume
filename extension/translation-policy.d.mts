export class TranslationValidationError extends Error {}
export function polishChinese(source: string, translated: string): string;
export function validateTranslation(value: string, direction: string, source?: string,
  glossary?: Array<{source:string;target:string}>, liveCaption?: boolean, japanesePage?: boolean): string;
export function phraseTranslation(text: string, direction: string, knownNames?: readonly string[], greetingOnly?: boolean): string | undefined;
export function englishShortChatTranslation(text: string): string | undefined;
export function splitTranslationText(value: string, maxLength?: number): string[];
export function translateFormatted(value: string, to: string, translatePart: (value: string) => Promise<string>, parallel?: number): Promise<string>;
export function chatSlang(text: string, direction: string): {text: string, phrase?: string, finish?: (value: string) => string};
export function chatTerminology(text: string, direction: string, glossary?: {source: string, target: string}[]): {source: string, target: string}[];
