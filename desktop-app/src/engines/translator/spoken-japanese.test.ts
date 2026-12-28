import { expect, it } from 'vitest'
import { spokenModelInput, spokenSpacing, spokenSubject } from './spoken-japanese'

it('quotes an incoming message without guessing the sender or changing tense', () => {
  expect(spokenModelInput('駅に着いたよってメール来た')).toBe('「駅に着いたよ」というメールが来た。')
  expect(spokenModelInput('確認しましたってlineが届きます')).toBe('「確認しました」というLINEが届きます。')
  expect(spokenModelInput('明日は休みですって連絡きました！')).toBe('「明日は休みです」という連絡がきました！')
  expect(spokenModelInput('行かないってDM来た')).toBe('「行かない」というDMが来た。')
})

it('leaves titles, outgoing messages, quoted dialogue, questions and negatives alone', () => {
  for (const text of ['駅に着いたよってメール送った','確認したってLINEは来ない','遅れるって言ったよ','好きって曲','終わったって通知が来る？','明日ですってメールが来たから','「いいよ」ってLINE来た','来ましたって言ったってメール来た','わかったって連絡が来てない']) {
    expect(spokenModelInput(text)).toBe(text)
  }
})

it('retains an omitted subject only in a bounded negative description', () => {
  expect(spokenSubject('そんなこと言う人ではないから','因為我不是那種會說這種話的人')).toBe('因為不是那種會說這種話的人')
  for (const t of ['僕はそんな人じゃない','そういうことをする人じゃない私','そんな私は人じゃないから','そういう人じゃないかな']) {
    expect(spokenSubject(t,'我不是那種人')).toBe('我不是那種人')
  }
  expect(spokenSubject('そんなこと言う人ではない','他不是那種人')).toBe('他不是那種人')
})

it('respects spacing around names, numbers, Latin words and punctuation', () => {
  const terms = [{target:'寶箱'},{target:'A B'}]
  expect(spokenSpacing('打開 寶箱 裡的 A B', terms)).toBe('打開寶箱裡的 A B')
  expect(spokenSpacing('ABC 寶箱 123， 寶箱 ！', terms)).toBe('ABC 寶箱 123， 寶箱 ！')
})

it('keeps references to surrounding speech attached to the original voice',async()=>{
  const {independentMessage}=await import('./spoken-japanese')
  expect(independentMessage('到着しましたってLINEが来た')).toBe(true)
  for(const phrase of ['例の件が決まったってメール来た','それ借りたよって連絡きた','彼も来ますって通知が届く','山田さんですってLINEが来る','何も聞いていない','遅れますってメール送った']){
    expect(independentMessage(phrase)).toBe(false)
  }
})

it('anchors an immediate, temporary negative request in local speech input only', () => {
  for (const t of ['まだ降りないでください。','まだカメラを切らないで下さい！','まだ出発しないでください']) {
    expect(spokenModelInput(t)).toBe('今は'+t)
  }
  for (const t of ['降りないでください。','まだ降りないで。','まだ降りないでくださいって言われた',
    '「まだ降りないでください」','まだ決まっていない予定を消さないでください',
    'まだ小さい子を連れて来ないでください','まだまだ帰らないでください','まだ読んでいないなら答えないでください',
    'まだ見てもいないのに決めないでください','まだ休みなので呼ばないでください','まだ駅に着くまで立たないでください',
    'まだ行かないでくださいか','まだ二度と戻らないでください','まだ電話を切らないでください。連絡を待っています。']) {
    expect(spokenModelInput(t)).toBe(t)
  }
})

it('anchors the reason for a request only when the negative is non-past and unquoted', () => {
  for (const t of ['これ置いておいて、まだ発送しないので',
    'あれを選んでおいて、まだ印刷しないから']) {
    expect(spokenModelInput(t)).toBe(t.replace('、まだ','、今はまだ'))
  }
  for (const t of ['これ預けておいて、まだ呼べないから。','それを残しておいて、まだ運ばなかったから。','これ置いておいて、まだ開けないから。',
    'そのままにしておいて、まだ読まない。','これ残しておいて、まだ読んでいないから',
    'これ書いておいて、まだ足りないから','これ送っておいて、まだ届かないかもしれないから',
    'これ撮っておいて、もう行かないから','これ録っておいて、まだ使えないから',
    'これ取っておいて、まだ大きくならないから','「これ撮っておいて、まだ渡さないから」']) {
    expect(spokenModelInput(t)).toBe(t)
  }
})

it('also recognises an informal request without filling in a missing verb', () => {
  expect(spokenModelInput('そこ読んどいて、まだ紹介しないから')).toBe('そこ読んでおいて、今はまだ紹介しないから')
  expect(spokenModelInput('あれ買っといて、まだ渡さないから。')).toBe('先にあれ買っておいて。当面は渡さないから。')
  for (const text of ['これといて、まだ発送しないから','そこ読んどいて、まだ届いてないから。','あれ焼いといて、まだ運べないから。','それとっといて、まだ話さないから'])
    expect(spokenModelInput(text)).toEqual(text)
})

it('distinguishes a closed instruction from reported speech, unfinished turns and ambiguous stems', () => {
  expect(spokenModelInput('それを残しておいて、まだ運ばないから。')).toBe('先にそれを残しておいて。当面は運ばないから。')
  expect(spokenModelInput('これ書いといて、まだ公開しないから。')).toBe('先にこれ書いておいて。当面は公開しないから。')
  expect(spokenModelInput('これをたたんでおいて、まだ発送しないから。')).toBe('先にこれをたたんでおいて。当面は発送しないから。')
  for (const [cmd, prepared] of [
    ['あれを磨いといて', 'あれを磨いておいて'],
    ['そこ隠しておいて', 'そこ隠しておいて'],
    ['これ包んどいて', 'これ包んでおいて'],
    ['これ拭いといて', 'これ拭いておいて'],
    ['それ送っといて', 'それ送っておいて'],
    ['これ閉じておいて', 'これ閉じておいて'],
    ['あれを切っておいて', 'あれを切っておいて']
  ] as const) {
    for (const mark of ['、', ',']) {
      for (const reason of ['まだ運ばないから', 'まだ返さないので']) {
        for (const end of ['', '。', '！', '!']) {
          const raw = cmd + mark + reason + end
          const actual = spokenModelInput(raw)
          expect(actual).toBe(end ? '先に' + prepared + '。当面は' + reason.slice(2) + end : prepared + mark + '今は' + reason)
          expect(spokenModelInput(actual)).toBe(actual)
          expect(spokenModelInput('「' + raw + '」')).toBe('「' + raw + '」')
          expect(spokenModelInput('昨日、' + raw)).toBe('昨日、' + raw)
        }
      }
      for (const suffix of ['まだ呼べないから。', 'もう出したから。', 'まだ運んでいないから。', 'まだ並ばないからって言った。']) {
        const raw = cmd + mark + suffix
        expect(spokenModelInput(raw)).toBe(raw)
      }
    }
  }
})

it('keeps an expressed object, the original voice and the reasoning marker without adding a subject', () => {
  const examples = [
    ['それを記録しておいて、まだ結果を発表しないので。', '先にそれを記録しておいて。当面は結果を発表しないので。'],
    ['あそこを囲っといて、まだ人を通さないから！', '先にあそこを囲っておいて。当面は人を通さないから！'],
    ['ここに挟んどいて,まだ使わないので!', '先にここに挟んでおいて。当面は使わないので!']
  ]
  for (const [raw, transformed] of examples) {
    expect(spokenModelInput(raw)).toBe(transformed)
    expect(spokenModelInput(transformed)).toBe(transformed)
  }
  for (const raw of [
    'これ並べといて、まだ開けられないから。', 'それ干しといて、まだ乾いていないので。',
    'それ借りといて、まだ読めないから。', 'あれを送っておいて、まだ誰も読んでいないから。',
    'これを残しておいて、まだ走らなかったから。','それ注文しといて、まだ届かないから。',
    '「これを整えておいて、まだ紹介しないから。」', 'そこで止まっといて、まだ乗らないから？',
    'あれメモしといて、まだ売らないから。って言われた', 'あれを送っておいて、まだ届いていないので。',
    'あれを売っておいて、まだ使わないからって言うの？', 'これは覚えておいて、まだ発表されないので。',
    '昨日これを出しておいて、まだ払わないから。', 'これ取っておいて、まだ返さないから、次はどうする？'
  ]) expect(spokenModelInput(raw)).not.toContain('。当面は')
})

it('keeps the previous interpretation for unclear verb boundaries', () => {
  for (const raw of [
    'これを確かめておいて、まだ配布しないから。', 'あれを乾かしといて、まだ公開しないので。',
    'それをかっておいて、まだ発表しないから。', 'あれ押しといて、まだ発送しないから。'
  ]) expect(spokenModelInput(raw)).not.toContain('当面は')
  expect(spokenModelInput('これを緩めておいて、まだ配布しないから。')).toBe('先にこれを緩めておいて。当面は配布しないから。')
  expect(spokenModelInput('ここ押しといて、まだ手を抜かないから。')).toBe('先にここ押しておいて。当面は手を抜かないから。')
})
