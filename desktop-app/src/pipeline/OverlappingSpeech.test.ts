import { expect, it, vi } from 'vitest'
vi.mock('electron', () => ({}))
import { additionalSpeech, OverlapWindows, sameReply, replyClause, confirmedReply, distinctAnswer, safeAddress, verifiedTurn } from './OverlappingSpeech'

const main = '警察がめっちゃ遊べるんだここ'
const missing = '三箇所に分かれて登りましょう'
it('accepts only a distinct voice and does not assume a channel order', () => {
  for (const [a,b] of [[main,missing],[missing,main]]) {
    expect(additionalSpeech(a,b,'はい、' + main + 'だね','')).toBe(missing)
    expect(additionalSpeech(a,b,'', '')).toBeUndefined()
    expect(additionalSpeech(a,b,main,missing)).toBeUndefined()
    expect(additionalSpeech(a,b,main + '。' + missing, '')).toBeUndefined()
  }
})
it.each(['はい', 'メロマンくせえ', 'だからこんなボコン', '123456', 'あああああああ', '警察が遊べるんだ', 'OK OK OK OK'])('rejects fragments, noise and echoes %s', other => {
  expect(additionalSpeech(main, other, main, '')).toBeUndefined()
})
it('takes each preview sample once and drops old audio after a gap', () => {
  const windows = new OverlapWindows()
  const pcm = Float32Array.from({ length: 112000 }, (_,i) => i)
  expect(windows.push(pcm.subarray(0,32000),32000)).toBeUndefined()
  expect(windows.push(pcm.subarray(0,32000),32000)).toBeUndefined()
  const first = windows.push(pcm.subarray(24000,64000),64000)!
  expect(first[0]).toBe(0)
  expect(first[32000]).toBe(32000)
  expect(first[63999]).toBe(63999)
  expect(windows.push(pcm.subarray(0,64000),64000)).toBeUndefined()
  const second = windows.push(pcm.subarray(64000),112000)!
  expect(second[0]).toBe(32000)
  expect(second[63999]).toBe(95999)
  expect(windows.push(pcm.subarray(0,48000),192000)).toBeUndefined()
})

it('keeps the actual window time when delivery is late', () => {
  const windows = new OverlapWindows()
  windows.push(new Float32Array(74500),74500)
  expect(windows.lastWindowEnd).toBe(64000)
  windows.push(new Float32Array(48000),122500)
  expect(windows.lastWindowEnd).toBe(96000)
})

it('recovers complete short turns only beside a well-matched primary voice', () => {
  for (const reply of ['質問いいですか？', '了解しました', '右に行ってください']) {
    expect(additionalSpeech(reply, main, main, '')).toBe(reply)
    expect(additionalSpeech(reply, main, main, reply)).toBeUndefined()
    expect(additionalSpeech(reply, main, main.slice(0, 7), '')).toBeUndefined()
  }
})

it('requires the same statement, including count and polarity, on the second reading', () => {
  expect(sameReply('あと２人でヘリに乗ります。', 'あと2人でヘリに乗ります')).toBe(true)
  expect(sameReply('あと2人でヘリに乗ります', 'あと3人でヘリに乗ります')).toBe(false)
  expect(sameReply('ここから先は絶対に入れないと思います', 'ここから先は絶対に入れると思います')).toBe(false)
  expect(sameReply('間に合います', '間に合いません')).toBe(false)
  expect(sameReply('信じられないよなと思って', '全然知られないよな本当に')).toBe(false)
})
it('rejects a clipped secondary thought next to a strong main match', () => {
  expect(additionalSpeech(main, '三箇所に分かれてみんなで', main, '')).toBeUndefined()
})

it('allows an independently verified short predicate and recovers a partial tail', () => {
  const primary='やばい武器壊れそう'
  const reply='そんなゆったりでいいんだ'
  expect(additionalSpeech(primary, reply, primary, '')).toBe(reply)
  expect(additionalSpeech(primary, reply, primary+'りでいいんだ', '')).toBe(reply)
  expect(additionalSpeech(primary, reply, primary+reply, '')).toBeUndefined()
  expect(additionalSpeech(primary, reply, primary, reply)).toBeUndefined()
  expect(sameReply(reply, reply+'。')).toBe(true)
  expect(sameReply('車で向かう方がいいのかどっちですか', '船で向かう方がいいのかどっちですか')).toBe(false)
})
it('keeps a complete predicate before an unfinished connector without inventing a continuation', () => {
  expect(replyClause('登れば攻略できると思いますなんで')).toBe('登れば攻略できると思います')
  expect(replyClause('やってはいけません')).toBe('やってはいけません')
  expect(replyClause('できると思いますが無理です')).toBe('できると思いますが無理です')
})
it('pads a short last window on the left, preserves timing and does not replay the same end', () => {
  const w = new OverlapWindows()
  const a = new Float32Array(40000).fill(.5)
  const result = w.push(a, 84000, true)!
  expect(result.length).toBe(64000)
  expect(result[23999]).toBe(0)
  expect(result[24000]).toBe(.5)
  expect(w.lastWindowEnd).toBe(84000)
  expect(w.push(a, 84000, true)).toBeUndefined()
  expect(w.push(new Float32Array(24000), 108000)?.[0]).toBe(.5)
})

it('keeps only an independently heard question when the form of address changed', () => {
  expect(confirmedReply('田中さんどこ行きました？','山田さん、どこ行きましたか？')).toBe('どこ行きました？')
  expect(confirmedReply('田中さんがどこ行きました？','山田さんがどこ行きましたか？')).toBeUndefined()
  expect(confirmedReply('田中さん何人いました？','山田さん何人いませんでした？')).toBeUndefined()
})

it('accepts a full independent sentence beside a long, partially transcribed foreground', () => {
  const voice = 'ここから先のことなんだけどちょっと警察がめっちゃ遊べるんだここ'
  expect(additionalSpeech(voice, missing, main, '')).toBe(missing)
  expect(additionalSpeech(voice, missing, '警察が', '')).toBeUndefined()
})
it('recognizes imminent events with a confirmed stem and declines a bare fragment', () => {
  const foreground = 'そんなゆったりでいいんだ'
  expect(additionalSpeech(foreground, 'やばい武器壊れそう', 'これゆったりでいいんだ', '')).toBe('やばい武器壊れそう')
  expect(additionalSpeech(foreground, 'それはそう', foreground, '')).toBeUndefined()
  expect(additionalSpeech(foreground, 'やばい武器壊れそう', foreground, '武器壊れそう')).toBeUndefined()
})
it('omits an address disputed by an overlapping window only for the same exact question', () => {
  const line = '田中さんどこ行きました？'
  expect(confirmedReply(line, line, ['山田さんどこ行きましたか？'])).toBe('どこ行きました？')
  expect(confirmedReply(line, line, ['山田さん何食べましたか？'])).toBe(line)
})

it('allows spelling and a missing interjection while preserving the predicate', () => {
  expect(sameReply('やばい武器壊れそう','ヤバい、武器壊れそう')).toBe(true)
  expect(sameReply('やばい武器壊れそう','武器が壊れない')).toBe(false)
  expect(sameReply('やばいあと3人います','あと2人います')).toBe(false)
  const q='田中さん、どこ行きました？'
  expect(safeAddress(q,[],[])).toBe('どこ行きました？')
  expect(safeAddress(q,['田中さん、聞こえる？'],[])).toBe(q)
  expect(safeAddress(q,[],[{source:'田中',target:'田中'}])).toBe(q)
  expect(safeAddress('田中さんがどこ行きました？',[],[])).toBe('田中さんがどこ行きました？')
})

it('keeps complete quiet replies but rejects duplicates, changed facts and effects', () => {
  const line = '家できてるやん'
  expect(verifiedTurn(line, line + '。', '簡易的な家を作ってる今')).toBe(true)
  expect(verifiedTurn(line, line, line)).toBe(false)
  expect(verifiedTurn('3人いるよ', '2人いるよ', '')).toBe(false)
  expect(verifiedTurn('もうできてる', 'もうできてない', '')).toBe(false)
  expect(verifiedTurn('音楽だった', '音楽だった', '')).toBe(false)
  expect(additionalSpeech(main, 'もう行こう', main, '')).toBe('もう行こう')
  expect(additionalSpeech(main, 'もう行こう', main, 'もう行こう')).toBeUndefined()
})

it('flushes an unanalysed short final already covered by a growing preview exactly once', () => {
  const w = new OverlapWindows()
  const audio = new Float32Array(38400).fill(.25)
  expect(w.push(audio, 125000)).toBeUndefined()
  const tail = w.push(audio, 125000, true)
  expect(tail?.[63999]).toBe(.25)
  expect(w.push(audio, 125000, true)).toBeUndefined()
  expect(sameReply('家できてるやん', '家できてるよ')).toBe(true)
  expect(sameReply('家できてるやん', '出てきてるやん')).toBe(false)
})

it('requires a second audio window for ambiguous stock courtesies from separation', () => {
  expect(confirmedReply('すいません。', 'すいません')).toBeUndefined()
  expect(confirmedReply('すいません。', 'すいません', ['すいません'])).toBe('すいません。')
  expect(confirmedReply('すいません、ここに敵がいます', 'すいませんここに敵がいます')).toBeTruthy()
  expect(verifiedTurn('すいません', 'すいません', '')).toBe(false)
})

it('separates a short verb reply without treating the polite ending as an echo', () => {
  const primary = '見守っていてくださいはいぜひお願いします'
  expect(additionalSpeech(primary,'見ます。',primary,'')).toBe('見ます。')
  expect(additionalSpeech(primary,'見ます。',primary+'見ます','')).toBeUndefined()
  expect(additionalSpeech(primary,'見ます。',primary,'見ました')).toBeUndefined()
  expect(additionalSpeech(primary,'します。',primary,'')).toBeUndefined()
  expect(confirmedReply('見ます。','寝ます')).toBeUndefined()
  expect(confirmedReply('見ます。','見ます')).toBeTruthy()
  expect(confirmedReply('オブザーバー視点みたいな','オブザー視点みたいな')).toBeTruthy()
})

it('checks short urgent team commands against foreground, repeats and polarity', () => {
  const foreground = 'ちょっと回復してから行きます'
  expect(additionalSpeech(foreground, '早く逃げて', foreground, '')).toBe('早く逃げて')
  expect(additionalSpeech(foreground, '早く逃げて', foreground, '早く逃げて')).toBeUndefined()
  expect(additionalSpeech(foreground, '早く逃げて', '回復して', '')).toBeUndefined()
  expect(confirmedReply('早く逃げて', '早く逃げてない')).toBeUndefined()
  expect(confirmedReply('早く逃げて', '早く逃げて！')).toBe('早く逃げて')
})

it('keeps short tactical calls only with independent foreground evidence', () => {
  expect(additionalSpeech(main, '下がれ', main, '')).toBe('下がれ')
  expect(additionalSpeech(main, '逃げて', main, '逃げて')).toBeUndefined()
  expect(additionalSpeech(main, '下がれ', '隣の家', '')).toBeUndefined()
  expect(confirmedReply('下がれ', '下がらない')).toBeUndefined()
})
it('does not turn a separated announcement into a teammate', () => {
  expect(additionalSpeech(main, '垂直発射装置が活性化されるわよ', main, '')).toBeUndefined()
  expect(verifiedTurn('半分の部隊が自然に戻ったよ', '半分の部隊が自然に戻ったよ', '')).toBe(false)
})

import { craftingHints, confirmedCraft } from './OverlappingSpeech'
it('retains just the corroborated item pair and action without a guessed command', () => {
  const plain = '風ルーンと星ルームをクラフトしてるんで選んでください'
  const second = '風ローンと星ルーンを選択するんで'
  const checked = '風ルーンと星ルーンをクラフトするんで'
  expect(confirmedCraft(plain, second, checked)).toBe('風ルーンと星ルーンをクラフト')
  expect(craftingHints(plain, '光ルーンと星ルーンを選択するんで')).toEqual([])
  expect(craftingHints(plain, '風ローンと星ルーンを作らない')).toEqual([])
  expect(confirmedCraft(plain, second, '風ルーンと星ルーンをスクラップするんで')).toBeUndefined()
  expect(confirmedCraft(plain, second, '風ルーンと星ルーンをクラフトするな')).toBeUndefined()
})

it('can share the topic across speakers without repeating the original predicate', () => {
  const primary='ホットスナック系ミニストップ強いイメージあるミニストップ'
  const remote='うわーわかるミニストップのポテトガチ美味い'
  const main='強いイメージあるやつはまあまあまあうまい'
  expect(additionalSpeech(remote,main,primary,'')).toBe(remote)
  expect(additionalSpeech(main,remote,primary,remote)).toBeUndefined()
  expect(additionalSpeech(main,remote,primary + remote,'')).toBeUndefined()
  expect(sameReply(remote,'分かる、ミニストップのポテト、ガチ美味い')).toBe(true)
  expect(sameReply(remote,'分かる、ミニストップのポテト、ガチ美味くない')).toBe(false)
})

it('recovers a separately confirmed response only with a continuous foreground anchor', () => {
  const anchor = 'やっぱこれが戦いの世界'
  for (const answer of ['たしかに!', 'なるほどね', 'わかった', 'そうなんだ']) {
    expect(additionalSpeech(answer, anchor, anchor + 'だよ', '')).toBe(answer)
    expect(additionalSpeech(anchor, answer, anchor, '')).toBe(answer)
    expect(additionalSpeech(anchor, answer, anchor + answer, '')).toBeUndefined()
    expect(additionalSpeech(anchor, answer, anchor, answer)).toBeUndefined()
    expect(additionalSpeech(anchor, answer, 'これが', '')).toBeUndefined()
  }
  expect(additionalSpeech('そうなんだ', anchor, anchor + 'そう', '')).toBeUndefined()
  expect(confirmedReply('たしかに!', 'たしかに')).toBe('たしかに!')
  expect(confirmedReply('たしかに!', 'たしかじゃない')).toBeUndefined()
})
it('does not recover an echo across Japanese scripts or an ambiguous question', () => {
  expect(additionalSpeech(main,'たしかに!',main,'確かにそう')).toBeUndefined()
  expect(additionalSpeech(main,'確かに',main+'たしかに','')).toBeUndefined()
  expect(additionalSpeech(main,'なるほどね',main,'成る程')).toBeUndefined()
  expect(additionalSpeech(main,'分かった？',main,'')).toBeUndefined()
})

import { remoteTurn, confirmRemote } from './OverlappingSpeech'
it('confirms radio reactions across equivalent kana, not a single ambiguous syllable or a nearby echo', () => {
  const first = 'そうねそうかそうかそっか'
  expect(remoteTurn(first, main, main, '')).toBe(first)
  expect(confirmRemote(first, 'そうねそうかそうかそうか', first)).toBe(first)
  expect(confirmRemote(first, 'そうじゃない', first)).toBeUndefined()
  expect(remoteTurn(first, main, main + 'そっかそうか', '')).toBeUndefined()
  expect(remoteTurn('うん', main, main, '')).toBeUndefined()
  expect(remoteTurn('そうですね', main, '今日は', '')).toBeUndefined()
  expect(remoteTurn('はいはいはいはい', main, main, 'はいはいはい')).toBeUndefined()
})
it('keeps only the shared response and never promotes an announcement, negation or a disputed name', () => {
  const phrase = '確かにそうやわ'
  const first = 'そうやんなや' + phrase
  expect(remoteTurn(first, main, main, '')).toBe(phrase)
  expect(confirmRemote(first, 'あ、いや、' + phrase, phrase)).toBe(phrase)
  expect(confirmRemote(first, '違う、' + phrase, phrase)).toBeUndefined()
  for (const line of ['ケアパッケージを輸送中です', 'レプリケーターが降下中です', 'ご視聴ありがとうございました']) {
    expect(remoteTurn(line, main, main, '')).toBeUndefined()
  }
  expect(confirmRemote('田中さんもいるよ','山田さんもいるよ','田中さんもいるよ')).toBeUndefined()
  expect(confirmRemote('二人いるよ', '三人いるよ', '二人いるよ')).toBeUndefined()
})
it('requires a separate foreground and an unchanged full lexical reply', () => {
  const phrase = '後ろにも敵がいるよ'
  expect(remoteTurn(phrase,main,main,'')).toBe(phrase)
  expect(remoteTurn(phrase,main,main+phrase,'')).toBeUndefined()
  expect(confirmRemote(phrase, phrase+'。', phrase)).toBe(phrase)
  expect(confirmRemote(phrase, '後ろに敵はいないよ', phrase)).toBeUndefined()
})

import { OverlappingSpeech } from './OverlappingSpeech'
import { WhisperWorkerClient } from '../engines/stt/whisper-worker-client'
it.each(['complete', 'reset'])('keeps the hinted third reading within the active overlap check (%s)', async mode => {
  vi.useFakeTimers()
  const pcm = new Float32Array(64000)
  const worker = vi.spyOn(WhisperWorkerClient.prototype, 'transcribe').mockResolvedValue({ tracks:[pcm,pcm], cuts:[], original:[] })
  const processor = new OverlappingSpeech()
  const cue = { guided:true as const, segment:'live:1', speechSeconds:3, captureStartSample:0, captureEndSample:64000 }
  const heard = [main, '風ルーンと星ルームをクラフトしてるんで選んでください']
  const check = Promise.withResolvers<{ text:string }>()
  const stt = {
    recognizeWords: async () => [{ text:heard.shift(), start:.4, end:3 }],
    processAudio: vi.fn().mockResolvedValue({ text:'風ローンと星ルーンを選択するんで' }),
    recognizeWithHints: vi.fn().mockReturnValue(check.promise)
  }
  const translator = { translate:vi.fn().mockResolvedValue('製作風符文和星符文') }
  const publish = vi.fn()
  try {
    processor.push(pcm, cue, { stt, translator, glossary:[], publish,
      current:()=>true } as unknown as Parameters<OverlappingSpeech['push']>[2], true)
    processor.remember(main, cue)
    await vi.advanceTimersByTimeAsync(0)
    expect(stt.recognizeWithHints).toHaveBeenCalledOnce()
    const signal = stt.recognizeWithHints.mock.calls[0][3] as AbortSignal
    expect(signal).toBe(stt.processAudio.mock.calls[0][3])
    expect(signal.aborted).toBe(false)
    if (mode === 'reset') processor.reset()
    expect(signal.aborted).toBe(mode === 'reset')
    // Even an engine that ignores cancellation can return the old result.
    check.resolve({ text:'風ルーンと星ルーンをクラフトするんで' })
    await vi.advanceTimersByTimeAsync(0)
    expect(translator.translate).toHaveBeenCalledTimes(mode === 'reset' ? 0 : 1)
    expect(publish).toHaveBeenCalledTimes(mode === 'reset' ? 0 : 1)
    if (mode === 'complete') expect(publish).toHaveBeenCalledWith('風ルーンと星ルーンをクラフト','製作風符文和星符文')
  } finally { processor.reset(); worker.mockRestore(); vi.useRealTimers() }
})

it.each(['late', 'reset', 'duplicate'])('matches a delayed real caption only in its own session (%s)', async mode => {
  vi.useFakeTimers()
  const pcm = new Float32Array(64000)
  const worker = vi.spyOn(WhisperWorkerClient.prototype, 'transcribe').mockResolvedValue({tracks:[pcm,pcm], cuts:[], original:[]})
  const processor = new OverlappingSpeech()
  const cue = { guided:true as const, segment:'live:1', speechSeconds:3, captureStartSample:0, captureEndSample:64000 }
  const heard = [main,'そうねそうかそうかそっか']
  const publish = vi.fn()
  const translator = { translate:vi.fn().mockResolvedValue('原來如此') }
  const stt = { recognizeWords:async () => [{ text:heard.shift(), start:.4, end:3 }],
    processAudio:async () => ({text:'そうねそうかそうかそうか'}) }
  try {
    processor.push(pcm, cue, { stt, translator, glossary:[], publish,
      current:()=>true } as unknown as Parameters<OverlappingSpeech['push']>[2], true)
    await vi.advanceTimersByTimeAsync(2110)
    expect(publish).not.toHaveBeenCalled()
    if (mode === 'reset') processor.reset()
    processor.remember(main + (mode === 'duplicate' ? 'そうねそうかそうかそっか' : ''),cue)
    await vi.advanceTimersByTimeAsync(4000)
    expect(publish).toHaveBeenCalledTimes(mode === 'late' ? 1 : 0)
    if (mode === 'late') expect(publish).toHaveBeenCalledWith('そうねそうかそうかそっか','原來如此')
  } finally { processor.reset(); worker.mockRestore(); vi.useRealTimers() }
})
it('blocks the complete formal radio message on either channel and on quiet recovery', () => {
  for (const s of ['次のリングに入っています','リロード中です','シールドをリチャージ中です']) {
    expect(additionalSpeech(s,main,main,'')).toBeUndefined()
    expect(additionalSpeech(main,s,main,'')).toBeUndefined()
    expect(remoteTurn(s,main,main,'')).toBeUndefined()
    expect(verifiedTurn(s,s,main)).toBe(false)
  }
})
it('rejects a clipped formal radio response on all optional paths', () => {
  const clipped = 'リングに入っています。'
  expect(additionalSpeech(main, clipped, main, '')).toBeUndefined()
  expect(remoteTurn(clipped, main, main, '')).toBeUndefined()
  expect(verifiedTurn(clipped, clipped, main)).toBe(false)
  const player = 'こっから上見てくるね'
  expect(additionalSpeech(main, player, main, '') || remoteTurn(player, main, main, '')).toBe(player)
})

import { cutSpeech, maskSpill, speechCuts } from './DialogueAudio'
import { corroboratedTurn, echoed, possibleTurn, repeatsPublished, supportedMixture } from './DialogueReply'

it('keeps two runs separate after 192 ms of quiet and preserves phonemes', () => {
  const scores = Array.from({length:125}, (_,i) => i>=20 && i<35 || i>=41 && i<60 ? .92 : .1)
  const runs = speechCuts(scores)
  expect(runs.map(r=>r.voiced)).toEqual([15,19])
  const pcm = new Float32Array(64000).fill(.5)
  expect(cutSpeech(pcm,runs[0]).length).toBe(15*512 + 2944 + 1728)
  maskSpill(pcm,runs)
  expect(pcm[0]).toBeLessThan(.03)
  expect(pcm[22*512]).toBe(.5)
  expect(pcm[42*512]).toBe(.5)
  expect(pcm[63999]).toBeLessThan(.03)
  expect(speechCuts(scores.slice(0,26))).toHaveLength(0)
  expect(speechCuts(scores.map(x=>x*.75))).toHaveLength(0)
})

it('does not count an OK acknowledgement already in another script or a nearby echo', () => {
  for (const variant of ['ok','ＯＫ','Okay','オッケー','オーケー','おっけー']) {
    expect(echoed('オッケー','今そこで起こしたね'+variant)).toBe(true)
  }
  expect(echoed('うん、分かった','わかったよ')).toBe(true)
  expect(echoed('頼むでい','頼む！')).toBe(true)
  expect(echoed('右に行って','左に行って')).toBe(false)
})

it('requires a complete, independently confirmed reply including question and polarity', () => {
  expect(corroboratedTurn('頼む!','頼むでい',main)).toBe(true)
  expect(corroboratedTurn('右に行って','右に行って！',main)).toBe(true)
  expect(corroboratedTurn('大丈夫?','大丈夫',main)).toBe(false)
  expect(corroboratedTurn('上にいるよ','上にいないよ',main)).toBe(false)
  expect(corroboratedTurn('二人いるよ','三人いるよ',main)).toBe(false)
  for (const s of ['シールドをリチャージしてますよ','ご視聴ありがとうございました','敵を発見','次のリングに入っています','えっと','はい']) {
    expect(possibleTurn(s,main)).toBe(false)
  }
})

it.each(['split','mono','reset','late echo','busy','pending acknowledgement','solo acknowledgement'])('checks speech cuts before publishing (%s)', async mode => {
  vi.useFakeTimers()
  const pcm = new Float32Array(64000)
  const cut = {start:28000,stop:40000,voiced:23}
  const split = mode==='split'
  const worker = vi.spyOn(WhisperWorkerClient.prototype,'transcribe').mockResolvedValue(
    split ? {tracks:[pcm,pcm], cuts:[[],[cut]],original:[]} : {tracks:null,cuts:[],original:[cut]})
  const processor = new OverlappingSpeech()
  const cue = {guided:true as const, segment:'stream:2', speechSeconds:3, captureStartSample:0, captureEndSample:64000}
  const acknowledgement = mode.endsWith('acknowledgement')
  const readings = split ? [main,'頼む！','頼む'] : [acknowledgement ? '了解!' : '頼む']
  const publish = vi.fn()
  const stt = {recognizeWords:vi.fn(async () => [{text:readings.shift(),start:.1,end:.55}]),
    processAudio:vi.fn(async () => ({text:acknowledgement ? '了解' : '頼むでい'}))}
  const translator = {translate:vi.fn(async () => {
    if (mode==='late echo') processor.remember('頼む',cue)
    if (mode==='pending acknowledgement') setTimeout(() => processor.remember('了解まだそこにいるよ',cue), 160)
    return '拜託了'
  })}
  try {
    processor.push(pcm,cue,{stt,translator,publish,glossary:[],current:()=>true,
      foregroundBusy:()=>mode==='busy'} as unknown as Parameters<OverlappingSpeech['push']>[2],true)
    await vi.advanceTimersByTimeAsync(25)
    processor.remember(main,cue)
    if (mode==='reset') processor.reset()
    await vi.advanceTimersByTimeAsync(3900)
    expect(publish).toHaveBeenCalledTimes(split || mode==='mono' || mode==='solo acknowledgement' ? 1 : 0)
    if (acknowledgement) expect(translator.translate).toHaveBeenCalledOnce()
    if (mode==='busy') expect(stt.recognizeWords).not.toHaveBeenCalled()
    if (split || mode==='mono') expect(translator.translate).toHaveBeenCalledWith(expect.any(String),'ja','zh',expect.objectContaining({previousSegments:[]}))
  } finally { processor.reset();worker.mockRestore();vi.useRealTimers() }
})

it('does not restore an echoed topic glued onto a foreground acknowledgment', () => {
  const a = 'このやぐら通してきてるから'
  const b = '糸をついてこのやぐらとそうだね'
  expect(additionalSpeech(a,b,a+'、そうだねそこだけかな','')).toBeUndefined()
})

it.each(['verified','disputed','echo'])('tries an independent island after a failed merged decode (%s)', async mode => {
  vi.useFakeTimers()
  const pcm = new Float32Array(64000)
  const cuts = [{start:8000,stop:19000,voiced:16},{start:35000,stop:45500,voiced:17}]
  const worker = vi.spyOn(WhisperWorkerClient.prototype,'transcribe').mockResolvedValue(
    {tracks:[pcm,pcm],cuts:[[],cuts],original:[]})
  const processor = new OverlappingSpeech()
  const cue = {guided:true as const, segment:'test:1', speechSeconds:3, captureStartSample:0, captureEndSample:64000}
  const readings = [main,missing,'先に行って']
  const publish = vi.fn()
  const stt = {recognizeWords:vi.fn(async () => [{text:readings.shift(),start:.1,end:.58}]),
    processAudio:vi.fn().mockResolvedValueOnce({text:'場所が違います'}).mockResolvedValueOnce({text:mode==='disputed'?'先に行かない':'先に行って！'})}
  const translator = {translate:vi.fn(async () => {
    if (mode==='echo') processor.remember('先に行って',cue)
    return '先走'
  })}
  try {
    processor.push(pcm,cue,{stt,translator,publish,glossary:[],current:()=>true} as unknown as Parameters<OverlappingSpeech['push']>[2],true)
    await vi.advanceTimersByTimeAsync(25)
    processor.remember(main,cue)
    await vi.advanceTimersByTimeAsync(3500)
    expect(publish).toHaveBeenCalledTimes(mode==='verified'?1:0)
    expect(stt.processAudio).toHaveBeenCalledTimes(2)
  } finally { processor.reset();worker.mockRestore();vi.useRealTimers() }
})

it('isolates an independently heard answer only after a question on a mixed response track', () => {
  const call = 'ちょっとここ飛んできてゴールはokかい'
  const both = call + 'はーい行きます'
  expect(distinctAnswer(both, call + '？はーい、行きます')).toBe('はーい行きます')
  expect(distinctAnswer(both, call + 'はい向かいます')).toBe(both)
  for (const line of [call + 'はい行きません', '2人' + both, '「' + both + '」', '行かないの' + both]) {
    expect(distinctAnswer(line, line)).toBe(line)
  }
})

it('checks a short teammate reaction twice and suppresses a repeated reaction', () => {
  expect(corroboratedTurn('すごい！','すごい',main)).toBe(true)
  expect(corroboratedTurn('すごい','惜しい',main)).toBe(false)
  expect(corroboratedTurn('すごい','すごい','これすごいな')).toBe(false)
})

it('requires both halves of a paired response to be new and independently confirmed',()=>{
  const a='なるほど。オッケー'
  expect(corroboratedTurn(a,'なるほど、OK！',main)).toBe(true)
  expect(corroboratedTurn(a,'なるほど、了解！',main)).toBe(false)
  expect(possibleTurn(a,main+'オッケー')).toBe(false)
  expect(possibleTurn(a,main+'なるほど')).toBe(false)
})

it('does not confirm formal filler just by trimming the same mixture', () => {
  expect(supportedMixture('今ありがとうございます。', ['今俺らと同じ','でも初戦'])).toBe(false)
  expect(supportedMixture('よろしくお願いします', [])).toBe(false)
  expect(supportedMixture('ありがとう！', [])).toBe(true)
  expect(supportedMixture('そっちに向かいます', ['ここで待って','向かいます'])).toBe(false)
  expect(supportedMixture('そっちに向かいます', ['というかそっちに向かいます','ここで待って'])).toBe(true)
  expect(supportedMixture('そこには敵がいないよ', ['そこには敵が二人いないよ'])).toBe(false)
})

it('rejects a republished acknowledgement from an overlapping window only', () => {
  expect(repeatsPublished('なるほどOKOK行きますよ','なるほど！オッケー！')).toBe(true)
  expect(repeatsPublished('わかった右行くよ','わかった')).toBe(false)
  expect(repeatsPublished('なるほど、先に行って','なるほど、了解')).toBe(false)
})

import { supportedCut } from './DialogueReply'
it('checks a new technical noun on a wider track before promoting a short cut',()=>{
  expect(supportedCut('チャレンジあったよ','最終アンチだって','あそこに移動しましょう',[])).toBe(false)
  expect(supportedCut('チャレンジあったよ','最終アンチだって','ここから行こう',[])).toBe(false)
  expect(supportedCut('チャレンジあったよ','最終アンチだって','ここから行こう',['チャレンジあったよね'])).toBe(true)
  expect(supportedCut('なるほど！OK！','うん','ここから行こう',[])).toBe(true)
  expect(corroboratedTurn('OK、見てるよ','オッケー見てるよ','そっち見てて')).toBe(true)
  expect(corroboratedTurn('OK、見てるよ','オッケー見てないよ','そっち見てて')).toBe(false)
})

it('requires agreement on the answer even when the two tracks share a long question', () => {
  const call = 'ちょっとここ飛んできてゴールはokかい'
  const mixed = call + 'はーい行きます'
  expect(additionalSpeech(call, mixed, call, '')).toBe(mixed)
  expect(confirmedReply(mixed, 'はい、いきます。')).toBe('はーい行きます')
  expect(confirmedReply(mixed, call + 'はい行きます')).toBe('はーい行きます')
  for (const check of [call + 'はい行けます', 'はい行きません', 'はい行きます？', call, '「はい行きます」']) {
    expect(confirmedReply(mixed, check)).toBeUndefined()
  }
  expect(additionalSpeech(call, mixed, call, 'はい行きます')).toBeUndefined()
})

it('keeps stride and ownership across late bursts, overlapping previews and a padded gap', () => {
  const windows = new OverlapWindows()
  const burst = Float32Array.from({length: 191999}, (_, i) => i + 1)
  const first = windows.push(burst, 191999)!
  burst.fill(-1)
  expect(windows.lastWindowEnd).toBe(160000)
  expect(first.length).toBe(64000)
  expect(first.every((v, i) => v === 96001 + i)).toBe(true)
  const second = windows.push(Float32Array.of(-1, -1, 192000), 192000)!
  expect(second.every((v, i) => v === 128001 + i)).toBe(true)
  second.fill(-2)
  const last = windows.push(new Float32Array(24999).fill(3), 217000, true)!
  expect(windows.lastWindowEnd).toBe(217000)
  // The previous stride retired through 160000. Only its last 32000 samples
  // may be reused. A short flush left-pads 7000 and preserves the one-sample gap.
  expect(last.length).toBe(64000)
  expect(last.subarray(0, 7000).every(v => v === 0)).toBe(true)
  expect(last.subarray(7000, 39000).every((v, i) => v === 160001 + i)).toBe(true)
  expect(last[39000]).toBe(0)
  expect(last.subarray(39001).every(v => v === 3)).toBe(true)
  expect(first[63999]).toBe(160000)
})
