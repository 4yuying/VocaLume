// Clear only a short acknowledgement repeated verbatim at the start of
// a final line. A name, a quotation, a question or a tactical call stays.
export function absorbedAcknowledgement(answer: string, primary: string): boolean {
  const compact = (s: string) => s.normalize('NFKC').trim().replace(/[、,。.!！\s]+$/u, '')
  const token = compact(answer)
  if (!/^(?:了解|なるほど|オッケー|わかった)$/u.test(token)) return false
  const line = compact(primary)
  if (!line.startsWith(token)) return false
  const tail = line.slice(token.length).replace(/^[、,。.!！\s]+/u, '')
  return !tail || /^(?:まだ|もう|次|今|俺|僕|私|これ|それ|ここ|そこ|じゃあ|では行|行きます|しました|です)/u.test(tail)
}
