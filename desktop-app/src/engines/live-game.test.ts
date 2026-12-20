import { expect, it } from 'vitest'
import { gameAnnouncement, gameCaptionTerms, openingPhrase, playerDialogue } from './japanese-game-context'
import { dialogueBudget, PerformanceMonitor } from '../main/performance-state'

it('only relaxes a memory-only warning for opted-in dialogue', () => {
  const m = new PerformanceMonitor()
  const warning = m.update({ memoryPressure:'warning', thermalState:'fair' }, 0)
  expect(dialogueBudget(warning)).toBe('limited')
  expect(dialogueBudget(warning, false)).toBe('off')
  expect(dialogueBudget(m.update({ memoryPressure:'nominal' }, 1))).toBe('limited')
  expect(dialogueBudget(m.snapshot(32000))).toBe('full')
  expect(dialogueBudget(m.update({ thermalState:'serious' }, 33000))).toBe('off')
  expect(dialogueBudget(m.update({ thermalState:'nominal' }, 33100))).toBe('off')
  expect(dialogueBudget(m.update({ memoryPressure:'critical' }, 34000))).toBe('off')
  expect(dialogueBudget(m.update({ memoryPressure:'warning' }, 34100))).toBe('off')
  expect(dialogueBudget(m.update({ speedLimit:65 }, 66000))).toBe('off')
  expect(dialogueBudget(m.update({ speedLimit:100, lowPowerMode:true }, 67000))).toBe('off')
})
it('does not erase players quoting an announcement or asking about the ring', () => {
  expect(gameAnnouncement('垂直発射装置が活性化されるわよ。')).toBe(true)
  expect(gameAnnouncement('新しいキルリーダーが誕生しました')).toBe(true)
  for (const line of ['垂直発射装置が活性化されるわよって言った？','リングが閉じるよ','チャンピオンが倒されました？','先に逃げて！リングの縮小を開始します']) {
    expect(gameAnnouncement(line)).toBe(false)
  }
})
it('recognizes loot only when the surrounding mechanics support it', () => {
  const line = 'これって漁ってる最中にこのモブに触られたら'
  expect(gameCaptionTerms(line, []).map(t => t.target)).toEqual(expect.arrayContaining(['小怪','搜物資']))
  expect(gameCaptionTerms('この辺のファーム', [{source:line}])).toContainEqual({source:'ファーム', target:'刷資源'})
  for (const text of ['漁船で漁ってる最中に','牧場のファーム','映画のモブに触った']) {
    expect(gameCaptionTerms(text, [{source:line}])).toEqual([])
  }
})
it('does not show an unfinished object or a repeated filler as an opening clause', () => {
  expect(openingPhrase('これって漁ってる最中に')).toBe(true)
  expect(openingPhrase('これって漁ってる最中にこのモブに')).toBe(false)
  expect(openingPhrase('そうそうそうそうそうです')).toBe(false)
  expect(openingPhrase('垂直発射装置が活性化されます')).toBe(false)
})

import { gameRecognitionHints } from './japanese-game-context'
it('allows an arrow recheck only with a bow and crafting evidence', () => {
  expect(gameRecognitionHints('量は作れるのに、なんで弓作へんの?', '')[0]?.source).toBe('矢は')
  expect(gameRecognitionHints('量は作れるのに値段が高い', '')).toEqual([])
  expect(gameAnnouncement('舞台が自然に戻ったよ。')).toBe(true)
  expect(gameAnnouncement('舞台が自然に戻ったよって聞こえた')).toBe(false)
})

it('keeps questions about loot but filters an isolated game item announcement', () => {
  expect(gameAnnouncement('拡張エネルギーマガジンを発見。レベル３だ。')).toBe(true)
  expect(gameAnnouncement('拡張エネルギーマガジンを発見した？')).toBe(false)
  expect(gameAnnouncement('拡張エネルギーマガジンを発見したら教えて')).toBe(false)
})

it('bounds an isolated game battle cry without erasing player quotes', () => {
  expect(gameAnnouncement('ドリルで切り裂いてやる！')).toBe(true)
  expect(gameAnnouncement('切り裂いてやる!')).toBe(true)
  for (const text of ['切り裂いてやるって言った？', '切り裂いてやる', '今から切り裂いてやる！', '切り裂いてやる！逃げよう']) {
    expect(gameAnnouncement(text)).toBe(false)
  }
})

import { dialogueDraft } from './japanese-game-context'
it('limits a long draft to a real contiguous clause, excluding unfinished topics and denials', () => {
  expect(dialogueDraft('さっき味方と相談してから、次に行こう')).toBe('さっき味方と相談してから')
  expect(dialogueDraft('さっき味方と相談してからではない')).toBeUndefined()
  expect(dialogueDraft('さっき味方と相談してから、というわけではない')).toBeUndefined()
  expect(dialogueDraft('右にいたのは田中さんと')).toBeUndefined()
})
it('distinguishes complete automated notices from similar player questions and reports', () => {
  for (const line of ['ケアパッケージを輸送中です。','警告、リングの縮小まで残り３０秒です','レプリケーターが降下中です','チャンピオンが脱落しました！']) {
    expect(gameAnnouncement(line)).toBe(true)
    expect(dialogueDraft(line)).toBeUndefined()
    expect(gameAnnouncement(line + 'って聞こえた')).toBe(false)
  }
  expect(gameAnnouncement('ケアパッケージを輸送中ですか？')).toBe(false)
  expect(gameAnnouncement('リングの縮小まで残り30秒、行こう')).toBe(false)
})

import { radioAnnouncement } from './japanese-game-context'
it('keeps first-person reloads, requests and quotes while removing only formal game radio responses', () => {
  expect(gameAnnouncement('次のリングに入っています。')).toBe(true)
  expect(gameAnnouncement('次のリングに入っていますか？')).toBe(false)
  expect(gameAnnouncement('リロード中です')).toBe(false)
  expect(radioAnnouncement('リロード中です。')).toBe(true)
  for (const s of ['まだリロード中です','リロード中ですか？','リロードして！','俺今リロード中です','リロード中ですって言ったよ','次のリングに入っています、今行こう']) {
    expect(radioAnnouncement(s)).toBe(false)
  }
})
it('supports confirmed words in a longer packet and respects non-game contexts', () => {
  expect(dialogueDraft('その後はいろんなゲームやりある意味だから')).toBe('その後はいろんなゲームやり')
  expect(gameCaptionTerms('ファイト来る', [])).toContainEqual({source:'ファイト', target:'交戰'})
  expect(gameCaptionTerms('ボクシングのファイト来るよ', [])).toEqual([])
  expect(gameCaptionTerms('リブート使う', [{source:'パソコンの調子が悪い'}])).toEqual([])
})

import { gameModelInput } from './japanese-game-context'
it('retains the original verb and polarity of a fight prediction', () => {
  for (const source of ['これ絶対ファイト来るな','ここでファイト来ないよ','絶対にファイトするな']) {
    const terms = gameCaptionTerms(source, [])
    expect(terms.some(t => t.source === 'ファイト')).toBe(false)
    expect(gameModelInput(source,terms,[])).toBe(source)
  }
})
it('isolates clipped formal ring broadcasts without erasing player questions or sentences', () => {
  for (const s of ['リングに入っています。','のリングの中に入っております','すでにリングに入っています']) {
    expect(radioAnnouncement(s)).toBe(true)
    expect(radioAnnouncement(s + 'って言ってた')).toBe(false)
  }
  expect(radioAnnouncement('リングに入っていますか？')).toBe(false)
  expect(radioAnnouncement('俺らリングに入ってるよ')).toBe(false)
  expect(radioAnnouncement('リングに入っています、こっち来て')).toBe(false)
  expect(gameAnnouncement('リングに入っています。')).toBe(false)
})

it('distinguishes clipped item audio from quotes, questions and real equipment requests', () => {
  for (const s of ['ケアパッケージがあるわ','ヤッケージがあるわ','フェンスを設置します。']) expect(gameAnnouncement(s)).toBe(true)
  for (const s of ['ケアパッケージがあるわけじゃない','ケアパッケージがあるわって言った','ケアパッケージがあるわ？','パイロン置いて']) expect(gameAnnouncement(s)).toBe(false)
})
it('uses surrounding player actions for abilities and excludes traffic', () => {
  expect(gameCaptionTerms('パイロンも中置いちゃいますか',[])).toContainEqual({source:'パイロン',target:'攔截塔'})
  expect(gameCaptionTerms('ウルトをここにもらおうかな',[])).toContainEqual({source:'ウルト',target:'大招'})
  for (const s of ['道路工事でパイロンを置いちゃった','ウルトラマンを使って','農場のファーム']) expect(gameCaptionTerms(s,[])).toEqual([])
})
it('only asks the engine to recheck a plausible pylon call, without changing an ordinary file', () => {
  expect(gameRecognitionHints('パイルも中置いちゃいますか','')[0]).toMatchObject({source:'パイロン',misheard:['パイル']})
  expect(gameRecognitionHints('ファイルを中に置いちゃった','そのフォルダの中で')).toEqual([])
  expect(gameRecognitionHints('パイロットを見た','')).toEqual([])
})

it('rejects standalone item pings and preserves player quotes, questions and herbs', () => {
  for (const call of ['こっちにハーベスターを発見！','できるときにアップグレードしないとね。']) {
    expect(gameAnnouncement(call)).toBe(true)
    expect(gameAnnouncement(call+'って言った')).toBe(false)
  }
  for (const ping of ['そっちにハーブした!', 'こっちにハーベスター', 'ここに進化ハーベスタ']) {
    expect(radioAnnouncement(ping)).toBe(true)
    expect(gameAnnouncement(ping)).toBe(false)
    expect(radioAnnouncement(ping+'？')).toBe(false)
  }
  for (const s of ['あっちにハーブ植えた', 'そこにハーベスターある？','こっちにハーベスターを発見、拾いに行って']) {
    expect(radioAnnouncement(s)).toBe(false)
  }
})

it('only locks counted kills and weapon names in context', () => {
  for (const s of ['15キル取ってチャンピオン取ったら','３キルだ','五キル']) {
    expect(gameCaptionTerms(s,[])).toContainEqual({source:'キル',target:'擊殺'})
  }
  for (const s of ['15キロ','３キルト','スキルを使って3キルした','ピーキーな操作']) {
    expect(gameCaptionTerms(s,[])).toEqual([])
  }
  expect(gameCaptionTerms('ピーキーを拾う',[{source:'APEX'}])).toContainEqual({source:'ピーキー',target:'和平使者'})
})

it('filters clipped equipment announcements but keeps discussion of them', () => {
  for (const line of ['グレードできるときにアップグレードしないとね！','脱出タワーを設置します','注射器を使用しています','敵と交戦中です']) {
    expect(gameAnnouncement(line)).toBe(true)
    expect(gameAnnouncement(line+'？')).toBe(false)
    expect(gameAnnouncement(line+'って聞こえた')).toBe(false)
  }
  expect(gameCaptionTerms('注射もう一つある？',[{source:'シールド割れた'}])).toContainEqual({source:'注射',target:'注射器'})
  expect(gameCaptionTerms('病院で注射する',[{source:'シールド割れた'}])).not.toContainEqual({source:'注射',target:'注射器'})
})

it('keeps player calls around complete game cues and protects quotations', () => {
  const gear = '強化された武器を手に入れた。すぐに使えるよ'
  const location = 'こっちに何があるか見てみよう'
  expect(playerDialogue(gear + 'また飛びますか')).toBe('また飛びますか')
  expect(playerDialogue(gear)).toBe('')
  expect(playerDialogue('ここここ' + location + 'これ取れるよ')).toBe('ここここ。これ取れるよ')
  expect(playerDialogue('了解' + gear + '次は2人じゃないよ')).toBe('了解' + gear + '次は2人じゃないよ')
  expect(radioAnnouncement(gear + 'また飛びますか')).toBe(true)
  for (const line of [location, gear + '？', gear + 'って言ってた', '「' + gear + '」', '昨日' + gear, gear + 'ならください']) {
    expect(playerDialogue(line)).toBe(line)
  }
})

it('excludes isolated ammo pings and keeps ordinary loot questions and comments', () => {
  for (const cue of ['アモを発見','ヘビーアモを発見！','ヘビヤンモン発見','ライトアモ発見']) expect(gameAnnouncement(cue)).toBe(true)
  for (const cue of ['ヘビーアモを発見？','アモを発見したら教えて','ヘビを発見','ヘビーアモを発見って言った']) expect(gameAnnouncement(cue)).toBe(false)
  expect(gameCaptionTerms('右前から仲間がピークしてた?',[])).toContainEqual({source:'ピーク',target:'探頭'})
  expect(gameCaptionTerms('需要がピークしてた？',[{source:'回復'}])).not.toContainEqual({source:'ピーク',target:'探頭'})
})

it('isolates ammunition announcements while preserving player questions and commands',()=>{
  for(const line of ['アモを発見。','ヘビヤンモン発見','ヘビーアモを発見しました！']) expect(gameAnnouncement(line)).toBe(true)
  for(const line of ['アモを発見？','ヘビーアモを発見したよ','アモを発見って言った？','アモを発見したら教えて']) {
    expect(gameAnnouncement(line)).toBe(false)
    expect(playerDialogue(line)).toBe(line)
  }
  expect(playerDialogue('了解、ライトアモを発見。次は右に行くよ')).toBe('了解。次は右に行くよ')
})

it('uses recent combat context for squad abbreviations and excludes unrelated senses',()=>{
  const fight=[{source:'敵にグレを投げて'}]
  for(const [line,source,target] of [['周りの車線あるから','車線','槍線'],['グレで降ろせばいい','グレ','手榴彈'],
    ['上キープだけでいいよ','上キープ','守住高處'],['最終アンチ右下に','最終アンチ','最後安全區'],['キルポどんぐらい','キルポ','擊殺分']]){
    expect(gameCaptionTerms(line,fight)).toContainEqual({source,target})
  }
  for(const s of ['高速道路の周りの車線','グレードを上げて','歌って上キープで','スキルポイント','最終アンチコメント']){
    expect(gameCaptionTerms(s,fight).filter(t=>['車線','グレ','上キープ','キルポ','最終アンチ'].includes(t.source))).toEqual([])
  }
})

import { localizeSquad, recoverScoreTerm, unreliableSpeakerCue } from './japanese-game-context'

it('checks score homophones against audio and limits the fallback to scoring contexts', () => {
  const call = '結構早いよな。やっぱキレボ取ってるなみんな。'
  expect(gameRecognitionHints(call, '')[0]?.source).toBe('キルポ')
  expect(recoverScoreTerm(call, [])).toEqual({source:'キレボ', target:'擊殺分'})
  expect(recoverScoreTerm(call, [{source:'キレボ', target:'Kirebo'}])).toBeUndefined()
  expect(recoverScoreTerm('キレボ取ってる', [])).toBeUndefined()
  expect(recoverScoreTerm('みんなの録音でキレボ取ってる', [])).toBeUndefined()
  expect(gameCaptionTerms('キルポ取ってるなみんな', [])).toContainEqual({source:'キルポ',target:'擊殺分'})
  expect(gameModelInput('今11部隊だから',[],[])).toBe('今部隊の数は11だから')
  for (const s of ['今第11部隊だから','今11部隊じゃない','今11部隊だった']) expect(gameModelInput(s,[],[])).toBe(s)
  expect(gameCaptionTerms('キングダムが残ってる',[])).toContainEqual({source:'キングダム',target:'Kingdom'})
  expect(gameCaptionTerms('漫画のキングダムが残ってる',[])).toEqual([])
})

it('preserves players around announcements without learning character voices', () => {
  for (const s of ['リングは近いぞまだ1分もある','ヴァルキリー、飛行体勢、オールグリーン！',
    'アーセナルが利用可能になりました。','スコープを発見。中距離用','に移動しましょう']) expect(gameAnnouncement(s)).toBe(true)
  for (const s of ['攻撃！','あそこに移動しましょう','はい。スコープを発見。中距離用']) {
    expect(unreliableSpeakerCue(s)).toBe(true)
    expect(gameAnnouncement(s)).toBe(false)
  }
  expect(playerDialogue('今飛んだ！リングは近いぞ、まだ１分もある。')).toBe('今飛んだ！')
  for (const s of ['「リングは近いぞまだ1分もある」って言った','あのリングは近いぞまだ1分もある',
    'リングは近いぞまだ1分もある？','次の場所に移動しましょう','一緒に攻撃！']) {
    expect(gameAnnouncement(s)).toBe(false)
    expect(playerDialogue(s)).toBe(s)
  }
})

it('respects personal squad names and avoids matching a compound', () => {
  const recent = [{ source: '敵部隊を撃破' }]
  expect(localizeSquad('このチーム', '這支球隊', recent, [])).toBe('這支隊伍')
  expect(localizeSquad('このチーム', '這支球隊', recent, [{ source: 'チーム', target: '球隊' }])).toBe('這支球隊')
  expect(localizeSquad('スチーム', '球隊', recent, [])).toBe('球隊')
})

it('keeps squad counts distinct from numbered units, digit mismatches and negation', () => {
  const ordinal = '現在有第11部隊在'
  expect(localizeSquad('今11部隊だから', ordinal, [], [])).toBe('現在有11支隊伍在')
  expect(localizeSquad('今は３部隊だよ', '還有第 3 部隊', [], [])).toBe('還有3支隊伍')
  for (const line of ['今第11部隊だから', '今11部隊じゃない', '今12部隊だから', '今11部隊だった']) {
    expect(localizeSquad(line, ordinal, [], [])).toBe(ordinal)
  }
  expect(unreliableSpeakerCue('そこにいるリングは近いぞ')).toBe(true)
  expect(unreliableSpeakerCue('捜索しましょう。')).toBe(true)
  expect(unreliableSpeakerCue('捜索しましょうって言ったよ')).toBe(false)
})

it('keeps quoted and interrogative item calls while suppressing isolated character lines', () => {
  for (const line of ['ヘビーアモンを発見', 'ハッハッハ、追跡されているとも知らずに']) {
    expect(gameAnnouncement(line)).toBe(true)
    for (const phrase of [line + '？', '「' + line + '」って言った', line + 'じゃないよ']) {
      expect(gameAnnouncement(phrase)).toBe(false)
      expect(playerDialogue(phrase)).toBe(phrase)
    }
  }
  expect(gameAnnouncement('アモンを発見')).toBe(false)
  expect(playerDialogue('ヘビーアモンを発見。これ取って')).toBe('これ取って')
})

it('only interprets similar sounding supplies and placements in combat context', () => {
  const battle = [{source:'アーマー割れたよ'}]
  for (const [line, target] of [['パイルも中置いちゃいますか', '攔截塔'], ['バッテトイレを1個ずつ開けれるよこれ', '護盾電池和醫療箱']]) {
    expect(gameCaptionTerms(line, battle).map(t => t.target)).toContain(target)
    expect(gameCaptionTerms(line, []).map(t => t.target)).not.toContain(target)
  }
  expect(gameCaptionTerms('工事でパイルも中置いちゃいますか', battle).map(t => t.target)).not.toContain('攔截塔')
  expect(gameCaptionTerms('トイレに行く', battle).map(t => t.target)).not.toContain('護盾電池和醫療箱')
})

it('preserves a location call before a map ping and protects normal scope questions', () => {
  expect(playerDialogue('こここここっちに何があるか見てみよう')).toBe('ここここ')
  expect(playerDialogue('こっちに何があるか見てみよう')).toBe('こっちに何があるか見てみよう')
  expect(gameAnnouncement('発見。中距離用だ')).toBe(true)
  expect(gameAnnouncement('スコープを発見。中距離用だ。')).toBe(true)
  expect(gameAnnouncement('発見。中距離用だ？')).toBe(false)
  expect(gameAnnouncement('中距離用だ')).toBe(false)
})
