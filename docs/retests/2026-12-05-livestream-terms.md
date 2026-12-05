# Livestream slang and spoken game titles — measured before/after

2026-12-05. Branch `livestream-terms` from `main` at `7610b17`. Apple M5, 16 GiB, macOS 26.7.3, on battery. PLaMo 3 Translate 0.8B Q4_K_M, Japanese → Traditional Chinese.

## What changed

- Spoken title abbreviations translate to the canonical Taiwan names: マイクラ → Minecraft, モンハン → 魔物獵人, エペ → Apex 英雄, スプラ / スプラトゥーン → 斯普拉遁, plus エンドラ → 終界龍 and 音ゲー → 音樂遊戲. Katakana boundaries keep スプラ out of スプラッシュ and 音ゲー out of 音ゲーマー.
- 歌枠, スーパーチャット, メンバー限定 and ROM専 no longer need a stream word in the same caption. Short captions such as 明日の夜は歌枠をやります name neither 配信 nor a channel, so the existing term was never offered. 高評価, 同時視聴, 初見です and 待機所 keep the requirement because they have everyday senses.
- PLaMo 3 Traditional Chinese captions get five more viewer terms: メン限 → 會員限定, 赤スパ → 紅色超級留言, 同接 → 同時線上人數, 凸待ち → 凸待, てぇてぇ → 好尊.

These are glossary hints in the model's prompt. They reach the desktop app's captions and the extension in desktop mode. The extension's browser mode (Google) is unchanged: it does not accept hints and keeps plain names for spoken captions.

## Method

One process runs the production translation path: `LlamaWorkerTranslator.translate` without a personal glossary or caption history, then the worker's prompt, greedy decoding and Taiwan normalization, then `validateTranslation`. The old and new vocabulary files were bundled into two separate runners.

- 60 livestream sentences, one per term, written for this test. They are not transcripts of anyone's speech.
- 20 further sentences written after the change, to check terms in other wording and words that must not match.

## Results

| | Before | After |
| --- | --- | --- |
| 60 sentences: translations changed | — | 12, all better |
| 60 sentences: validation failures | 1 (赤スパ left in kana) | 0 |
| 20 later sentences: translations changed | — | 16, all better |
| Median time per caption, three alternating rounds | 75 / 90 / 84 ms | 75 / 92 / 81 ms |

Outputs were identical across the three rounds of each version. The time difference is within run-to-run noise.

| Term | Before | After |
| --- | --- | --- |
| 同接 | 同接已突破 1 萬人，謝謝。 | 同時線上人數已超過 1 萬人，謝謝。 |
| 歌枠 | 明天晚上會有唱歌環節 | 明天晚上會進行歌回 |
| メン限 | 接下來將以「面限定」形式繼續說明。 | 接下來我會以會員限定形式繼續說明。 |
| 凸待ち | 我打算在生日那天排隊等待凸 | 我打算在生日那天做凸待。 |
| てぇてぇ | 這兩個人真是太嘟囔了 | 這兩個人真是好尊啊 |
| マイクラ | 今天大家一起玩《我的世界》 | 今天大家一起玩 Minecraft 吧 |
| スプラ | 在《Spla》中輸得太多，好不甘心 | 在斯普拉遁中輸得太多，好不甘心 |
| エペ | 想提升佩劍等級 | 想提升 Apex 英雄的等級 |
| モンハン | 很期待《怪物獵人》的新作 | 很期待《魔物獵人》的新作 |
| 音ゲー | 我不擅長玩音軌遊戲呢 | 我不太擅長玩音樂遊戲呢 |
| エンドラ | 今天我要去打倒恩德拉 | 今天要去打倒終界龍 |
| 赤スパ | 感謝赤スパ (rejected) | 感謝紅色超級留言 |

In the later sentences, Steam の同接が10万人 became Steam 的同時線上人數, which is why 同接 names people online rather than viewers. スプラッシュマウンテン and 音ゲーマー were unchanged.

A first version also let 同時視聴 apply without context. It turned このプランは同時視聴できる台数 (devices that can play at once) into 同步觀看機數, so that change was dropped; both sentences now translate as before.

## Limits

- Text only. Speech recognition still has to hear the slang: in an earlier synthetic-voice test Haas-ja wrote メン限 as 面言 and 赤スパ as アカスパ, which no glossary can match.
- Remaining errors that a term would not fix safely: 天井 and すり抜け in gacha talk, 野良, 身内 and 落ちた in game talk, 中の人 and スタンプ. Each also has a common everyday sense.
- One machine, one model, written sentences; no live stream was captioned for this report.
