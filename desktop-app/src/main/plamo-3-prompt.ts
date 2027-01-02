import { pageParts } from './page-prompt'
import { validExcerpt } from './page-excerpt'
import { gameCaptionTerms } from '../engines/japanese-game-context'
import type { LlamaText } from 'node-llama-cpp'
import { selectApplicableGlossary } from '../engines/translator/glossary-utils'

const JA_KO_LIVE_TERMS = [
  { source: '枠を取り直して', target: '방송을 다시 켜고' },
  { source: '枠取り直して', target: '방송을 다시 켜고' },
  { source: '枠を取り直す', target: '방송을 다시 켜다' },
  { source: '枠取り直す', target: '방송을 다시 켜다' },
  { source: 'スパチャ', target: '슈퍼챗' },
  { source: '初見さん', target: '처음 오신 시청자' },
  { source: '雑談枠', target: '잡담 방송' },
  { source: '回線落ち', target: '인터넷 연결 끊김' },
  { source: 'クールタイム', target: '쿨타임' }
]

// Viewer slang PLaMo 3 misread without a glossary: メン限 as 面限定, てぇてぇ as
// 嘟囔, and 赤スパ left in kana. 同接 also counts players on a game server, so
// it names people online rather than viewers, in the Taiwan form 線上 that
// normalizeTaiwanChinese would produce from 在線.
const JA_ZH_LIVE_TERMS = [
  { source: 'サーマルシャツ', target: '保暖衣' },
  { source: 'サーマルグリス', target: '散熱膏' },
  { source: 'サーマルペースト', target: '散熱膏' },
  { source: 'スパチャ', target: '超級留言' },
  { source: '赤スパ', target: '紅色超級留言' },
  { source: '初見さん', target: '第一次來的觀眾' },
  { source: '常連さん', target: '常來的觀眾' },
  { source: '雑談枠', target: '聊天直播' },
  { source: 'メン限', target: '會員限定' },
  { source: '同接', target: '同時線上人數' },
  { source: '凸待ち', target: '凸待' },
  { source: 'てぇてぇ', target: '好尊' }
]

/** A livestream term for one language pair. `match` finds it in the input
 * (default: the literal source); `when` must also match the input and `unless`
 * must not, for words that also have an everyday meaning. */
interface LiveTerm { source: string; target: string; match?: RegExp; when?: RegExp; unless?: RegExp }

// 방송국, 방송사, TV and news are broadcasting, not a creator's stream.
const KO_BROADCASTING = /방송(?:국|사|인)|TV|티비|텔레비전|뉴스|드라마|라디오|예능/iu
// 방종 is also a word for self-indulgence; ending a stream is said as a verb.
const KO_END_STREAM = /방종(?:할|합|하|했|각)/u
// 클립 is also a paper clip; a stream clip is made, cut, uploaded or thanked for.
const KO_CLIP = /클립.{0,6}(?:만들|따|올|편집|영상|감사|고마)|(?:방송|영상).{0,8}클립/u
// コメント is 채팅 in a live chat, but 댓글 under a video or post.
const JA_LIVE_COMMENT = /配信|枠|スパチャ|リスナー|読|拾/u
const JA_VIDEO_COMMENT = /動画|コメント欄|投稿|記事|ブログ/u
// アーカイブ is a stream archive only when it is being watched.
const JA_WATCH_ARCHIVE = /配信|見|観|リアタイ/u
// 聯動 is also a mechanical linkage.
const ZH_COLLAB = /直播|開台|主播|頻道|實況/u
// 숲 is a forest; SOOP (the former AfreecaTV) is where someone streams.
const KO_SOOP = /숲\s?(?:TV|티비)|숲.{0,8}(?:방송|라이브|스트리밍|별풍선)/u
// ママ is the artist who drew a VTuber's model only when drawing is mentioned.
const JA_ARTIST_MAMA = /描|衣装|立ち絵|モデル|イラスト|デザイン/u
// マシュマロ is the anonymous question box only when messages are read or sent.
const JA_MARSHMALLOW = /読|届|送|募集|返信|答/u
// "members" are channel members only in a welcome or a members-only mention.
const EN_MEMBERS = /\b(?:new|welcome|members?[- ]only|membership)\b/iu
const EN_GAME_MODS = /\b(?:game\s+mods?|mods?\s+for\s+(?:the|this|my|our)\s+game|(?:install|download)(?:s|ed|ing)?(?:\s+[\w-]+){0,3}\s+mods?)\b/iu
const EN_STREAM_HABITAT = /(?<!\blive[ -])\bstream\b(?=\s+(?:is\s+(?:full of|home to)|contains|has)\s+(?:(?:a lot of|many|wild)\s+)*(?:trout|salmon)\b)/iu
const latin = (pattern: string) => new RegExp(`(?<![A-Za-z])(?:${pattern})(?![A-Za-z])`, 'iu')

// A hint affects the whole line. Withhold it if any occurrence means listening.
// PLaMo receives zh for both languages, including short replies such as 聽日見.
const listeningPhrase = /[聽听]日(?:文(?!化)|[語语本劇剧]|常(?:會話|会话|對話|对话))/u
const tomorrowJa = { source: '聽日', target: '明日', unless: listeningPhrase }
const tomorrowEn = { source: '聽日', target: 'tomorrow', unless: listeningPhrase }

/** Measured on PLaMo 3 0.8B: each entry corrects a word the model got wrong
 * without it (합방 as 合併, 방종 as 放鬆 or "go to bed", メン限 as "men",
 * 超級留言 as 素敵なコメント, 我推 as "my push"). Words it already translated
 * well (配信 → 방송, stream → 直播, 구독, 시청자) are left out, since an
 * unneeded entry only adds a chance of a worse sentence. See
 * docs/retests/2026-12-06-multilingual-live-terms.md. */
const LIVE_TERMS: Record<string, LiveTerm[]> = {
  'yue-ja': [tomorrowJa],
  'yue-en': [tomorrowEn],
  'ko-zh': [
    { source: '치지직', target: 'CHZZK' },
    { source: '숲', target: 'SOOP', when: KO_SOOP },
    { source: '버튜버', target: 'VTuber' },
    { source: '도네', target: '斗內' },
    { source: '치즈 후원', target: '起司贊助' },
    { source: '노래 방송', target: '歌回' },
    { source: '저챗', target: '雜談直播' },
    { source: '킹받', target: '超火大' },
    { source: '방송', target: '直播', unless: KO_BROADCASTING },
    { source: '채팅', target: '聊天室' },
    { source: '슈퍼챗', target: '超級留言' },
    { source: '다시보기', target: '直播存檔' },
    { source: '합방', target: '聯動直播' },
    { source: '최애', target: '最推' },
    { source: '덕질', target: '追星' },
    { source: '방종', target: '關台', when: KO_END_STREAM },
    { source: '멤버십 전용', target: '會員限定' },
    { source: '클립', target: '精華剪輯', when: KO_CLIP }
  ],
  'ko-ja': [
    { source: '치지직', target: 'CHZZK' },
    { source: '숲', target: 'SOOP', when: KO_SOOP },
    { source: '버튜버', target: 'VTuber' },
    { source: '도네', target: '投げ銭' },
    { source: '노래 방송', target: '歌枠' },
    { source: '저챗', target: '雑談配信' },
    { source: '방송', target: '配信', unless: KO_BROADCASTING },
    { source: '채팅', target: 'コメント' },
    { source: '슈퍼챗', target: 'スパチャ' },
    { source: '다시보기', target: 'アーカイブ' },
    { source: '합방', target: 'コラボ配信' },
    { source: '방종', target: '配信終了', when: KO_END_STREAM },
    { source: '멤버십 전용', target: 'メン限' },
    { source: '클립', target: '切り抜き', when: KO_CLIP }
  ],
  'ko-en': [
    { source: '치지직', target: 'CHZZK' },
    { source: '숲', target: 'SOOP', when: KO_SOOP },
    { source: '버튜버', target: 'VTuber' },
    { source: '방송', target: 'stream', unless: KO_BROADCASTING },
    { source: '다시보기', target: 'VOD' },
    { source: '합방', target: 'collab stream' },
    { source: '방종', target: 'end the stream', when: KO_END_STREAM }
  ],
  'ja-ko': [
    { source: 'コメント', target: '채팅', when: JA_LIVE_COMMENT, unless: JA_VIDEO_COMMENT },
    { source: '推し活', target: '덕질' },
    // 推して and 推した are the ordinary verb (to push, to recommend).
    { source: '推し', target: '최애', match: /推し(?![てたまなつ活])/u },
    { source: 'アーカイブ', target: '다시보기', when: JA_WATCH_ARCHIVE },
    { source: '切り抜き', target: '클립' },
    { source: 'コラボ配信', target: '합방' },
    { source: '同接', target: '동시 시청자' },
    { source: 'メン限', target: '멤버십 전용 방송' }
  ],
  'ja-zh': [
    { source: '切り抜き', target: '精華剪輯', when: /配信|動画|チャンネル|アーカイブ|投稿|公開/u, unless: /新聞|雑誌|写真|画像|切り抜き方/u },
    { source: 'メンバー登録', target: '加入會員', when: /初見|配信|チャンネル|スパチャ/u },
    { source: '初見', target: '第一次來看', when: /メンバー登録|チャンネル登録/u, unless: /ゲーム|プレイ|ボス|攻略/u },
    { source: '雑談枠を取', target: '開聊天直播', match: /雑談枠を取(?:る|ります|って|った)/u },
    { source: 'コメント', target: '留言', when: /声|聞こえ|音量|マイク|配信/u, unless: JA_VIDEO_COMMENT },
    // マイク can also be a personal name (Mike) or the start of マイクロ.
    { source: 'マイク', target: '麥克風', when: /マイク(?:の?(?:音|設定|ゲイン|ミュート)|[はをが](?:そのまま|ミュート|使|調整|切|オン|オフ))/u,
      unless: /マイク(?:さん|くん|君|氏|ちゃん|ロ|・)/u },
    { source: 'にじさんじ', target: '彩虹社' },
    { source: 'ぶいすぽっ！', target: 'VSPO!', match: /ぶいすぽっ?[！!]?/u },
    { source: 'ママ', target: '繪師媽媽', when: JA_ARTIST_MAMA },
    { source: '3Dお披露目', target: '3D披露直播' },
    { source: '箱推し', target: '箱推' },
    { source: 'オフコラボ', target: '線下聯動' },
    { source: 'マシュマロ', target: '棉花糖提問箱', when: JA_MARSHMALLOW },
    { source: 'モデレーター', target: '管理員' },
    { source: '待機所', target: '待機室' },
    // A chat greeting; このゲームは初見です is about playing something new.
    { source: '初見です', target: '第一次來看', match: /^初見です/u },
    // それな agrees with the previous message; the model read it as 那個.
    { source: 'それな', target: '沒錯', match: /^それな/u },
    // Chat laughter (草, 草草): only at the end and not part of a word like 薬草.
    { source: '草', target: '笑死', match: /(?<!\p{Script=Han})草+(?=[wｗ!！]*$)/u }
  ],
  'ja-en': [
    { source: '切り抜き', target: 'clip' },
    { source: '同接', target: 'concurrent viewers' },
    { source: 'アーカイブ', target: 'VOD', when: JA_WATCH_ARCHIVE },
    { source: 'メン限', target: 'members-only stream' },
    { source: '初見さん', target: 'first-time viewers' }
  ],
  'zh-ko': [
    { source: '開live', target: '방송' },
    // Chat sign-offs came out in the plain form (수고했다, 잘 자), rude to a streamer.
    { source: '辛苦了', target: '수고하셨어요' },
    { source: '晚安', target: '안녕히 주무세요' },
    { source: '直播存檔', target: '다시보기' },
    { source: '我推', target: '최애' },
    { source: '超級留言', target: '슈퍼챗' },
    { source: '聯動直播', target: '합방' },
    { source: '精華剪輯', target: '클립' }
  ],
  'zh-ja': [
    // Cantonese chat, which arrives as Chinese.
    { source: '唔該晒', target: 'ありがとうございます' },
    { source: '開live', target: '配信' },
    { source: '打機', target: 'ゲーム' },
    tomorrowJa,
    { source: '超級留言', target: 'スパチャ' }
  ],
  'zh-en': [
    // PLaMo 3 read 開台 in a short chat line as a product launch.
    // A first visit came out as a title, My First Visit.
    { source: '我第一次來', target: "I'm here for the first time", match: /^我第一次[來来]/u },
    { source: '開台', target: 'go live', match: /開[台臺]/u, unless: /電視|電臺|電台|燈/u },
    tomorrowEn,
    { source: '超級留言', target: 'Super Chat' },
    { source: '直播存檔', target: 'VOD' },
    { source: '聯動', target: 'collab', when: ZH_COLLAB },
    { source: '我推', target: 'oshi' }
  ],
  'en-zh': [
    { source: 'background music', target: '背景音樂', match: latin('background music') },
    { source: 'muted', target: '靜音',
      match: /(?<=\b(?:music|audio|sound|mic|microphone) (?:is|was|remains|stays) )muted\b/iu },
    { source: 'overlay', target: '浮動視窗', match: latin('overlay'),
      when: /\b(?:subtitles?|captions?|obs|microphone|livestream|streaming)\b/iu, unless: /\b(?:map|image|video layer|photoshop)\b/iu },
    { source: 'patch', target: '修補程式', match: latin('patch'), when: /\b(?:bug|fix(?:es|ed)?|software|install|update|version|overlay)\b/iu, unless: /garden|fabric|clothes|skin|eye patch/iu },
    // Short chat lines alone once came back as 溪流 (a creek); 4.7.0 measured that.
    { source: 'stream', target: '溪流', match: EN_STREAM_HABITAT },
    { source: 'stream', target: '直播', match: latin('(?:live ?)?stream'), unless: /\b(?:river|creek|water|bank|mountain|fish\w*|forest|data|bytes?|file)\b/iu },
    { source: 'raid', target: '突襲', match: latin('raid(?:s|ed)?') },
    { source: 'lurking', target: '潛水', match: latin('lurk(?:ing|er|ers)?') },
    { source: 'moderators', target: '管理員', match: latin('moderators?') },
    { source: 'mods', target: '模組', match: latin('mods?'), when: EN_GAME_MODS },
    { source: 'mods', target: '管理員', match: latin('mods?'), unless: EN_GAME_MODS },
    { source: 'bits', target: '小奇點', match: /(?<![A-Za-z])bits(?![A-Za-z])/u, when: /\b(?:thanks?|thank you|cheer|for the)\b/iu },
    { source: 'gifted subs', target: '贈送訂閱', match: latin('gift(?:ed)? subs?') },
    { source: 'members', target: '會員', match: latin('members?'), when: EN_MEMBERS },
    { source: 'superchat', target: '超級留言', match: latin('super ?chats?') },
    { source: 'VOD', target: '直播存檔', match: latin('VODs?') },
    { source: 'collab', target: '聯動直播', match: latin('collabs?') }
  ],
  'en-ja': [
    { source: 'superchat', target: 'スパチャ', match: latin('super ?chats?') },
    { source: 'VOD', target: 'アーカイブ', match: latin('VODs?') }
  ],
  'en-ko': [
    { source: 'VOD', target: '다시보기', match: latin('VODs?') },
    { source: 'collab', target: '합방', match: latin('collabs?') }
  ]
}

const pairLanguage = (code: string) => code.toLowerCase().split('-')[0]

/** Livestream terms for the pairs beyond Japanese to Traditional Chinese, as
 * they occur in `text`. The glossary source is the text as written, so a
 * capitalised "Super Chat" is matched by the model. Longer terms take their
 * span first: 推し活 is one term, not 推し + 活. */
export function plamoLiveTerms(text: string, from: string, to: string): Array<{ source: string; target: string }> {
  const pair = `${pairLanguage(from)}-${pairLanguage(to)}`
  const entries = LIVE_TERMS[pair] ?? []
  const taken: Array<[number, number]> = []
  const terms: Array<{ source: string; target: string }> = []
  // Both small models can conflate "not quiet" and "not loud". Keep an
  // explicit condition or statement intact. Leave questions and quotes alone.
  if (pair === 'ja-zh' && !/[「」『』“”"]/u.test(text)) {
    const volume = /(?<=^|[\s、。！？!?]|マイクの|配信の|ゲームの|BGMの|ぼくの|僕の|私の)(音量|音|声)[がは](小さ|大き)く(ないなら(?:ば)?|なければ|ない(?=よ(?:[。！!]|$)|[。！!]))/gu
    for (const [source, subject, size, ending] of text.matchAll(volume)) {
      const target = (ending === 'ない' ? '' : ending === 'なければ' ? '只要' : '如果') +
        (subject === '音量' ? '音量' : '聲音') + (size === '小さ' ? '不小' : '不大')
      if (!terms.some(term => term.source === source)) terms.push({ source, target })
    }
  }
  for (const entry of [...entries].sort((a, b) => b.source.length - a.source.length)) {
    if (entry.when && !entry.when.test(text)) continue
    if (entry.unless?.test(text)) continue
    const pattern = new RegExp(entry.match?.source ?? entry.source.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&'), `${entry.match?.flags.replace('g', '') ?? 'u'}g`)
    for (const found of text.matchAll(pattern)) {
      const start = found.index ?? 0, end = start + found[0].length
      if (taken.some(([a, b]) => start < b && end > a)) continue
      taken.push([start, end])
      if (!terms.some(term => term.source === found[0])) terms.push({ source: found[0], target: entry.target })
    }
  }
  return terms
}

const LIVE_RESTART = /(?:枠を?取り直(?:す|して|そう))/u
const NON_STREAM_FRAME = /予約|病院|OCR|認識範囲|選択範囲|画面の枠|額縁/iu

const tag = '<|plamo:tag|>'
const msg = '<|plamo:msg|>'
const lang = '<|plamo:key|>lang<|plamo:val|>'

function plamoLanguage(code: string): string {
  const normalized = code.trim().toLowerCase().replaceAll('_', '-')
  if (/^zh-(?:tw|hk|mo|hant)(?:-|$)/u.test(normalized)) return 'zh-hant'
  if (/^zh-(?:cn|sg|hans)(?:-|$)/u.test(normalized)) return 'zh-hans'
  return normalized === 'zh' ? 'zh-hant' : normalized
}

export function plamoTraditionalCaptionTerms(text: string, from: string, to: string) {
  if (pairLanguage(from) !== 'ja' || plamoLanguage(to) !== 'zh-hant') return []
  const terms = selectApplicableGlossary(text, JA_ZH_LIVE_TERMS) ?? []
  // A scheduled stream can be mistranslated as a software release. Keep
  // distribution, news and media releases out of this sense of 配信.
  if (/(?:今日|明日|今夜|今週|来週|曜日|[0-9０-９]時|夜|朝).{0,12}配信(?:し|を|は|する|が|です)/u.test(text) &&
      !/更新|アプリ|ソフト|データ|放送|動画|音楽|楽曲|アルバム|映画|ドラマ|アニメ|ニュース|通知|新作|商品|配信予定の|メール|ゲームを|リリース|パッチ|アップデート|配信され/u.test(text)) {
    terms.push({ source: '配信', target: '直播' })
  }
  if (/雑談枠を取(?:る|ります|って|った)/u.test(text)) {
    const index = terms.findIndex(term => term.source === '雑談枠')
    if (index >= 0) terms.splice(index, 1)
  }
  const restart = text.match(LIVE_RESTART)?.[0]
  if (restart && /配信|放送|すぐ戻る/u.test(text) && !NON_STREAM_FRAME.test(text)) {
    return [...terms, { source: restart, target: '重開直播' }]
  }
  return terms
}

export interface Plamo3HistorySegment { source: string; translated: string }

/** Most recent caption pairs given to the model, newest kept first. */
export const PLAMO_HISTORY_SEGMENTS = 2
/** Combined source and translation characters of those pairs. */
export const PLAMO_HISTORY_CHARACTERS = 240

const bigrams = (text: string): Set<string> => {
  const characters = [...text.replace(/[\s\p{P}]/gu, '')]
  return new Set(characters.slice(1).map((character, index) => characters[index] + character))
}

/** A previous line worded almost like the current one acts as a template, not
 * context: measured with PLaMo 3, its translation was copied together with its
 * tense (しまいました for しまいます). Short replies that echo a question's verb
 * (できましたか？ → できました。) stay, because that context resolves them. */
export function nearDuplicateCaption(previous: string, current: string): boolean {
  const a = bigrams(previous), b = bigrams(current)
  const shorter = Math.min(a.size, b.size)
  if (shorter < 7) return false
  let shared = 0
  for (const pair of a) if (b.has(pair)) shared++
  return shared / shorter >= 0.6
}

/** Earlier source/translation pairs for PFML3 document translation. The model
 * card recommends this history for consecutive text and dropping the oldest
 * pairs first. Lines that were not actually translated are left out. */
export function plamoHistory(segments?: readonly Plamo3HistorySegment[], current = ''): Plamo3HistorySegment[] {
  const selected: Plamo3HistorySegment[] = []
  let characters = 0
  for (let index = (segments?.length ?? 0) - 1; index >= 0 && selected.length < PLAMO_HISTORY_SEGMENTS; index--) {
    const source = segments![index].source?.trim() ?? ''
    const translated = segments![index].translated?.trim() ?? ''
    if (!source || !translated || source === translated || nearDuplicateCaption(source, current)) continue
    characters += source.length + translated.length
    if (characters > PLAMO_HISTORY_CHARACTERS) break
    selected.unshift({ source, translated })
  }
  return selected
}

/** Apply the same Japanese municipality rule when deciding whether a
 * history-free retry would actually change the caption examples. */
export function jaZhCaptionExamples(recent: Plamo3HistorySegment[], text: string): Plamo3HistorySegment[] {
  const place = text.match(/^([\p{Script=Han}ヶケ]{2,7}[市区町村郡])(?=など|で|の|を|や|と|に|、|。|$)/u)?.[1]
  const splitList = place &&
    recent.some(({ source }) => /[\p{Script=Han}ヶケ]{2,7}[市区町村郡][、，,]$/u.test(source) && !source.includes(place))
  return splitList ? [] : recent
}

/** Typed Chinese replies to a streamer should come out in polite Korean (해요체/합쇼체). The model
 * picks its own register and often wrote 했다 or 힘내라. Two example pairs ahead of the input fixed
 * that on 15 held-out sentences: 9 → 15 polite endings (scripts/benchmark-ko-reply-style.ts). */
const ZH_KO_POLITE_EXAMPLES: readonly Plamo3HistorySegment[] = [
  { source: '今天的直播很好看！', translated: '오늘 방송 정말 재미있었어요!' },
  { source: '謝謝你回答我的問題。', translated: '제 질문에 답해 주셔서 감사해요.' }
]

const YUE_ZH_WRITTEN_FORMS: Readonly<Record<string, string>> = {
  我哋: '我們',
  你哋: '你們',
  佢哋: '他們',
  今日: '今天',
  尋日: '昨天',
  琴日: '昨天',
  聽日: '明天',
  听日: '明天',
  聽晚: '明天晚上',
  听晚: '明天晚上',
  而家: '現在',
  打機: '玩遊戲',
  打机: '玩遊戲'
}

export function normalizeWrittenCantonese(text: string, fallback = text): string {
  const readableText = text.includes('\uFFFD') ? fallback.replace(/\uFFFD/gu, '') : text
  // In written output only the ambiguous occurrence needs protection.
  return readableText.replace(/我哋|你哋|佢哋|今日|尋日|琴日|[聽听]日|[聽听]晚(?![間间])|而家|打[機机]/gu,
    (word, index: number) => {
      if ((word === '聽日' || word === '听日') && listeningPhrase.exec(readableText.slice(index, index + 5))?.index === 0) return word
      return YUE_ZH_WRITTEN_FORMS[word] ?? word
    })
}

// Avoid constructing and resolving a new module-import promise per cue.
let llamaTextModule: Promise<typeof import('node-llama-cpp')> | undefined

/** PFML3 keeps the matched terms separate from the text to translate. */
export async function buildPlamo3Prompt(
  text: string,
  from: string,
  to: string,
  glossary?: Array<{ source: string; target: string }>,
  options: { history?: readonly Plamo3HistorySegment[]; pageHeading?: string; pagePrompt?: boolean; inferPageSource?: boolean } = {}
): Promise<LlamaText> {
  const { LlamaText, SpecialTokensText } = await (llamaTextModule ??= import('node-llama-cpp'))
  return new LlamaText(buildPlamo3Parts(text, from, to, glossary, options)
    .map(part => typeof part === 'string' ? part : new SpecialTokensText(part.special)))
}

/** Only template-owned text may be parsed as special tokens. */
export type PlamoPart = string | { special: string }

/** A supplied heading may be omitted when the prompt already has applicable terms. */
export function usesPageHeading(parts: readonly PlamoPart[], heading?: string): boolean {
  const marker = parts[1]
  return !!heading && typeof marker !== 'string' && marker?.special === tag + 'context' + msg && parts[2] === heading
}

export function buildPlamo3Parts(
  text: string,
  from: string,
  to: string,
  glossary?: Array<{ source: string; target: string }>,
  options: { history?: readonly Plamo3HistorySegment[]; pageHeading?: string; pagePrompt?: boolean; inferPageSource?: boolean } = {}
): PlamoPart[] {
  const tokens = (special: string): PlamoPart => ({ special })
  const terms = new Map<string, string>()
  const sourceLanguage = plamoLanguage(from)
  const targetLanguage = plamoLanguage(to)
  if (sourceLanguage === 'ja' && targetLanguage === 'ko') {
    for (const { source, target } of selectApplicableGlossary(text, JA_KO_LIVE_TERMS) ?? []) {
      terms.set(source, target)
    }
  }
  for (const { source, target } of plamoTraditionalCaptionTerms(text, from, to)) terms.set(source, target)
  // Keep all recent terms even if a new place starts a split list.
  const recent = plamoHistory(options.history, text)
  const history = sourceLanguage === 'ja' && targetLanguage === 'zh-hant'
    ? jaZhCaptionExamples(recent, text) : recent
  if (sourceLanguage === 'ja' && targetLanguage === 'zh-hant') {
    for (const { source, target } of gameCaptionTerms(text, recent)) terms.set(source, target)
  }
  // A personal term that overlaps a built-in one (방송 and 오늘 방송) wins alone.
  const rewriteCantonese = sourceLanguage === 'yue' && targetLanguage === 'zh-hant'
  const personal = (selectApplicableGlossary(text, glossary) ?? []).filter(entry => entry.target?.trim())
  for (const { source, target } of plamoLiveTerms(text, from, to)) {
    if (!personal.some(entry => entry.source.includes(source) || source.includes(entry.source))) terms.set(source, target)
  }
  for (const key of terms.keys()) {
    if (personal.some(entry => entry.source.includes(key) || key.includes(entry.source))) terms.delete(key)
  }
  for (const { source, target } of personal) terms.set(source, target)

  const sourceAttribute = !rewriteCantonese && /^[a-z]{2,3}(?:-[a-z]{2,8})?$/u.test(sourceLanguage) ? `${lang}${sourceLanguage}` : ''
  const parts: PlamoPart[] = [tokens(`${tag}dataset${msg}translation`)]
  // This reference belongs to this input only and must be tokenized literally.
  if (targetLanguage === 'zh-hant' && !terms.size && !history.length &&
      validExcerpt(options.pageHeading, sourceLanguage)) {
    parts.push(tokens(`${tag}context${msg}`), options.pageHeading)
    // PFML3 permits a literal context followed by a separate glossary.
    // Only use the non-financial reading when a physical loan is explicit.
    if (sourceLanguage === 'ja' && !glossary?.length) {
      const scope = options.pageHeading + ' ' + text
      const loan = /貸し?出|借り|レンタル/u.test(scope)
      const item = /図書|書籍|絵本|機材|機器|楽器|器具|用具|備品|道具|制服|端末|自転車|貸出品|レンタカー|カメラ|タブレット|雨傘/u.test(scope)
      const excluded = /返済|融資|貸し?付|銀行|借入|借金|債務|ローン|利息|金利|代金|料金|現金|支払|お金|円|返金|預金|口座|費用|金銭|寄付|補助金|奨学金|保証金|つり銭|恩|お礼|[「」『』]/u.test(scope)
      if (loan && item && !excluded) {
        const matches = [...text.matchAll(/返却(?!日|期限|期日|窓口|箱|場所)|返す(?=とき|時|場合|必要|前|まで|こと|際)|返し(?=に行|に来|てくださ|てほし)/gu)]
        if (matches.length === 1 && /^(?:[はにへをもがでやと、。ら]|$)/u.test(text.slice(0, matches[0].index).slice(-1))) {
          terms.set(matches[0][0], '歸還')
        }
      }
    }
  }
  if (options.pagePrompt && !history.length && targetLanguage === 'zh-hant' &&
      (sourceLanguage === 'en' || sourceLanguage === 'ja')) {
    // The old preconditions still control eligibility for reference text.
    const heading = typeof parts[2] === 'string' ? parts[2] : undefined
    // Only the optional PFML3 source attribute changes on a long-run retry.
    // Keep the original language for all term choices and output checks.
    return pageParts(text, options.inferPageSource && !heading ? undefined : sourceLanguage, terms, heading)
  }
  // Model card order: earlier input/output pairs, then the glossary right
  // before the current input. History text stays literal, like the input.
  // Written text carries no caption history; typed Chinese → Korean gets the polite examples instead.
  const examples = !history.length && sourceLanguage === 'zh-hant' && targetLanguage === 'ko' ? ZH_KO_POLITE_EXAMPLES : history
  for (const segment of examples) {
    parts.push(
      tokens(`${tag}input${sourceAttribute}${msg}`), segment.source,
      tokens(`${tag}output${lang}`), targetLanguage, tokens(msg), segment.translated
    )
  }
  if (terms.size) {
    parts.push(tokens(`${tag}glossary`))
    for (const [source, target] of terms) {
      parts.push(tokens('<|plamo:index|>'), source, tokens('<|plamo:item|>'), target)
    }
  }
  parts.push(
    tokens(`${tag}input${sourceAttribute}${msg}`),
    // Stretched letters (VIDEOOOO) made the model emit filler syllables.
    sourceLanguage === 'en' ? text.replace(/([A-Za-z])\1{2,}/gu, '$1$1') : text,
    tokens(`${tag}output${lang}`),
    targetLanguage,
    tokens(msg)
  )
  return parts
}
