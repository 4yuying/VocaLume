export function validExcerpt(value: unknown, from: string): value is string {
  if (typeof value !== 'string') return false
  if (from === 'ja') return value.length >= 6 && value.length <= 56 &&
    /[\p{Script=Hiragana}\p{Script=Katakana}]/u.test(value) &&
    /^[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}々ー、。！？・ ]+[。！？]$/u.test(value)
  return from === 'en' && /^[A-Z][a-zA-Z ',!?().&’–—-]{5,110}[.!?]$/u.test(value)
}
