# Browser-mode captions: livestream terms through Google — measured before/after

2026-12-05. Branch `caption-accuracy-2` from `main` at `30cf54c`. Extension browser mode: Whisper small speech recognition and Google's public translation endpoint, Japanese → Traditional Chinese (zh-TW).

## What changed

- Spoken captions sent to Google now lock the same livestream terms and spoken game titles as chat: 赤スパ, スパチャ, メン限, 歌枠, 同接, 推し, ROM専, アーカイブ, 切り抜き, マイクラ, エペ, スプラ, エンドラ and the rest of the curated lists. Before, only personal glossary names were locked, so Google read 赤スパ as 紅溫泉 (red hot spring), 推し as 猜測 (guess) and エペ as 重劍 (épée).
- A bare 配信 stays unlocked in captions. The existing livestream wording decides from the sentence whether it is 直播 or a release (新曲を配信します).
- When two terms overlap, the longer one wins: 配信アーカイブ is 直播存檔, not 直播直播存檔, and 切り抜き動画 keeps its noun. 私の推し is one term (我推, not 我的我推).
- The Chinese is tidied after a locked term comes back: stray spaces go, 謝謝 moves in front of a thanked term (紅色SC謝謝 → 謝謝紅色SC), and a word Google repeats after a term is dropped (同時觀看人數人數 → 同時觀看人數).
- Fixed while measuring: the chat tidy step moved 謝謝 in front of whole clauses (同一意見已超過一萬人。謝謝。 → 謝謝同一意見已超過一萬人。。). Now only a locked term moves, and a clause or an adverb (真的很感謝) stays put.

Speed is unchanged: each caption is still one Google request. Locking and tidying are local string steps.

## Method

A script runs the extension's own steps on each sentence: term locking (`protectNames`), the Google request, Taiwan wording (`normalizeTaiwanChinese`, `polishChinese`, `applyTaiwanLivestreamTerminology`), restoring the terms, `validateTranslation`, and for the new version `tidyChinese`. "Before" locks no terms; "after" locks `captionTerminology`.

- The 60 livestream sentences of the 2026-12-05 livestream-terms retest, each as written and as Whisper small heard a synthetic voice reading it (120 inputs).
- The 20 further sentences from the same retest, written to check other wording.
- 15 ordinary sentences, written for this test: thanks, a release (新曲を配信します), a film archive, weather, a ceiling, a supermarket.

The sentences were written for these tests. They are not transcripts of anyone's speech.

## Results

| Set | Inputs | Changed | Better | Worse | Same or spacing only |
| --- | --- | --- | --- | --- | --- |
| Livestream sentences, script and Whisper | 120 | 32 | 26 | 3 | 3 |
| Further livestream sentences | 20 | 16 | 10 | 2 | 4 |
| Ordinary sentences | 15 | 4 | 1 | 2 | 1 |

Markers were never lost or garbled: 0 validation failures in all 155 inputs, before and after.

| Japanese | Before | After |
| --- | --- | --- |
| 赤スパありがとうございます | 謝謝紅溫泉 | 謝謝紅色SC |
| 推しが卒業しちゃってずっと泣いてた | 我的Oshi畢業後我哭了很久。 | 我推畢業了，我一直在哭。 |
| 同接が1万人を超えましたありがとう | 感謝您覆蓋超過 10,000 人。 | 同時觀看人數已超過10,000，謝謝 |
| メン限の配信は明日の夜です | 男性專用節目將於明晚播出 | 會員限定將於明晚播出 |
| 歌枠のセトリを考えてる | 我正在考慮歌曲框架的設定清單。 | 我正在考慮歌回的曲目列表。 |
| ROM専の人もありがとう | 也要感謝 ROM 專家。 | 也感謝潛水觀眾 |
| 高評価とチャンネル登録お願いします | 請高度評價並訂閱該頻道。 | 請按讚和訂閱頻道 |
| エペのランクを上げたい | 我想提高我的重劍等級。 | 我想提高Apex英雄的排名 |
| 今日はエンドラを倒しに行きます | 今天我要打敗恩多拉。 | 今天我要擊敗終界龍 |
| 見れなかった人はアーカイブで見てね | 如果您看不到它，請在檔案中檢視。 | 如果您看不到，請在直播存檔上觀看 |

Worse after the change. A locked term hides its meaning from Google, which can then lose the grammar or the context around it:

| Japanese | Before | After |
| --- | --- | --- |
| 音ゲーは苦手なんだよね | 我不擅長音樂遊戲。 | 音樂遊戲不擅長。 |
| 昨日の配信は神回だったよね | 昨天的直播太精彩了 | 昨天的直播是神回，對嗎？ |
| 今日は勝つまで終われない耐久配信です | 今天是一場持久的廣播，直到我們獲勝才結束。 | 在我們贏得耐久直播之前，今天不會結束 |
| この二人てぇてぇすぎる | 這兩個也太厲害了 | 這兩個好尊太多了 |
| マイクラでおうちを建てよう | 用 Minecraft 建造一座房子 | 與Minecraft一起建造一棟房子 |
| このゲームのラスボスは強い | 這遊戲的最終頭目很強 | 最終頭目在這場比賽中很強 |
| この映画のアーカイブは公式サイトにあります | 這部電影的檔案可在官方網站上找到 | 這部電影的直播存檔在官方網站上 |

Google already knew 音ゲー and ラスボス, so locking them gained nothing. A film archive is rare in a livestream, where アーカイブ is almost always the stream's archive.

## Limits

- One synthetic voice and written sentences, not live streams. Google's output can change without notice.
- The desktop mode (Haas-ja and PLaMo 3) does not use this path. It was measured separately and is faster and more accurate on the same sentences: recognition character error about 4–5 % against Whisper small's 10–11 %, translation about 55 ms. Google's median changed a lot between runs on the same day: 0.95 s in this test, 0.05 s on 168 caption requests in another run and 1.6 s on 50 text lines in a third.
