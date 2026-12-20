import { selectGameTerminology } from '../../../extension/game-vocabulary.mjs'
import type { GlossaryEntry } from './types'

// Only the current Japanese line and bounded source context can authorize a
// sense. A translated guess in an earlier cue is never terminology evidence.
const game = /ミニマップ|リスポーン|ヘッドショット|エイム|キルログ|ゲーム内|敵チーム|ランクマ|撃ち合|銃撃|スコープ|暗視|索敵|ドローン|オイルリグ|[敵味]方の位置|敵の位置|(?:^|\W)(?:FPS|GTA|PUBG|APEX|VALORANT)\b/iu
const pursuit = /追(?:いかけ|っかけ|跡|う|って|尾)|逃げ(?:る|た)|追われ|容疑者|標的|ターゲット/u
const league = /野球|サッカー|リーグ戦|出場|順位|チーム名|石油会社|スポンサー/u
const thermalExclusion = /シャツ|下着|インナー|ウェア|ニット|保温|衣類|着替|暖房|発熱|温泉|プリンタ|印刷|レシート|感熱紙|グリス|グリース|ペースト|パッド|放熱|冷却|CPU|GPU|スロットリング|上昇気流/iu
const thermalVision = /熱源|暗視|サーマル(?:カメラ|ビジョン|スコープ|状態)|(?:暗|夜).{0,12}サーマル|サーマルに切り替|ヘリ(?:コプター)?(?:に|で|乗|の)/u
const abstractLoss = /自分|自信|目標を見失|人生|目的|方向性|本質|冷静|希望|我を|夢を/u

// Only extend the shared vocabulary to a new line when the most recent
// explicit game is unambiguous and this cue has a related mechanic. Never
// feed terms found only in history into the current prompt.
const domains = [
  { title: /VALORANT|ヴァロラント/iu, mechanic: /スパイク|フルバイ|リテイク|エコラウンド|敵の射線/u, name: 'VALORANT' },
  { title: /\bAPEX\b|エーペックス/iu, mechanic: /シールドセル|シールドバッテリー|ノックダウン|アーマー割り/u, name: 'APEX' },
  { title: /マイクラ|Minecraft/iu, mechanic: /ネザー|ツルハシ|クリーパー|エンチャント|スポナー|レッドストーン/u, name: 'Minecraft' },
  { title: /ポケモン|ポケットモンスター/iu, mechanic: /個体値|努力値|種族値|タイプ相性|孵化厳選/u, name: 'ポケモン' }
]

function recentGameTerms(text: string, history: readonly { source: string }[]): GlossaryEntry[] {
  if (!history.length || domains.some(d => d.title.test(text)) || /シャツ|衣類|天気|ニュース|インストール|アプリ|ダウンロード|サーバー障害/u.test(text)) return []
  for (const cue of history.slice(-2).reverse()) {
    const matches = domains.filter(d => d.title.test(cue.source.slice(-100)))
    if (!matches.length) continue
    if (matches.length !== 1 || !matches[0].mechanic.test(text)) return []
    return selectGameTerminology(text + ' ' + matches[0].name, 'ja', 'zh')
      .filter(term => text.includes(term.source)).slice(0, 4)
  }
  return []
}

// A dropped initial /s/ in a keyboard instruction. Do not turn a
// running pace or a compound ending in ペース into a key.
const keyPress = /(?<![ァ-ヶー])(?:ペース|フェース)(?=(?:を)?押(?:す|し|せ|さ))/u
const keyContext = /ゲーム|入力|操作|キー|キーボード|ボタン|長押し|毎回|一回|1回|これ|設定|ジャンプ/u

function probableRig(text: string, recent: string): boolean {
  return /オイルリーグ(?![ァ-ヶー])/u.test(text) && !league.test(text) && !league.test(recent) &&
    (game.test(text) || game.test(recent) || /ヘリ|海上|船で|上陸|襲撃|攻略|予習|下見|偵察|採掘|油田|潜入|レイド/u.test(text) || /爆発|爆破|銃声|突入|パトカー/u.test(recent))
}

// These are display spellings for channels, never speaker identities.
// They apply only to the selected public channel, never to the user's store.
const channelNames = new Map<string, GlossaryEntry>([
  ['zerost_s', { source: 'ゼロスト', target: 'Zerost' }],
])

export function channelTerms(page: string, glossary: readonly GlossaryEntry[]): GlossaryEntry[] {
  const channel = /^https?:\/\/(?:www\.|m\.)?twitch\.tv\/([a-z0-9_]+)\/?(?:[?#].*)?$/i.exec(page.trim())?.[1]
  const hint = channel && channelNames.get(channel.toLowerCase())
  if (!hint || glossary.some(user => user.source &&
      (hint.source.includes(user.source) || user.source.includes(hint.source)))) return []
  return [{ ...hint }]
}

// Trigger a second hearing, not an unconditional spelling correction.
// A point-taking verb distinguishes the short score call from a name.
const scoreAlias = /(?<![ァ-ヶー])(キレボ|キレポ|キルボ)(?=(?:を|も|が)?(?:取っ|取る|取れ|稼|獲得))/u
const scoreExclusion = /スキル|ボイス|録音|イケボ|声優|声真似|歌っ|音声|マイク|商品|注文|「|『|って言/u

/** A single targeted second hearing, only for a plausible homophone.
 * Do not ask Haas to change an unrelated spelling or a personal entry. */
export function gameRecognitionHints(text: string, recent: string): GlossaryEntry[] {
  const score = scoreAlias.exec(text)
  if (score && !scoreExclusion.test(text + recent)) {
    return [{ source: 'キルポ', target: '擊殺分', misheard: [score[1]] }]
  }
  // A pylon call can be heard as pile or file. Never replace the
  // transcript here. Recheck the audio, including the complete predicate.
  const pylon = text.match(/(?<![ァ-ヶー])(パイル|ファイル|パイロット)(?=(?:を|も|は)?(?:中に?置いちゃ|固めといて|壊され))/u)
  if (pylon && !/工事|道路|運転|操縦|飛行機|データ|パソコン|フォルダ|書類/u.test(recent + text)) {
    return [{source:'パイロン',target:'攔截塔',misheard:[pylon[1]]}]
  }
  // 弓 supplies the missing sense of the homophone や. A second pass
  // must still agree on all the other words and any negation.
  const pup = text.match(/^(?:オオカミ|オカミ)の子(?:の子)?(?=を.{0,8}(?:取|拾|育|捕|助))/u)
  if (pup && pup[0] !== 'オオカミの子') return [{ source:'オオカミの子', target:'狼崽', misheard:[pup[0]] }]
  const arrow = text.match(/^(量は|やは)(?=作れる.{0,10}弓[はをが]?作)/u)
  if (arrow) return [{ source: '矢は', target: '箭', misheard: [arrow[1]] }]
  // Only authorize a second hearing. A genuine cleaning instruction
  // remains unchanged unless the recognizer confirms the entire new line.
  if (/(?:一回|1回|毎回).{0,6}これ清掃すのか/u.test(text)) {
    return [{ source: 'スペース押す', target: '按空白鍵', misheard: ['清掃す'] }]
  }
  if (keyPress.test(text) && keyContext.test(text + ' ' + recent)) {
    return [{ source: 'スペース', target: '空白鍵', misheard: [text.match(keyPress)![0]] }]
  }
  return probableRig(text, recent)
    ? [{ source: 'オイルリグ', target: '海上鑽油平台', misheard: ['オイルリーグ'] }]
    : []
}

// Short ammunition pings also occur with a clipped onset or a fused
// consonant. Only suppress the formula in isolation or at a clear restart.
const ammoPing = /(?:(?:ライト|ヘビー?|エネルギー|スナイパー|ショットガン)?アモを?|ヘビー?アモンを?|ヘビ[ヤャ]ンモン?を?)発見(?:した|しました)?/u

const ringCountdown = /リング(?:は|が)近い(?:ぞ|よ|わ)?[。、,！!\s]*まだ[0-9０-９一二三四五六七八九十]+(?:分|秒)もある(?:ぞ|よ|わ)?/u
const itemScope = /スコープを発見[、。！!\s]*(?:近|中|遠)距離(?:用)?/u
const stockMove = /^(?:あそこ|ここ|そっち|あっち)?に移動しましょう[。！!]*$/u

// The same short call can be spoken by a player. Keep the caption but
// do not let a stock ping or a mixed announcement seed a speaker ID.
export function unreliableSpeakerCue(source: string): boolean {
  const line = source.normalize('NFKC').trim()
  return /^(?:攻撃|接敵|敵だ|撃たれてる|リロード|移動するぞ)[。!]+$/u.test(line) ||
    stockMove.test(line) || ringCountdown.test(line) || itemScope.test(line) ||
    /(?:リングは近いぞ|捜索しましょう|まさに移動しましょう)[。!]*$/u.test(line) ||
    gameAnnouncement(line) || playerDialogue(line) !== line
}

/** Announcer-only utterances in a Japanese game mix. Preserve questions,
 * quotations, instructions and cues that also contain player speech. */
export function gameAnnouncement(text: string): boolean {
  const line = text.normalize('NFKC').replace(/[\s、,。!…]/gu, '')
  // Ammo pings can lose their prefix or the word boundary in a noisy
  // game mix. Accept only a complete stock ping, never a player request.
  if (line.match(ringCountdown)?.[0] === line || line.match(itemScope)?.[0] === line ||
      /^(?:ヴァルキリー飛行(?:体勢|態勢)オールグリーン|アーセナルが利用可能になりました|に移動しましょう)$/u.test(line)) return true
  if (line.match(ammoPing)?.[0] === line) return true
  if (/^(?:スコープを?)?発見(?:近|中|遠)距離用だ$/u.test(line)) return true
  if (/^(?:ハッ){2,}ハッ?追跡されているとも知らずに$/u.test(line)) return true
  // The first syllables of a voiced item ping can be clipped by
  // stream startup. Match the entire stock call, never a quotation.
  if (/^(?:(?:ケア)?パッケージ|ヤッケージ|ケアパケ)があるわ$/u.test(line) ||
      /^(?:敵と交戦します|敵と交戦する|敵の位置を確認しました|敵を発見しました|敵が負傷しました|(?:フェンス|ジャンプタワー|脱出タワー)を設置します|注射器を使用中です|注射器を使用しています|周囲の環境をマークしています|敵と交戦中です|レベルの向こうをお見せします)$/u.test(line)) return true
  // Complete equipment and upgrade voiceovers. Never strip a substring
  // from live dialogue, or the player's own question about the ping.
  if (/^(?:(?:こっち|そっち|あっち|ここ|そこ)に)?(?:進化)?ハーベスター(?:を発見(?:した|しました)?|があるわ)$/u.test(line) ||
      /^(?:グレード)?(?:できる|出来る)(?:とき|時)にアップグレードしないとね$/u.test(line)) return true
  // Full, formal zone messages are character audio in the game mix.
  // A teammate asking whether we are inside the ring is still speech.
  if (/^(?:部隊は|全員|我々は|みんな)?次のリング(?:の中)?に(?:入っています|入っているようです|入っていません|入っております)$/u.test(line)) return true
  // Only complete automated notices. Replaying a voice line as a quote,
  // asking a question and calling an item out to a teammate remain speech.
  if (/^(?:警告|お知らせ|アナウンス)?(?:ケアパッケージ(?:が輸送中です|を輸送中です|を輸送中|が投下されます)|(?:物資|支援物資)を投下します|(?:新たな|新しい)キルリーダー(?:に気をつけてください|が発生)|(?:ラウンド[1-9一二三四五六七八九])?(?:リングの)?(?:縮小|閉鎖)まで(?:残り)?[0-9一二三四五六七八九十]+(?:分|秒)(?:です|となりました)|(?:次のリング|次の安全地帯)がマップに表示されました|(?:レプリケーター|ケアパッケージ)(?:を輸送します|が降下中です)|チャンピオンが脱落しました)$/u.test(line)) return true
  // The equipment cue can be clipped to the emphatic ending in a game mix.
  // Do not strip this verb from a sentence, question or player quotation.
  if (/^(?:ドリルで|ドリルを使って)切り裂いてやる$/u.test(line) ||
      /^切り裂いてやる!+$/u.test(text.normalize('NFKC').trim())) return true
  if (/^(?:拡張(?:エネルギー|ヘビー|ライト|スナイパー)マガジン|シールドバッテリー|シールドセル|ボディー?シールド|医療キット|ヘルメット|バックパック)(?:を発見|を見つけた)(?:した|したよ|しました)?(?:レベル[1234一二三四](?:だ|よ|です)?)?$/u.test(line)) return true
  return /^(?:警告|お知らせ|アナウンス)?(?:(?:垂直発射装置|脱出用シャトル|転送装置)(?:が|を)(?:活性化|起動)(?:されるわよ|されます|しました|されました)|(?:(?:半分|軍)の)?(?:部隊|舞台)が自然に戻ったよ|(?:ラウンド[1-9一二三四五六七八九])?リングの(?:縮小|閉鎖)(?:を開始します|が始まります|が始まりました)|(?:新しい|新たな)キルリーダーが(?:誕生しました|確定しました|発生しました)|チャンピオンが(?:撃破されました|倒されました)|残り部隊(?:数)?は[0-9一二三四五六七八九十]+です)$/u.test(line)
}

// Live mixes can place a whole item or location ping between two calls.
// Keep player speech verbatim. Require an independent restart on each
// occupied side, and leave quotations and ambiguous continuations alone.
export function playerDialogue(text: string): string {
  // A two-part countdown can follow player speech without punctuation.
  // Only remove a complete trailing voice line, never a question or quote.
  const tail = ringCountdown.exec(text)
  if (tail && !/[「」『』"“”]|セリフ|台詞|アナウンス|って言|と言/u.test(text) &&
      /^[、。!！\s]*$/u.test(text.slice(tail.index + tail[0].length))) {
    const player = text.slice(0, tail.index).replace(/[、,\s]+$/u,'')
    if (player.length >= 3 && !/(?:の|この|その|次の|って|は|が|を|という)$/u.test(player)) return player
  }
  const match = /強化された武器を手に入れた[、。！!,\s]*すぐに使えるよ|こっちに何があるか見てみよう/u.exec(text) ?? ammoPing.exec(text)
  if (!match || /[「」『』"“”]|って言|と言|セリフ|台詞|アナウンス|[じぢ]ゃな|ではな/u.test(text)) return text
  const left = text.slice(0, match.index).replace(/[、,。\s]+$/u, '')
  const right = text.slice(match.index + match[0].length).replace(/^[、,。！!\s]+/u, '')
  if (left && !/(?:ここ|こっち|行こう|待って|了解|オッケー|[！!?？])$/u.test(left)) return text
  if (right && !/^(?:これ|それ|あれ|また|次は|味方|敵が|待って|こっち|ここ|大丈夫|了解).+/u.test(right)) return text
  // Looking around can itself be an ordinary player suggestion.
  if (match[0].startsWith('こっち') && !(left && right) && !/^(?:ここ){2,}$/u.test(left)) return text
  return left && right ? left + (/[！!?？]$/u.test(left) ? '' : '。') + right : left || right
}

// The same words can legitimately be spoken by a player. Apply this
// narrower filter only to an isolated response on a secondary track.
export function radioAnnouncement(text: string): boolean {
  if (unreliableSpeakerCue(text)) return true
  const line = text.normalize('NFKC').replace(/[\s、,。!…]/gu, '')
  if (/^(?:シールドを(?:リチャージ|チャージ)して(?:います|ます)よ?|敵が負傷します|敵を発見|接敵した|フェンスを設置|ここに移動するのはどうだろう|こっちにいいものがあるかも|この位置を防衛する)$/u.test(line)) return true
  if (/^(?:みんな|皆)(?:あっち|向こう|こっち)(?:に|へ|で)?行ってみましょう$/u.test(line)) return true
  // A truncated Harvester ping can decode as "herb" plus a verb on
  // the isolated channel. A second crop can repeat the same ASR error.
  // Restrict this to standalone deictic pings, not mentions of herbs.
  if (/^(?:こっち|そっち|あっち|ここ|そこ)に(?:進化)?(?:ハーベスター|ハー[ブベ]スタ|ハーブした)$/u.test(line)) return true
  // The voice line may start midway through 次の at a packet boundary.
  // Match only a complete formal ending, never a bare ring or a question.
  if (/^(?:の|次の|すでに|既に)?リング(?:の中)?に(?:入っています|入っております|入っているようです|入っていません)$/u.test(line)) return true
  return /^(?:リロード中です|リロードしています|シールドを(?:リチャージ|チャージ)中です|ドローンを(?:展開|起動|操作|召喚)中です|ドローンを呼び戻しています|周囲の環境をマーク中|周辺環境をマーク中|スキャンを開始します|すでにリングの中です)$/u.test(line)
}

// Only an intelligible predicate or temporal clause is useful as a draft.
// Do not anticipate the rest of a name, number, negation or a system cue.
export function openingPhrase(source: string): boolean {
  const s = source.normalize('NFKC').replace(/[\s、,。!…]/gu, '')
  return s.length >= 8 && s.length <= 32 && /[ぁ-ん]/u.test(s) && !gameAnnouncement(source) &&
    !/(.{1,4})\1{2,}|ご視聴|チャンネル登録|アナウンス|リーダーが|発射装置|部隊が自然/u.test(s) &&
    /(?:最中に|してる|している|ってる|てる|でいる|ている|ったら|れたら|てたら|てから|です|ます|でした|ました|ですね|ですよ|だった|ません|ないです|ないよ|そうだ|と思う|できる|やってみよう|いける|てくれ|ください|してほしい|てほしい|ていい|ますか|ですか)[?？]?$/u.test(s)
}

// A listening draft is never committed. Keep a contiguous Japanese
// clause, never the complement of a negation or an unfinished name.
export function dialogueDraft(source: string): string | undefined {
  const s = source.trim()
  if (gameAnnouncement(s) || /ご視聴|字幕|登録お願い|キルリーダー|縮小まで|アナウンス|(.{1,3})\1{3}/u.test(s)) return
  const clause = s.match(/^(.{8,34}?(?:ですけど|ましたけど|なんだけど|んだけど|してから|している|していた|してた|てるから|たから|てないから|てくれて|んですよね|と思って|と思う|やってる|やってた|してる|してない|じゃない|なんだよね|だったら|てたら|ので|ました|ですよね|ですね|なんです|ますか|ですか|だった|だよね|だよ|やねんな|をやり|[ァ-ヶー]{2,}やり))(?=$|[、。，,.!?！？]|まあ|ある意味|えっと|それで|だから|あのね|それから|そういえば)/u)?.[1]
  if (!clause || !/[ぁ-ん]/u.test(clause) || gameAnnouncement(clause) || /(?:[?？]|って言|ではな|じゃな|わけでは|とは限|ないと|ません)/u.test(s.slice(clause.length))) return
  return clause + (/^[？?]/u.test(s.slice(clause.length)) ? s[clause.length] : '')
}

export function gameCaptionTerms(text: string, history: readonly { source: string }[]): GlossaryEntry[] {
  const recent = history.slice(-2).map(entry => entry.source.slice(-100)).join(' ')
  const combat = game.test(text) || game.test(recent)
  const terms = recentGameTerms(text, history)
  const add = (source: string, target: string): void => { terms.push({ source, target }) }
  const context = recent + ' ' + text
  // Only protect a counted kill, never the homophones キロ or スキル.
  // The terminology lock is per surface spelling, so exclude ambiguous
  // lines where another use of the same substring could be changed too.
  if (/[0-9０-９一二三四五六七八九十百]+キル(?![ァ-ヶー])/u.test(text) &&
      !/スキル|キル[ァ-ヶー]/u.test(text)) add('キル', '擊殺')
  if (/ヘムロック.{0,8}プラウ|プラウラー.{0,8}ヘムロック|センチネル|ショットガン|ピーキーとセンチ|センチピーキ|エーペックス|\bAPEX\b/iu.test(context)) {
    if (/ピーキー/u.test(text)) add('ピーキー', '和平使者')
    if (/ヘムロック/u.test(text)) add('ヘムロック', 'Hemlok')
    if (/プラウラー/u.test(text)) add('プラウラー', 'Prowler')
  }
  // The same nouns also refer to road cones or ordinary goods.
  // Require a player action, an ability or nearby combat vocabulary.
  const team = /アーマー|シールド|リスポーン|蘇生|ファイト|パイロン|ウルト(?!ラ)|部隊|回復|被弾|撃たれ|エーペックス|\bAPEX\b/iu
  if (!/工事|路上|道路|駐車場|駐車料金|車庫|運転|工場|病院|採血|ワクチン|ウルトラ/u.test(context)) {
    if (/ピーク(?:し|する|して|した|すん)/u.test(text) && (team.test(context) || combat || /右前|左前|射線|敵が|味方が/u.test(text)) &&
        !/混雑|渋滞|山頂|登山|人口|需要|時間帯|ピーク時/u.test(context)) add('ピーク','探頭')
    // A second acoustic pass can still return パイル. Only lock a
    // tactical placement with nearby evidence of a squad or an ability.
    if (team.test(context) && /(?<![ァ-ヶー])パイル(?:を|も|は)?中に?置いちゃ/u.test(text) &&
        !/杭|生地|タオル|布|建設|工事|ファイル/u.test(context)) add('パイル', '攔截塔')
    // The model sometimes joins バッテと医療 into a homophone. Require
    // a matched pair of counted items and a transfer in combat context.
    const supplies = text.match(/バッテ(?:トイレ|と医療)(?=を?[0-9０-９一二三四五]+個ずつ(?:あげ|上げ|開け|渡|取|持))/u)
    if (supplies && team.test(context) && !/便所|お手洗い|トイレに|トイレ行/u.test(context)) {
      add(supplies[0], '護盾電池和醫療箱')
    }
    if (/パイロン/u.test(text) && /壊さ|割れ|中置|置いちゃ|炊い|破壊|防い|シールド|ワットソン/u.test(context)) add('パイロン','攔截塔')
    if (/ウルト(?!ラ)/u.test(text) && /溜ま|たま|使|吐|もら|出して|お願い|撃|上が|押|貯ま|切っ|置い/u.test(text)) add('ウルト','大招')
    if (/ウル促/u.test(text) && /個|本|巻|持って|拾|使|ある/u.test(text)) add('ウル促','絕招促進劑')
    if (/注射器?/u.test(text) && /(?:シールド|アーマー|パイロン|ウルト|バッテリー|医療キット|デスボックス|エーペックス|APEX)/iu.test(context) && !/駐車|予防|接種|薬物|インスリン|針|病気/u.test(context)) {
      add(text.includes('注射器') ? '注射器' : '注射', '注射器')
    }
    if (/蘇生/u.test(text) && team.test(recent + text.replace(/蘇生/gu,''))) add('蘇生','救起隊友')
  }
  // Battle slang. Avoid mapping everyday encouragement and boxing
  // into a call to engage. Retain the original speaker's command.
  if (!/応援|頑張|がんば|ボクシング|プロレス|格闘技|ファイトクラブ/u.test(context)) {
    // 来るな can be a warning or a prohibition. Preserve that ambiguity
    // for the model instead of changing it to a command.
    if (/ファイト(?:が)?(?:来る(?!な)|来た|来そう|仕掛け|したら|するなら|しよう|避け)/u.test(text)) add('ファイト', '交戰')
    if (/青アーマー/u.test(text)) add('青アーマー', '藍甲')
    if (/オブザー(?:バー)?視点/u.test(text)) add(text.includes('オブザーバー視点') ? 'オブザーバー視点' : 'オブザー視点', '觀戰視角')
    if (/クリプト|エペ|APEX|(?:敵|偵察)ドローン/iu.test(context)) {
      if (/リブート(?:撃|打|使|入れ)/u.test(text)) add('リブート', 'EMP')
    }
  }
  // A partial katakana transcript of a hit or an item needs a second
  // cue. Do not reinterpret animals, personal names or software stacks.
  // Looting and game monsters are ambiguous without a mechanic. Keep
  // fishing, agriculture, crowd scenes and baseball in their own domains.
  const mobs = /モブ(?:に触|に攻撃|を倒|を狩|が湧|狩り|がスポーン)|野生動物の湧き|ジャングルのモンスター/u
  if ((combat || mobs.test(context) || /アイテム|デスボックス|キルポ|装備品|経験値|物資/u.test(context)) &&
      !/釣り|漁師|魚介|漁港|漁船|農場|農業|牧場|作物|エキストラ|映画|漫画|野球|打席|投手/u.test(text)) {
    if (/モブ(?![ァ-ヶー])/u.test(text) && mobs.test(context)) add('モブ', '小怪')
    const lootVerb = text.match(/漁ってる|漁っている|漁ってた|漁っていた|漁る/u)?.[0]
    if (lootVerb) add(lootVerb, '搜物資')
    if (/(?<![ァ-ヶー])ファーム(?![ァ-ヶー])/u.test(text)) add('ファーム', '刷資源')
    if (text.includes('ノーヒット')) add('ノーヒット', '沒命中')
  }
  if (text.includes('漁ってる最中') && !terms.some(t => t.source === '漁ってる') &&
      !/釣り|漁船|漁港|魚介|漁師/u.test(text)) add('漁ってる', '翻找')
  if (/矢は作れる.{0,12}弓/u.test(text)) add('矢は', '箭')
  if (/オオカミの子を/u.test(text)) add('オオカミの子', '狼崽')
  const battle = combat || /ネズミ|モンスター|ゴブリン|ダンジョン|敵に|攻撃|装備|武器|死んだ|トラップ|矢を/u.test(context)
  const hit = text.match(/(?:タコナグリ?|タコラグ|タコダグ|タコ殴り|たこ殴り)(?=に(?:され|する|した|して))/u)?.[0]
  if (hit && (battle || hit.endsWith('殴り'))) add(hit, '圍毆')
  if (/(?<![ァ-ヶー])スタミナ(?![ァ-ヶー])/u.test(text) &&
      (battle || /回復|消費|スタミナ(?:が|切れ|ゲージ)/u.test(text)) && !/料理|ラーメン|焼肉|丼/u.test(text)) {
    add('スタミナ', '耐力')
    const stuck = text.match(/(?<![ァ-ヶ])スタックス?(?=した|して|する)/u)?.[0]
    if (stuck && !/バフ|デバフ|重ね|蓄積|エラー|メモリ|コード/u.test(context)) add(stuck, '卡住')
  }
  const tunic = text.match(/冒険者(?:の)?(チュニック|チュニッシュ)(?![ァ-ヶー])/u)?.[1]
  if (tunic) add(tunic, '束腰上衣')
  if (/ワンちゃん(?:これ|まだ)?(?:行け|いけ)/u.test(text) && (battle || /ワンチャン/u.test(recent)) &&
      !/犬|ペット|散歩|飼っ|吠え|動物病院/u.test(context)) add('ワンちゃん', '說不定')
  // A closing ring or a location scan is strong evidence even when
  // the players never say the game title. Jewellery and social talk
  // should not inherit this sense from an earlier match.
  const zone = /(?:次の|最終|第[0-9０-９]+)リング|リング(?:が|は)?(?:閉じ|縮小|収縮|動い|迫っ)|安全地帯|安置外|シールドセル|エーペックス|エペの|\bAPEX\b/iu
  const unrelated = /結婚|指輪|宝石|ネックレス|プロレス|ボクシング|アイドル|アンチコメント|炎上|悪口|嫌がらせ|誹謗|フォロワー|アンチエイジング/u
  // In spoken loot calls the recognizer often writes 拡マガ as 格魔が.
  // These spellings are specific to a weapon or ammo type. Never turn
  // an isolated colour, animal or a road lane into an item or a line of fire.
  const loot = /ヘビ(?:カク|拡)|スナイパー|シールドセル|アーマー|マガジン|デスボックス|エネルギー(?:格魔が|拡マガ)/u
  const match = zone.test(context) || battle || loot.test(context)
  if (!unrelated.test(text)) {
    // Match complete tactical abbreviations. A colour, song key or traffic
    // discussion should never inherit a weapon or positioning sense.
    const tactical = match || /キルポ(?:取|稼|獲得)|最終アンチ|キルポ(?:イント)?(?:が|を|は|どん)|グレ(?:を)?(?:投げ|なげ|切っ)|敵部隊|上キープ/u.test(context)
    if (/最終アンチ(?![ァ-ヶー])/u.test(text) && !/アンチ(?:コメント|ファン|が嫌)/u.test(context)) add('最終アンチ', '最後安全區')
    if (tactical && /(?<![ァ-ヶー])キルポ(?![ァ-ヶー])/u.test(text) && !/スキルポ|キルポイント/u.test(text)) add('キルポ','擊殺分')
    if (/(?<![ァ-ヶー])キングダム(?![ァ-ヶー])/u.test(text) &&
        /チーム|部隊|撃破|ランパ|残って|残り.{0,4}人/u.test(context) &&
        !/漫画|映画|アニメ|王国|巻目|放送|最新話|読ん/u.test(context)) add('キングダム','Kingdom')
    if (tactical && /グレ(?:を)?(?:投げ|なげ|切っ|で降ろ|で下ろ|欲し)/u.test(text) &&
        !/グレー|グレイ|グレネード|グレード|アップグレ|グレン|グレた|ヤンキー/u.test(text)) add('グレ','手榴彈')
    if (tactical && /上キープ(?:だけ|で|し|を|して)/u.test(text) && !/音楽|ピアノ|音程|キー変更|歌う|歌っ/u.test(context)) add('上キープ','守住高處')
    if (tactical && !match && /周りの車線|敵の車線/u.test(text) && !/道路|高速|運転|渋滞|交差点|通行|走行|車線変更|追い越/u.test(context)) add('車線','槍線')
    const heavy = text.match(/(?<![ァ-ヶー])ヘビ(?:カク|拡マガ|拡)(?![ァ-ヶー張])/u)?.[0]
    if (heavy && /青|紫|白|金|つけ|付け|余っ|持って|マガジン|武器/u.test(context) &&
        !/動物|飼育|爬虫類|ペット|ヘビの/u.test(text)) add(heavy, '重型擴充彈匣')
    const energy = text.match(/エネルギー(?:格魔が|拡マガ)(?![ァ-ヶー])/u)?.[0]
    if (energy) add(energy, '能量擴充彈匣')
    if (text.includes('スナイパー拡マガ')) add('スナイパー拡マガ', '狙擊擴充彈匣')
    if (/医療キッター(?:が|は|余|ある|持|欲)/u.test(text)) add('医療キッター', '醫療箱')
    const chance = /(?<![ァ-ヶー])ワンチャン(?!ス)/u.test(text)
    if (chance && !/犬|ペット|動物|散歩|吠え/u.test(text)) add('ワンチャン', '說不定')
    if ((match || /ワンチャンワンチャン/u.test(text)) && !/道路|高速|運転|渋滞|交差点|通行|走行|車線変更|追い越/u.test(context)) {
      if (text.includes('射線')) add('射線', '槍線')
      if (text.includes('車線') && (chance || /敵の|周りの|切って|通って|通る/u.test(text))) add('車線', '槍線')
    }
    if (/次のアンチ(?:に入[るっろ]|に移動|へ行|まで走)/u.test(text) && !zone.test(context)) add('アンチ', '安全區')
    if (match && /(?:^|[^0-9０-９])(?:2|２)パ(?:だ|が|い|来|見|お|と|[、。！？!?]|$)/u.test(text)) {
      add(text.includes('2パ') ? '2パ' : '２パ', '兩隊')
    }
  }
  if (zone.test(context) && !unrelated.test(text)) {
    if (/(?<![ァ-ヶー])リング(?![ァ-ヶー])/u.test(text)) add('リング', '安全區')
    if (/(?<![ァ-ヶー])アンチ(?:が|は|に|の|へ|内|外|読|入|寄|収縮|移動)/u.test(text)) add('アンチ', '安全區')
  }
  if (/(?<![ァ-ヶー])(?:リンコン|リコン)(?:を)?読[まみむめもん]/u.test(text) &&
      !/小説|本を|ニュース|離婚|リンカーン/u.test(text) &&
      (zone.test(context) || /マップ|ケージで|スキャン|ビーコン|部隊|敵の位置/u.test(context))) {
    add(text.includes('リンコン') ? 'リンコン' : 'リコン', '控制台')
  }
  if (/(?<![ァ-ヶー])(?:CAR|カー)[ ・-]?SMG(?![a-z])/iu.test(text)) {
    add(text.match(/(?:CAR|カー)[ ・-]?SMG/iu)![0], 'C.A.R. 衝鋒槍')
  }
  const observer = text.match(/オブザー(?:バー)?視点/u)?.[0]
  if (observer) add(observer, '觀戰視角')
  // Reuse stream spellings only for a direct address or a named topic.
  // A substring inside a compound (e.g. ゼロストレス) is not a name.
  for (const entry of channelNames.values()) {
    const pos = text.indexOf(entry.source)
    if (pos >= 0 && (pos === 0 || !/[ァ-ヶー]/u.test(text[pos-1])) &&
        /^(?:さん|くん|ちゃん|やし|は|が|なら|に|って)/u.test(text.slice(pos+entry.source.length))) {
      add(entry.source, entry.target)
    }
  }
  if (/(?<![ァ-ヶー])ヘイト(?:を|が|取|買|稼|引|集|向|食)/u.test(text) &&
      !/政治|差別|発言|スピーチ|炎上/u.test(text + recent) &&
      (combat || /ヘイト(?:を)?(?:取|稼|引きつけ)/u.test(text))) add('ヘイト','仇恨值')
  if (/(?:探検|探険)を作(?:り|る|ろ|っ)/u.test(text) &&
      !/番組|物語|動画|企画|マップ|ゲームを作/u.test(text + recent) &&
      /武器|作りたい|クラフト|装備|弓|剣/u.test(text + recent)) add(text.includes('探検') ? '探検' : '探険','短劍')
  // A bare kana item can also be a person's name. Require both an
  // explicit weapon mention and the item as object/topic of crafting.
  if (/(?:^|[、。\s])ゆみ(?:を|は)(?:もう|まだ)?(?:作れ|作る|クラフト|装備)/u.test(text) &&
      /弓|矢を|矢が|武器|弦を/u.test(recent) && !/ゆみ(?:さん|ちゃん)|由美|友美/u.test(recent + text)) add('ゆみ', '弓')
  // In equipment lists a scuba tank is sometimes heard as コンベ.
  // A port on a computer or a harbor is not a boat.
  const tank = text.match(/泳ぎ(?:の)?[ボコ]ンベ(?![ァ-ヶー])/u)?.[0]
  if (tank && /(?:ボート|ポート|船|ダイビング|海中|潜水)/u.test(text) &&
      !/USB|接続|番号|通信|港湾|シリアル/iu.test(text)) {
    add(tank, '潛水氣瓶')
    const boat = text.match(/(?<![ァ-ヶー])(?:ボート|ポート)(?=もしくは|か|または|や)/u)?.[0]
    if (boat && /持って|乗る|乗って|用意|準備/u.test(text)) add(boat, '船')
  }
  // Rune crafting is distinct from a room, a loan, or a balloon.
  // Only lock standalone terms present in this cue, with no right/left
  // extension into another katakana word.
  const rune = /(?<![ァ-ヶー])(?:風|星|カゼ|ホシ)ルーン(?![ァ-ヶー])/u
  if (rune.test(text) || rune.test(recent) || /クラフト|採掘|魔法|ルーンを(?:拾|作)/u.test(text)) {
    for (const match of text.matchAll(/(?<![ァ-ヶー])((?:風|星|カゼ|ホシ)?ルーン)(?![ァ-ヶー])/gu)) {
      const term = match[1]
      if (!terms.some(t => t.source === term)) add(term, term === 'ルーン' ? '符文' : /^(?:風|カゼ)/u.test(term) ? '風符文' : '星符文')
    }
  }
  if (/(?<![ァ-ヶー])クラフトテーブル(?![ァ-ヶー])/u.test(text)) add('クラフトテーブル', '工作台')
  if (/(?<![ァ-ヶー])パリィ(?![ァ-ヶー])/u.test(text)) add('パリィ', '格擋')
  else if (/(?<![ァ-ヶー])パリ(?=でき|する|した)/u.test(text) &&
      /盾|ガード|剣|攻撃|受け流|武器|防御/u.test(text + ' ' + recent) &&
      !/フランス|旅行|観光|空港|五輪/u.test(text + ' ' + recent)) add('パリ', '格擋')
  if (/サーマル(?![ァ-ヶー])|サーマル(?:スコープ|カメラ|ビジョン)/u.test(text) &&
      !thermalExclusion.test(text) && (!thermalExclusion.test(recent) || thermalVision.test(text)) && (combat || thermalVision.test(text) || thermalVision.test(recent))) {
    add('サーマル', '熱顯像')
  }
  if (text.includes('見失う') && !abstractLoss.test(text) && (combat || pursuit.test(text) || pursuit.test(recent))) {
    add('見失う', '跟丟目標')
  }
  if (/オイルリグ(?![ァ-ヶー])/u.test(text)) add('オイルリグ', '海上鑽油平台')
  if (probableRig(text, recent)) add('オイルリーグ', '海上鑽油平台')
  // オルト (Alt) can sound like ボルト (bolt). A key action alone
  // cannot disambiguate a physical tool, so also require an interface cue.
  const alt = text.match(/(?:オルト|ボルト)(?=で押[すしせさ])/u)?.[0]
  if (alt && /マーク|アイコン|ゲーム画面|クリック|キーボード|カーソル|キー操作/u.test(text + ' ' + recent) &&
      !/ネジ|ナット|ねじ|工具|電圧|金属|ワッシャー|締め/u.test(text + ' ' + recent)) add(alt, 'Alt 鍵')
  const key = text.match(keyPress)?.[0]
  if (key && keyContext.test(text + ' ' + recent)) add(key, '空白鍵')
  if (/スペース(?:を)?押[すしせさ]/u.test(text)) add('スペース', '空白鍵')
  // Do not reinterpret the RPG class without an explicit item in recent speech.
  if (/(?<![ァ-ヶー])シーフ(?:を|つけ|付け|設置)/u.test(text) &&
      /\bC[- ]?4\b|シーフォー/iu.test(recent) && /扉|ドア|爆破|爆弾|設置/u.test(recent + text) &&
      /(?:付け|つけ|設置|仕掛け|貼り)/u.test(text) && !/盗賊|ジョブ|職業|クラス|ギルド|仲間/u.test(recent + text)) {
    add('シーフ', 'C4')
  }
  if (text.includes('ボイチャ')) add('ボイチャ', '語音聊天')
  if (/インパウンド(?![ァ-ヶー])/u.test(text) && /車両|車を|車が|バイク|レッカー|パトカー/u.test(text + ' ' + recent)) {
    add('インパウンド', '扣車場')
  }
  if (text.includes('ミニマップ')) add('ミニマップ', '小地圖')
  if (/ヘリ(?![ァ-ヶー])/u.test(text) && (combat || pursuit.test(text) || /ヘリ(?:で|に乗|乗|を操縦)|飛行|上空/u.test(text))) {
    add('ヘリ', '直升機')
  }
  return terms
}

const squadCount = /^(今(?:は)?)([0-9０-９]{1,2})部隊だ(?=(?:から|ね|よ)?[。！!、\s]*$)/u

/** Keep the original caption and all validation inputs unchanged. For verbs
 * with missing particles, marking just the noun can invert agent and patient.
 * Expand the Japanese idiom before local translation, never the target text. */
export function gameModelInput(text: string, terms: readonly GlossaryEntry[], personal: readonly GlossaryEntry[]): string {
  if (personal.some(t => t.source && text.includes(t.source))) return text
  let input = text
  // Prevent interpreting an unnumbered squad count as the speaker's own
  // unit. Keep all digits and the original conjunction and polarity.
  input = input.replace(squadCount, '$1部隊の数は$2だ')
  if (/^矢は作れる.{0,10}弓作へん/u.test(input)) input = input.replace('弓作へん', '弓は作れへん')
  for (const term of terms) {
    if (term.target === '圍毆') {
      const at = input.indexOf(term.source)
      if (at < 0 || !input.slice(at + term.source.length).startsWith('にされ')) continue
      const before = input.slice(0, at)
      const particle = /[0-9０-９一二三四五六七八九十]+(?:匹|体|人)$/u.test(before) ? 'に' : ''
      input = before + particle + '袋叩き' + input.slice(at + term.source.length)
    }
    if (term.source === 'リング') input = input.replace(/リング([がは]?)閉じる/gu, 'リング$1縮小する')
    if (term.target === '控制台') input = input.replace(/(リンコン|リコン)(?:を)?読んで/gu, '$1をスキャンして')
    if (term.source === 'ヘイト') input = input.replace(/ヘイトを取って/gu, '敵の注意を引いて').replace(/ヘイトを取る/gu, '敵の注意を引く')
    if (term.target === '卡住') {
      input = input.replace(/スタックス?した(?=スタミナ)/gu, '動けなくなった、').replace(/スタックス?した/gu, '動けなくなった')
        .replace(/スタックス?して/gu, '動けなくなって')
    }
    if (term.source === 'チュニッシュ' || term.source === 'チュニック') {
      input = input.replace(/冒険者(?=チュニ)/u, '冒険者の').replace(/^やべえ(?=冒険者)/u, 'やべえ、')
    }
    if (term.source === 'ゼロスト') input = input.replace(/ゼロストやし(?=[。！？、\s]|$)/u, 'ゼロストだから')
  }
  return input
}

// Only after a rejected first translation containing untranslated kana.
// Preserve the display transcript. No alias in unconstrained prose is
// enough on its own. A user's spelling always wins.
export function recoverScoreTerm(text: string, personal: readonly GlossaryEntry[]): GlossaryEntry | undefined {
  const match = scoreAlias.exec(text)
  if (!match || scoreExclusion.test(text) || !/(?:みんな|皆|チーム|部隊|キル|試合|ポイント|稼|獲得)/u.test(text.replace(match[1],'')) ||
      personal.some(term => term.source && (text.includes(term.source) || term.source === 'キルポ'))) return
  return { source: match[1], target: '擊殺分' }
}

// チーム can mean a sports team. Only correct that reading after a
// recent combat cue. A personal spelling or a switch to sports wins.
export function localizeSquad(
  text: string, translation: string, history: readonly { source: string; translated?: string }[],
  personal: readonly GlossaryEntry[]
): string {
  if (personal.some(entry => entry.source && text.includes(entry.source))) return translation
  // The local model may still introduce an ordinal. Only fix the same
  // digits as the unnumbered count in the source, never 第N部隊.
  const count = squadCount.exec(text)?.[2]
  if (count && /第\s*[0-9０-９]{1,2}\s*部隊/u.test(translation)) {
    return translation.replace(/第\s*([0-9０-９]{1,2})\s*部隊/u, (original, digits: string) =>
      digits.normalize('NFKC') === count.normalize('NFKC') ? digits + '支隊伍' : original)
  }
  if (!translation.includes('球隊') || !/(?<![ァ-ヶー])チーム(?![ァ-ヶー])/u.test(text)) return translation
  const recent = history.slice(-2)
  const context = [...recent.map(line => line.source), text].join(' ')
  if (/野球|サッカー|バスケ|球団|球場|バレー|フットボール|ゴール|ホームラン|球隊/u.test(context)) return translation
  if (!/キルポ|撃破|敵部隊|[0-9０-９]部隊|撃ち合い|リスポーン|エーペックス|ランクマ|APEX|VALORANT/iu.test(context) &&
      !recent.some(line => line.translated?.includes('擊殺分') && scoreAlias.test(line.source))) return translation
  return translation.replace(/球隊/gu, '隊伍')
}
