export function protectNames(text: string, glossary?: Array<{source:string;target:string}>, terminology?: Array<{source:string;target:string}>, japanesePage?: boolean): {
  text: string; body: string;
  entries: Array<{source:string;target:string;token:string;start:number;end:number}>;
  restore(value:string):string; restorePartial(value:string):string;
};
export function alreadyTargetLanguage(text:string, from:string, to:string):boolean;
export function shouldTranslateReading(text:string, from:string, to:string):boolean;
export function shouldTranslateWriting(text:string, from:string):boolean;
export function isNonLinguisticText(text:string):boolean;
/** Script evidence only; not a classifier for languages sharing an alphabet. */
export function hasLanguageText(text:string, language:string):boolean;
export function termBoundary(text:string, start:number, end:number):boolean;
export function literalSpans(text:string):Array<{index:number;text:string}>;
