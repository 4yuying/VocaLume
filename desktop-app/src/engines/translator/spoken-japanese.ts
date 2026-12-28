/**
 * Resolve informal Japanese message boundaries for local speech translation.
 * Keep the transcript untouched. A bare って can also mark a topic, a name
 * or a request. Only expand a closed predicate followed by an incoming
 * message and a complete delivery verb. No ambiguous sender is supplied.
 */
const delivered = /^([^「」『』“”"、。！？!?\n]{2,90}(?:ました|でした|します|です|だった|った|した|ない|だよ|ます|ません|てる|だって|いよ|るよ|たよ))って[ \t]*(LINE|メール|メッセージ|連絡|通知|DM)(?:が)?(来る|来た|来ます|来ました|くる|きた|きます|きました|届く|届いた|届きます|届きました)([。！!]?)$/iu

// Resolve just the complete two-clause instruction. Keep both verbs, any
// explicit object and the reason marker. The speaker is not necessarily the
// person being asked to get something ready. Leave an unfinished turn, a
// statement of ability/progress or a reported request to the ordinary path.
function completedRequest(text: string): string | undefined {
  const match = /^((?:これ|それ|あれ|ここ|そこ|あそこ)(?:[をはにも]?[一-龯々]{1,6}[ぁ-ん]{0,5}(?:[てで]おいて|[とど]いて)|を[ぁ-ん]{2,5}[てで]おいて))[、,]まだ((?:[一-龯々]{1,5}を)?)([一-龯々]{1,6}[ぁ-ん]{0,3})(ない(?:から|ので)[。！!])$/u.exec(text)
  if (!match) return
  const [, request, object, verb, suffix] = match
  // Only add a strong "prepare first" cue when the verb boundary is clear.
  // Long okurigana, a short kana-only stem and an isolated, contracted
  // しといて can change the sense of the action. Keep the previous reading.
  if (/[一-龯々][ぁ-ん]{2,}(?:[てで]おいて|[とど]いて)$/u.test(request) ||
      /を[ぁ-ん]{1,2}[てで]おいて$/u.test(request) ||
      (!object && /^(?:これ|それ|あれ|ここ|そこ|あそこ)[一-龯々]しといて$/u.test(request))) return
  if (!/[わかがさたなばまらし]$/u.test(verb) ||
      /[をがはに]|なく|なら|まで|限ら|まら|わら|分から|判ら|知ら|動か|続け|届か|てい|でい|足り|ずっと|また|今|あと/u.test(verb) ||
      /っていう|させ|られ|なく|ない|ばかり|なら|[がはをに][ぁ-ん]+[とど]いて$/u.test(request)) return
  const prepared = request.replace(/([とど])いて$/u, (_, kana: string) =>
    (kana === 'と' ? 'て' : 'で') + 'おいて')
  // Make the preparatory sense of 〜ておいて explicit without inventing
  // a speaker, a recipient, a different verb or a completed action.
  return '先に' + prepared + '。当面は' + object + verb + suffix
}

export function spokenModelInput(text: string): string {
  // In an isolated request, まだ modifies the prohibition. Supply a
  // natural time anchor in Japanese so "not yet" is not read as "again".
  // Avoid reported speech and any clause where a noun could be modified.
  if (/^まだ(?:(?:[一-龯々ァ-ヶー]{1,10})(?:を|に|へ|から))?[一-龯々ぁ-んァ-ヶー]{1,12}ないで(?:ください|下さい)[。！!]?$/u.test(text) &&
      !/まだまだ|って|なら|ない.+ないで|まで|ずっと|決して|二度と|ため|ので|たら|ても|い[一-龯]|ほしい|けど|しか|ぬ[一-龯]|まま|[がは]|ば|だと|今|あとで|また|続け/u.test(text)) {
    return '今は' + text
  }
  const completed = completedRequest(text)
  if (completed) return completed
  // An unquoted request to leave something ready can be followed by a
  // reason in the negative non-past. Disambiguate the time, never the
  // subject, noun or verb. Keep ability, past and embedded negatives out.
  const request = /^((?:これ|それ|あれ|ここ|そこ|あそこ)[をはにも]?[一-龯々][ぁ-ん]{0,5}(?:[てで]おいて|[とど]いて)[、,])まだ([一-龯々]{1,5}[ぁ-ん]{0,3})ない(?:から|ので)[。！!]?$/u.exec(text)
  if (request && !/まで|って|なく|なら|よう|たい|ずっと|てい|でい|[がはを]|[えけげせぜてでねへべぺめれ]$|今|あと|また|続け|限ら|足り/u.test(request[2])) {
    // Uncontract the preparatory verb for the local model only.
    // Keep its verb, spelling, time, polarity, object and punctuation.
    const prepared = request[1].replace(/([とど])いて([、,])$/u, (_, kana: string, comma: string) =>
      (kana === 'と' ? 'て' : 'で') + 'おいて' + comma)
    // In a complete request, marking a clause boundary helps the model
    // distinguish an instruction from a statement about the past. Require
    // an explicit stop and an unambiguous いて / して / んで inflection.
    // Keep short stems, clipped っ and unclosed turns intact. Do not add
    // a speaker, a politeness particle or another translation request.
    if (/[。！!]$/u.test(text) && /(?:[いし]て|んで)おいて[、,]$/u.test(prepared)) {
      return prepared.slice(0, -1) + '。今は' + text.slice(request[1].length)
    }
    return prepared + '今は' + text.slice(request[1].length)
  }
  const message = delivered.exec(text)
  if (!message || /って|と言|とい[うっ]|https?:/iu.test(message[1])) return text
  const [, quote, raw, verb, end] = message
  const channel = /^(?:line|dm)$/iu.test(raw) ? raw.toUpperCase() : raw
  return `「${quote}」という${channel}が${verb}${end || '。'}`
}

// A short, self-contained direct quote is a different voice from the
// narrator. Keep the narrator's context when a referent needs it.
export function independentMessage(text: string): boolean {
  const incoming = delivered.exec(text)
  if (!incoming || /って|と言|とい[うっ]|https?:|[こそあ]れ|[こそあ]の|[こそあ]っち|同じ|さっき|例の|(?:私|彼|僕|あの人|前の)|(?:様|さん|くん|ちゃん)/iu.test(incoming[1])) return false
  return incoming[1].length <= 30
}

// Japanese often leaves the subject out of a description of someone's
// habits. Preserve that omission in Chinese rather than guessing who spoke.
export function spokenSubject(source: string, target: string): string {
  if (!/^(?:[こそ]ういう|ああいう|[こそあ]んな).{1,30}人(?:では|じゃ)(?:ない|ありません)(?:から|ので)?[、。！!]?$/u.test(source) ||
      /私|僕|俺|わたし|ぼく|おれ|自分|[「」『』。、！？!?]/u.test(source.slice(0,-1))) return target
  return target.replace(/^(因為|所以|畢竟|由於)?我(?=並?不是(?:那|這)種)/u, '$1')
}

// Remove only padding that surrounds a restored, non-personal Han term.
// Never strip spaces in the glossary, Latin names, numbers, or punctuation.
export function spokenSpacing(value: string, terms: readonly {target: string}[]): string {
  if (!value.includes(' ')) return value
  for (const {target} of terms) {
    if (!/^\p{Script=Han}+$/u.test(target)) continue
    value = value.replace(new RegExp('(?<=\\p{Script=Han}) +(?=' + target + ')|(?<=' + target + ') +(?=\\p{Script=Han})', 'gu'), '')
  }
  return value
}
