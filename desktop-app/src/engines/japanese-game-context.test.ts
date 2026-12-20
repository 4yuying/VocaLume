import { expect, it } from 'vitest'
import { channelTerms, gameCaptionTerms, gameRecognitionHints, gameModelInput } from './japanese-game-context'

it('infers a sense only from recent source evidence', () => {
  const thermal = 'サーマルを使わない'
  const pursuit = [{source:'ヘリに乗って犯人を追っている'}]
  expect(gameCaptionTerms(thermal, [])).toEqual([])
  expect(gameCaptionTerms(thermal, pursuit)[0]?.target).toBe('熱顯像')
  expect(gameCaptionTerms('すぐ見失う', pursuit)[0]?.target).toBe('跟丟目標')
  expect(gameCaptionTerms('自信を見失う', pursuit)).toEqual([])
  expect(gameCaptionTerms(thermal, [...pursuit, {source:'今日は'}, {source:'外で'}])).toEqual([])
})
it.each(['サーマルシャツを買う','CPUのサーマルを確認','サーマルの下着','サーマルプリンタ'])('keeps unrelated senses out of %s', text => {
  expect(gameCaptionTerms(text, [{source:'敵の位置を確認'}])).toEqual([])
})
it('requires evidence for a homophone and excludes sports', () => {
  expect(gameRecognitionHints('オイルリーグへ行く','海で敵チームと撃ち合う')).toHaveLength(1)
  expect(gameRecognitionHints('オイルリーグへ行く','')).toEqual([])
  expect(gameRecognitionHints('オイルリーグの順位','敵チーム')).toEqual([])
  expect(gameRecognitionHints('オイルリーグの下見','野球')).toEqual([])
})

it.each([
  ['マイクラで遊ぶ','クリーパーが来た','苦力怕'],
  ['APEXで勝つ','シールドセルがない','小型護盾電池'],
  ['ポケモンを育てる','努力値を確認','努力值'],
  ['VALORANTだ','次はフルバイだ','全裝購買']
])('uses the recent title %s without injecting stale entities', (source, text, translated) => {
  const hints = gameCaptionTerms(text, [{ source }])
  expect(hints.some(term => term.target === translated)).toBe(true)
  expect(hints.every(term => text.includes(term.source))).toBe(true)
  expect(gameCaptionTerms(text, [{source: 'APEXとマイクラとポケモンとVALORANT'}])).toEqual([])
  expect(gameCaptionTerms(text, [{source}, {source: 'APEXとマイクラ'}])).toEqual([])
})

it('uses a keyboard cue, not a running pace or a substring', () => {
  expect(gameRecognitionHints('一回これペース押すのか', '')[0]?.source).toBe('スペース')
  expect(gameCaptionTerms('これフェース押せば', [])[0]?.target).toBe('空白鍵')
  expect(gameCaptionTerms('スペースを押して', [])[0]?.target).toBe('空白鍵')
  expect(gameCaptionTerms('自分のペースで走りたい', [{source:'ゲーム'}])).toEqual([])
  expect(gameRecognitionHints('これスペース押すのか', '')).toEqual([])
})
it('limits ambiguous terms to the current scene', () => {
  expect(gameCaptionTerms('オイルリーグの話', [{source:'爆破で扉を開ける'}])[0]?.target).toBe('海上鑽油平台')
  expect(gameCaptionTerms('野球のオイルリーグの話', [{source:'爆破で扉を開ける'}])).toEqual([])
  expect(gameCaptionTerms('インパウンドに行く', [{source:'車両を探す'}])[0]?.target).toBe('扣車場')
  expect(gameCaptionTerms('インパウンドに行く', [])).toEqual([])
})
it('never replaces a cleaning instruction without a second hearing', () => {
  expect(gameRecognitionHints('一回一回これ清掃すのか', '')[0].source).toBe('スペース押す')
  expect(gameRecognitionHints('これ清掃するのか', '')).toEqual([])
  expect(gameCaptionTerms('一回一回これ清掃すのか', [])).toEqual([])
})
it('requires both the keyboard action and an interface clue to interpret Alt', () => {
  expect(gameCaptionTerms('丸いマークをボルトで押して', [])[0]?.target).toBe('Alt 鍵')
  expect(gameCaptionTerms('ボルトで押して', [])).toEqual([])
  expect(gameCaptionTerms('マークをボルトで押してナットを締める', [])).toEqual([])
})

it('disambiguates C4 only with a prior explicit item and planting context', () => {
  const recent = [{ source: 'その先の扉もc4で手前に2個' }, { source: '質問いいですか' }]
  expect(gameCaptionTerms('そこのシーフをつけながら', recent)).toContainEqual({ source: 'シーフ', target: 'C4' })
  for (const text of ['シーフを仲間につけて','シーフを選択','シーフードをつける']) {
    expect(gameCaptionTerms(text, recent)).toEqual([])
  }
  expect(gameCaptionTerms('そこのシーフをつけながら', [])).toEqual([])
})

it('uses game mechanics to distinguish a parry and rune types from travel and other objects', () => {
  expect(gameCaptionTerms('パリィできない', [])).toContainEqual({ source: 'パリィ', target: '格擋' })
  expect(gameCaptionTerms('盾がないとパリできません', [])).toContainEqual({ source: 'パリ', target: '格擋' })
  expect(gameCaptionTerms('フランスのパリに旅行した', [{source:'盾'}])).toEqual([])
  expect(gameCaptionTerms('風ルーンと星ルーンを作る', []).map(t => t.target)).toEqual(['風符文','星符文'])
  expect(gameCaptionTerms('カゼルーンを作る', [])[0]?.target).toBe('風符文')
  expect(gameCaptionTerms('バルーンとルームを探す', [{source:'星ルーン'}])).toEqual([])
  expect(gameCaptionTerms('クラフトテーブルを修理する', [])[0]?.target).toBe('工作台')
})
it('scopes channel names to a matching public channel and keeps personal settings', () => {
  const url = 'https://www.twitch.tv/zerost_s'
  expect(channelTerms(url, [])).toEqual([{ source: 'ゼロスト', target: 'Zerost' }])
  expect(channelTerms(url, [{ source: 'ゼロストさん', target: '自訂' }])).toEqual([])
  expect(channelTerms(url + '/videos', [])).toEqual([])
  expect(channelTerms('https://twitch.tv.example.com/zerost_s', [])).toEqual([])
  expect(channelTerms('https://twitch.tv/channel', [])).toEqual([])
})

it('uses an earlier weapon mention for a kana crafting item, never an addressed person', () => {
  const context = [{ source:'弓を探そう' }]
  expect(gameCaptionTerms('ゆみはもう作れるから', context)).toContainEqual({source:'ゆみ',target:'弓'})
  expect(gameCaptionTerms('ゆみはもう作れるから', [])).toEqual([])
  expect(gameCaptionTerms('ゆみちゃんはもう作れるから', context)).toEqual([])
})

it('uses a water equipment choice to disambiguate a port and a tank', () => {
  expect(gameCaptionTerms('ポートもしくは泳ぎコンベを用意', []).map(t=>t.target)).toEqual(['潛水氣瓶','船'])
  expect(gameCaptionTerms('USBポートの番号', [])).toEqual([])
  expect(gameCaptionTerms('コンベンションに行く', [])).toEqual([])
})

it('requires a name boundary and a crafting context for ambiguous spellings', () => {
  expect(gameCaptionTerms('ゼロストやし',[])).toContainEqual({source:'ゼロスト',target:'Zerost'})
  expect(gameCaptionTerms('ゼロストレスがいい',[])).toEqual([])
  expect(gameCaptionTerms('先に探検を作りたい',[])).toContainEqual({source:'探検',target:'短劍'})
  expect(gameCaptionTerms('探検に行きたい',[])).toEqual([])
  expect(gameCaptionTerms('番組で探検を作りたい',[])).toEqual([])
  expect(gameCaptionTerms('ヘイトを取って',[])).toContainEqual({source:'ヘイト',target:'仇恨值'})
  expect(gameCaptionTerms('ヘイトスピーチ',[])).toEqual([])
})

it('uses current and recent game evidence without changing dog or software talk', () => {
  const terms = (text: string, source = '') => gameCaptionTerms(text, [{source}]).map(x => x.target)
  expect(terms('ネズミ2匹タコナグにされた')).toContain('圍毆')
  expect(terms('タコナグにされた')).toEqual([])
  expect(terms('スタックスしたスタミナが')).toEqual(['耐力', '卡住'])
  expect(terms('スタックしたスタミナが回復した', 'バフを重ねる')).toEqual(['耐力'])
  expect(terms('冒険者チュニッシュか')).toContain('束腰上衣')
  expect(terms('ワンちゃんいけんじゃね', 'トラップを置く')).toContain('說不定')
  expect(terms('ワンちゃんいけんじゃね', '犬の散歩とトラップ')).toEqual([])
  expect(terms('スタミナ丼が回復', 'ダンジョン')).toEqual([])
})

it('preserves counts, negatives and personal overrides when expanding ASR idioms', () => {
  const model = (t: string) => gameModelInput(t, gameCaptionTerms(t, []), [])
  const source = 'ネズミ3匹タコラグにされなかった'
  expect(model(source)).toBe('ネズミ3匹に袋叩きにされなかった')
  expect(model('敵にタコ殴りにされた')).toBe('敵に袋叩きにされた')
  expect(model('ヘイトを取ってください')).toBe('敵の注意を引いてください')
  expect(model('ヘイトを取らない')).toBe('ヘイトを取らない')
  expect(model('ゼロストやし')).toBe('ゼロストだから')
  expect(model('ゼロストレス')).toBe('ゼロストレス')
  expect(gameModelInput(source, gameCaptionTerms(source, []), [{source:'ネズミ',target:'鼠'}])).toBe(source)
})

it('requires battle royale context and rejects unrelated compounds', () => {
  const terms = (text: string, source = '') => gameCaptionTerms(text, [{source}])
  const ring = '30秒でリングが閉じる'
  expect(terms(ring)).toContainEqual({source:'リング',target:'安全區'})
  expect(gameModelInput(ring, terms(ring), [])).toBe('30秒でリングが縮小する')
  expect(terms('次のアンチに入ろう',ring)).toContainEqual({source:'アンチ',target:'安全區'})
  expect(terms('アンチは嫌がらせする', ring)).toEqual([])
  expect(terms('結婚指輪のリングが閉じる')).toEqual([])
  expect(terms('ケージでリンコン読んでる')).toContainEqual({source:'リンコン',target:'控制台'})
  expect(terms('ツーリングはどう',ring)).toEqual([])
  expect(terms('リコン読んでる')).toEqual([])
})

it('uses loadout and combat evidence for homophones without overriding ordinary traffic', () => {
  const terms = (text: string, source = '') => gameCaptionTerms(text, [{source}])
  expect(terms('自分今青のヘビカクつけてるんで')).toContainEqual({source:'ヘビカク',target:'重型擴充彈匣'})
  expect(terms('エネルギー格魔がもあるよ')).toContainEqual({source:'エネルギー格魔が',target:'能量擴充彈匣'})
  expect(terms('医療キッター余ってる')).toContainEqual({source:'医療キッター',target:'醫療箱'})
  expect(terms('その車線がワンチャンワンチャン')).toContainEqual({source:'車線',target:'槍線'})
  expect(terms('次のアンチに入ろう')).toContainEqual({source:'アンチ',target:'安全區'})
  expect(terms('2パいる', '敵チーム')).toContainEqual({source:'2パ',target:'兩隊'})
  for (const unrelated of ['高速で車線変更する','12パいる','2パーセント','アンチコメント','ワンチャンスだけ','ヘビカクを飼育']) {
    expect(terms(unrelated,'敵チーム')).toEqual([])
  }
})
