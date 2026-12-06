// SenseVoice often emits letters separately when they are spelled in a Cantonese sentence.
export function joinSpelledInitials(text: string): string {
  if (!/\p{Script=Han}/u.test(text)) return text
  return text.replace(/(?<![A-Za-z0-9'])[a-z](?: +[a-z]){1,5}(?![A-Za-z0-9']| +[a-z]\b)/gi,
    letters => letters.replace(/ /g, '').toUpperCase())
}

