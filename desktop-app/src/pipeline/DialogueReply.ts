import { radioAnnouncement } from '../engines/japanese-game-context'

// Canonicalize only for comparison. Preserve the actual recognition for
// translation, including question markers, names, numbers and negation.
export function replyKey(raw: string): string {
  return raw.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '')
    .replace(/オ[ッー]?ケ[イー]?|お[っー]?け[ーぇえ]?|okay|ok/gu, 'オッケー')
    .replace(/分かっ|判っ/gu, 'わかっ').replace(/頑張/gu, 'がんば')
    .replace(/気付/gu, '気づ').replace(/確かに/gu, 'たしかに')
    .replace(/了解しました|りょうかい/gu, '了解')
    .replace(/(?:うん|はい)(?=わかった|いいね|了解|そうだね)/gu, '')
}

const concise = /^(?:すごい|凄い|惜しい|おしい|先に行って|こっち来て|そこにいる|任せろ|いったん引こう|一旦引こう|ナイスよ[ーぉ]?|はいはい|はい了解|了解|オッケー|なるほどね?|わかった|いいね|いいよ|大丈夫|助かる|ありがとう|がんばれ|待って|行こう|いける|行ける|いけたいけた|行けた行けた|任せて|頼む(?:で[いぃー]?)?|ナイス|そうだね|そうやね|そういうこと|マジか|本当だ|ほんとだ|あぶない|危ない|逃げて|下がって|ちょっと待って|ごめんね|任せた|了解です|助けて)$/u
const ending = /(?:れる|した|ました|った|います|てる|ってる|てね|てくる|ようか|いるよ|いない|てない|行くよ|いくよ|行こう|ほしい|ほしいな|ほしいよ|あるよ|いてね|ろう|なるよ|たよ|だね|だよ|でいいよ|ていいよ|たほうがいい|た方がいい|しますか|ですか|ますか|だっけ|だな|ですね|よね|てくれ|てください|じゃない|やばい|いける|行ける|られる|できる|れるよ|見て|来て|させて|待って|取って|守って|帰って|逃げて|やめて|助けて|行って|出て|頑張って|がんばって)$/u

export function echoed(reply: string, other: string): boolean {
  const key = replyKey(reply), line = replyKey(other)
  if (!key || line.includes(key)) return true
  // A repeated word or a clipped acknowledgement in a longer caption.
  const unit = key.replace(/^(.{2,8})\1+$/u, '$1').replace(/^(頼む)で[ぃいー]?$/u, '$1')
  if (line.includes(unit)) return true
  if (key.length < 4) return false
  if ((key.startsWith('右') && line.includes('左'+key.slice(1))) ||
      (key.startsWith('左') && line.includes('右'+key.slice(1)))) return false
  let hits = 0
  for (let i = 1; i < key.length; i++) if (line.includes(key.slice(i-1,i+1))) hits++
  return hits / (key.length - 1) >= .5
}

export function possibleTurn(text: string, nearby: string): boolean {
  if (!nearby.trim() || !text || radioAnnouncement(text) || echoed(text,nearby)) return false
  const key = replyKey(text)
  // Two complete acknowledgements can be a single utterance. Neither
  // may already be present on the foreground or a previous subtitle.
  const pair = /^(なるほどね?|わかった|はい|了解|うん|確かに|たしかに)(オッケー|ありがとう|わかった|了解|大丈夫|助かる)$/u.exec(key)
  if (pair) return pair[1] !== pair[2] && !echoed(pair[1],nearby) && !echoed(pair[2],nearby)
  // Acknowledgement immediately followed by a tactical response. Do
  // not accept just its prefix or complete a cut-off instruction.
  if (/^(?:オッケー|了解|うん|はい)(?:見てるよ?|見てます|行くよ|行きます|こっち見る|下がるよ|待ってるよ)$/u.test(key)) return true
  if (concise.test(key) || /^(?:はー*い|オッケー|了解)(?:行きます|いきます|行けます|向かいます|行くよ|わかった|わかりました|任せて)$/u.test(key)) return true
  return key.length >= 5 && key.length <= 27 && /[ぁ-ん]/u.test(key) && ending.test(key) &&
    !/(.{1,4})\1{2,}|[0-9]|ご視聴|登録|字幕|配信|リーダー|秒後|リング|展開|発見|表示|発射|輸送|召喚|シールドを|お見せ|リチャージ|リロード|アナウンス|さん|ちゃん|くん/u.test(key)
}

// Two different cuts must agree on the whole phrase. In particular, a
// stable suffix never licenses guessing the rest of a tactical instruction.
export function corroboratedTurn(text: string, check: string, nearby: string): boolean {
  if (!possibleTurn(text,nearby) || !possibleTurn(check,nearby) || /[?？]/u.test(text) !== /[?？]/u.test(check)) return false
  const key = (s: string) => replyKey(s).replace(/^(頼む)で[ぃいー]?$/u,'$1')
  return key(text) === key(check)
}

// Padding and trimming the same mixture can repeat the same hallucination.
// Treat formal boilerplate with particular caution. For a long sentence,
// use an actual channel as independent evidence when the separator has one.
export function supportedMixture(text: string, voices: readonly string[]): boolean {
  const key = replyKey(text)
  if (/ありがとうございま(?:す|した)|よろしくお願い(?:します|致します)|お疲れさまでした|お疲れ様でした|ご覧いただき/u.test(key)) return false
  if (key.length < 8 || !voices.length) return true
  return voices.some(voice => {
    const line = replyKey(voice)
    if (line === key) return true
    if (/[0-9一二三四五六七八九十]|ない|なかった|ません|だめ|ダメ|違う|禁止/u.test(key + line)) return false
    return line.includes(key.slice(0,4)) && line.includes(key.slice(-4))
  })
}

// A short isolated acknowledgement can be included again in the next
// overlapping window, now with additional words. Compare in the same
// direction as publication and fold kana/Latin variants of OK.
export function repeatsPublished(reply: string, previous: string): boolean {
  const earlier = replyKey(previous), current = replyKey(reply)
  return earlier.length >= 6 && current.startsWith(earlier)
}

// A short cut and its padded version come from the same waveform. A
// new katakana noun should also survive a wider decoding. A cut against
// a stock character line cannot use that line as the teammate anchor.
export function supportedCut(text: string, full: string, other: string, adjacent: readonly string[]): boolean {
  const key = replyKey(text)
  const noun = key.match(/[ァ-ヶー]{4,}/u)?.[0]
  if (radioAnnouncement(other) && !concise.test(key)) return false
  if (!noun || noun === 'オッケー' || concise.test(key)) return true
  return [full, ...adjacent].some(line => replyKey(line).includes(noun))
}
