# PLaMo 3 caption history — measured before/after

2026-12-02. Working tree on `codex/caption-obs-optimization` at `abc4189`, including the uncommitted PLaMo 3 Translate switch. Apple M5, 16 GiB, macOS 26.7.3. PLaMo 3 Translate 0.8B Q4_K_M (pinned revision `7de4409f`), node-llama-cpp 3.22.3 on Metal, 2048-token context, production KV setting (flash attention, Q8_0). [Inputs, changed outputs and timings](2026-12-02-plamo3-caption-history.json). Reproduce with [`desktop-app/scripts/benchmark-plamo3-history.ts`](../../desktop-app/scripts/benchmark-plamo3-history.ts).

## What changed

PLaMo 3 Translate is trained for document translation with earlier source/translation pairs as history. Its model card recommends this for consecutive text, with the oldest pairs dropped first and the glossary immediately before the current input. The desktop pipeline already gave every final caption its last three caption pairs, but the PLaMo 3 prompt ignored them.

- Live captions now send up to the two newest caption pairs, 240 characters in total, in the model card's order: earlier `input`/`output` pairs, then the glossary, then the current input. Untranslated, passed-through and failed lines are left out. Written text (page, chat and reply drafts) still sends no history, and its prompt is byte-identical to before.
- A previous line worded almost like the current one is left out (bigram overlap ≥ 60% of the shorter line, at least 7 bigrams). Measured: without this guard, `魚が逃げてしまいます。` copied the previous line's past tense as `魚跑掉了。`, and `今日は最後まで見られません。` became `今天沒能看到最後` after `昨日は…見られませんでした。`. With the guard they give `魚會逃掉的。` and `今天看不到最後`. A short reply that echoes a question's verb (`準備はできましたか？` → `できました。`) keeps its question.
- The pause pre-translation sends the same caption pairs the final would send. It is reused only when the pairs still match, the same way a glossary change already invalidates it. No final is queued or running while one is prepared, so in practice they match.
- If a history-conditioned result fails validation (a name left in kana, a lost name marker), the request is retried once without history. Greedy decoding would otherwise return the same rejected text. Requests without history are not retried here.

- The pipeline's final-caption cache keys a PLaMo 3 result on the caption pairs it could have been translated with. A short reply such as `大丈夫です。` is no longer reused after a different question. Engines without history keep the text-only key.

No change to capture, VAD, recognition, scheduling, the model or the KV cache.

## Results

Every item runs both variants on the same model and context, alternating which runs first. "Checks" are the authored necessary conditions of each set (required/forbidden words), not a quality score.

| Test | Without history | With history |
| --- | --- | --- |
| Context set: 45 items, 23 with an authored previous line | checks 4/8 | checks 5/8; 13 outputs changed |
| Stream set: 138 items, each given the unrelated preceding corpus lines as history | checks 81/101; 2 validation errors | checks 90/101; 2 validation errors; 91 outputs changed |
| Stream set latency per caption (model only) | mean 153 ms, p50 142, p95 271 | mean 164 ms, p50 155, p95 269 |

The stream set is a worst case for leakage: the history is unrelated to the current line. It checks whether history leaks into the output. It is not a sample of real conversation, where history is usually related.

Reviewed every changed output by hand (developer review, not an independent native-speaker review):

- Fixed: `我明天才會完成` had been translated as `今日中に終わるよ` (today); it is now `明日終わらせるよ`. `今行くってば` had been `我馬上就走` (leaving); it is now `我現在就去`. Also fixed: `クールタイム` → `冷卻時間` instead of the invented `冷效期`, `先恢復再換人` → `回復してから` instead of `戻して`, `先不要開槍` → `撃たないで`, and a game line that had failed validation without history. Several outputs became more natural (`網路` instead of `線路`, `課金`, no duplicated `剛剛才剛剛`), and an unfinished line was no longer completed (`差不多該……`).
- Short replies: after `怪我はありませんか？`, `大丈夫です。` is `沒事的。` instead of `沒關係。`. After `準備はできましたか？`, `できました。` is `準備好了。`.
- Still worse with history: `えっと、その、さっきのやつって` gains `是什麼？`, completing an unfinished line. `さっきのコメント、たぶん冗談で言ってると思う。` gains a wrong `你`. `マホロアはゲームのキャラクターです。` keeps the katakana and fails validation; in the app the no-history retry then returns `馬霍羅亞是遊戲中的角色。`.
- Chinese → Japanese captions with history drift toward casual endings (`ね`, `よ`). Reply drafts are unaffected because they send no history.

History adds about 70 prompt tokens. Only the shared prompt header is reused from the KV cache, so each caption evaluates about 86 instead of 16 input tokens. That costs about 11 ms per caption on average; p95 is unchanged. For Japanese → Chinese desktop captions, this runs inside the pause pre-translation.

## Measured and not adopted

- **`form=polite` for viewer reply drafts.** PFML3 accepts a Japanese register setting. On the 32-line Chinese → Japanese tense set, it changed 13 drafts. Register improved (`遊びましょう`, `上手ですね`), but two drafts lost their meaning: `我不是沒看完` became `最後まで見たわけではなく` (reversed), and `今天沒辦法待到最後` became the past `居られませんでした`. Not adopted.
- **F16 KV cache.** 86 captions, 2 rounds: Q8_0 with flash attention averages 154.2 ms (current), F16 with flash attention 149.9 ms, and F16 without it 155.0 ms. F16 is 2.8% faster, about 4 ms, and changed 4/86 outputs to synonyms. Kept the current setting.
- Confirmed, no change needed: the single-sentence prompt matches the official template embedded in the GGUF, and the beginning-of-sequence token is added. node-llama-cpp 3.22.3 logs `Unknown vocabulary type: 8` for this tokenizer, but still prepends `<|plamo:bos|>` because the model requests it.

## Verification

- Desktop: 1004 tests across 115 files pass, including new tests for prompt order, history selection and its budget, the near-duplicate guard, the no-history retry and pre-translation reuse. Node and web TypeScript checks pass. Lint shows 0 errors; its 2 warnings are in unchanged tests. The production build passes, and its worker bundle contains the history path.
- Three suites (`caption-dedupe`, `companion-reconnect`, `extension-companion`) load the real Electron binary. It was missing from `node_modules/electron/dist`, and the package restored it from the local Electron download cache during the first run. `Electron --version` reports 44.9.3.

## Installed app

Packaged as an ad-hoc signed arm64 `dir` build, using the beta CI's `--config.mac.identity=-` flag. `scripts/verify-mac-package.cjs` passes on both the package and the installed `/Applications/VocaLume.app` 4.6.7: runtime and source match, renderer assets present, valid signature, native load works. The previous 4.6.6 app was moved to the Trash. `node_modules/ffmpeg-static` had no `ffmpeg` binary, so packaging initially failed that verifier; the binary was restored from the local ffmpeg-static download cache (`ffmpeg 6.0` arm64, the same release that 4.6.6 bundles).

Starting the app with `--jtl-companion` (as the native relay does) rewrote `JapaneseLiveCaption/app.json`. It had pointed at the repository's development Electron; it now points at the installed app.

Eight synthesized Japanese clips from `product-quality-v1` were sent as consecutive final cues over the companion socket with the production `init`/`decode`/`stop` protocol. `init` carried no languages, so no saved setting was changed. The app ran `haas-ja-fast + plamo-3`, Japanese → Chinese. All eight cues returned a translated caption 99–478 ms after each clip was sent; there were no errors, and stop succeeded.

The captions match the with-history outputs word for word, not the no-history ones, so the installed app is using caption history. Re-running the eight recognized texts without history scores the same: 6/8 checks either way. One caption is worse with history: the unpunctuated `それとっといてまだ使わないから` is `先放著，還沒用到` without history and `快點，我還沒用到。` with it. Punctuated, both give `收起來`. The other failure is recognition (`ピカチュウ` → `以下中`).

## Limits

Text and synthesized-speech checks only: no browser capture, caption UI or live stream. The sets were authored for earlier releases and include cases written to catch tense errors; the guard threshold was chosen after seeing two of them. Latency excludes recognition and queueing, and was measured while other heavy processes were running on the machine. The browser PWA and iPhone PLaMo integrations are unchanged.
