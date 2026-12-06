# こん + name greetings, proper nouns and Cantonese chat (2026-12-06)

Model: PLaMo 3 Translate 0.8B (Q4_K_M, temperature 0), production prompt builder.
Same method as `2026-12-06-multilingual-live-terms.md`: a term is kept only if the
model got it wrong without it and right with it.

## こん + name

Japanese streams and chat greet with こん + the creator's name (こんマリ, こんすい).
It comes from こんにちは and こんばんは, so it is not tied to a time of day, and a
general translator gets it wrong. Without help PLaMo 3 left こんマリ～ in kana,
read こんあくあ！ as a person named 孔阿庫亞, and gave こんすい～ back untranslated.
The same letters are not always a greeting: こんど (next time), こんすい (昏睡, a coma),
コンビニ, こんまほ学園 (a school), こんまほ？ (asking about the word).

A こん + name opening is now a greeting only when the name is real:

- a catalogue alias (こんまほ, こんぺこ, こんこよ, as before);
- a katakana name written straight after hiragana こん (こんマリ);
- otherwise, part of a name in the viewer's glossary or the channel's YouTube glossary
  (こんすい with 星街すいせい, konmarine with Marine).

The name must end at punctuation, a space or the end of the line. A whole message
becomes 你好 (Japanese → Chinese), never 晚上好. A longer line starts with こんにちは before
translation, which PLaMo 3 gives as 你好 / Hi / 안녕하세요. A personal glossary entry for
the greeting itself still wins.

| Input | Names known | Result |
|---|---|---|
| こんマリ～ | none | 你好～ |
| こんすい～ | 星街すいせい | 你好～ |
| こんすい～ | none | unchanged (may be 昏睡) |
| こんすい～今日も来たよ (→ en) | 星街すいせい | sent as こんにちは～今日も来たよ → "Hi~ I'm here again today!" |
| こんど / コンビニ / こんばんは / こんマリ？ / こんまほ学園 | any | unchanged |

Missed on purpose: こんすいせいです (the name runs into です) stays as written.

## Proper nouns and stream words kept

| Pair | Source | Without | With |
|---|---|---|---|
| ja→zh | にじさんじ / ぶいすぽっ！ | Nijisanji / Buispot! | 彩虹社 / VSPO! |
| ja→zh | ママ (with 描/衣装/モデル) | 媽媽 | 繪師媽媽 |
| ja→zh | 3Dお披露目 / 箱推し / オフコラボ | 3D發表會 / 箱推し / 休假合作 | 3D披露直播 / 箱推 / 線下聯動 |
| ja→zh | マシュマロ (read/sent) / モデレーター / 待機所 | 棉花糖 / 版主 / 候機區 | 棉花糖提問箱 / 管理員 / 待機室 |
| ko→zh/ja/en | 치지직 / 숲 (near 방송) / 버튜버 | Chijiji / 森林 / Butuber | CHZZK / SOOP / VTuber |
| ko→zh/ja | 도네 / 저챗 / 노래 방송 | 多內, ドネ / 發微信, シャットアウト / 直播歌 | 斗內, 投げ銭 / 雜談直播, 雑談配信 / 歌回, 歌枠 |
| ko→zh | 킹받 / 치즈 후원 | Kingbanne / 贊助起司 | 超火大 / 起司贊助 |
| zh(粵)→ja | 唔該晒 / 聽日 / 開live / 打機 | 晒しちゃダメ / お日様が見た / ライブ / マシン | ありがとうございます / 明日 / 配信 / ゲーム |
| zh(粵)→en/ko | 聽日 / 開live | "Hearing is seeing" / 라이브 | tomorrow / 방송 |
| en→zh | raid / lurking / mods / bits / gifted subs / new members | 突擊 / 潛行 / 模組員 / 謝謝分享 / 贈送的字幕 / 成員 | 突襲 / 潛水 / 管理員 / 小奇點 / 贈送訂閱 / 會員 |

Cantonese has no language code of its own in the translator, so Cantonese chat arrives
as Chinese (zh) and the entries sit under the Chinese pairs.

Left out because PLaMo 3 already had them right or the term made it worse: ホロライブ,
ツイキャス, X/ポスト, 卒業, ASMR, 별풍선, 好正, 睇, 把聲, 唔識, 笑死, en→ja raid/mods;
ガチャ → 抽卡 turned the sentence into 發布抽卡; ニコ生 gave 在niconico直播上直播;
매니저 can be a real manager; 佢 would force a gender.

## Guards (shipped table)

| Input | Output |
|---|---|
| 숲에서 산책했어요 | 在森林裡散步了 (숲 is SOOP only near 방송/라이브/스트리밍/별풍선, or as 숲TV) |
| ママが晩ご飯を作ってくれた | 媽媽做了晚餐 |
| マシュマロを焼いて食べた | 烤了棉花糖吃了 |
| The team members met today. | 團隊成員今天見面了。 |
| The file is 64 bits. | 該檔案為 64 位元。 |

## Reach

- Greetings: desktop app and the extension in both modes (Japanese to any target).
- Terms: desktop mode only (PLaMo 3). Browser mode (Google) still locks terms for
  ja→zh only.
