export class TranslationValidationError extends Error {}
export function validateTranslation(value: string, direction: string, source?: string,
  glossary?: Array<{source:string;target:string}>): string;
export function phraseTranslation(text: string, direction: string): string | undefined;
export function splitTranslationText(value: string, maxLength?: number): string[];
export function chatSlang(text: string, direction: string): {text: string, phrase?: string, finish?: (value: string) => string};
export function chatTerminology(text: string, direction: string, glossary?: {source: string, target: string}[]): {source: string, target: string}[];
