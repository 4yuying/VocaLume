export {}
declare global {
  const VocaLumeCaptionFonts: {
    readonly options: readonly (readonly [string, string])[]
    readonly suggestions: readonly string[]
    language(code: unknown): string
    valid(choice: unknown): boolean
    normalize(choice: unknown): string
    localName(choice: unknown): string | undefined
    family(choice: unknown, code: unknown, dyslexia?: boolean): string | undefined
  }
}
