# Changelog

This file records user-facing changes. Public previews use `beta-vX.Y.Z` tags. Stable releases use `X.Y.Z` or `vX.Y.Z` tags.

## 5.0.0 - 2027-01-02

- Choose a speech model for each of Mandarin, Cantonese, English, Japanese and Korean. Shared models only need one download.
- Download Qwen3-ASR and Japanese Haas-ja models separately on Apple Silicon and Windows x64. To reuse Haas-ja on Apple Silicon, keep a copy of the older app before upgrading.
- Improve the timing of Japanese caption previews and keep repeated speech across pauses with Haas-ja on Apple Silicon.
- Translate text in a selected screen area with a connected local desktop engine. Reuse finished page translations in the same browser session when settings still match.
- Stop registering the eight default desktop shortcuts automatically. Saved custom shortcuts still work.

## 4.9.1 - 2026-12-31

- Resume translation of repeated short paragraphs in bilingual view when scrolling back after the page removes the first queued copy. Share a single request across the remaining copies.
- Drop late audio packets when YouTube replaces the video element in Video sound only mode.
- Keep the last volume set in the player when capture stops, even after a quick drag back to the scaled level.
- Update the desktop WebSocket library to ws 8.23.4. Refresh tar, minimatch, glob and js-yaml in the dependency lockfile.

## 4.9.0 - 2026-12-28

- Keep short Japanese phrases on either side of a pause separate, including repeated words. Hide idle captions after the selected delay in both display modes.
- Choose different fonts for original and translated captions. Set the translation color for YouTube and Twitch live chat.
- Match translated text to the page font size as it changes. Keep translations with their original cards, links and paragraphs.
- Prioritize visible paragraphs and selected text during page translation. Eligible adjacent short blocks can share a local request. Retry them separately if the result does not line up.
- Keep bilingual labels compact, anchor the selection button to the selection and restore page content after translation stops.
- Process eligible Japanese and English pages in parallel with local PLaMo 3 on supported Apple Silicon Macs. Other systems keep the existing translation path.

## 4.8.0 - 2026-12-24

- Bring speech recognition and translation models together in one view. Update the desktop layout, caption preview and extension panel.
- Add independent desktop and browser translation switches. Keep transcripts and saved preferences, cancel pending translations and ignore late results.
- Register only explicitly configured desktop shortcuts. Use Voice reply from the app if no shortcut is assigned.
- Capture only the YouTube player's audio in supported Chromium browsers. Restore volume on stop and handle replay and video changes.
- Keep a single floating caption window on more sites and move it with the full-screen element.

## 4.7.2 - 2026-12-20

- Choose local Hy-MT3 1.8B for desktop captions, text translation and connected browser requests. It shares the existing spoken Cantonese download. PLaMo 3 stays the offline default.
- Give personal terms priority in Hy-MT3 prompts and filter repeated instructions from model output.
- Match YouTube glossary entries across Latin case, character widths and half-width katakana. Channel entries take priority over global entries. Skip protected text such as URLs.
- Show only the source in OBS or export a source SRT from a file transcript, including recognized lines that have no translation.
- Split file captions at sustained pauses between spoken passages, including in the final recognition chunk. Preserve the original audio timeline across SRT exports.
- Optionally clear OBS captions 3, 5 or 10 seconds after the last completed cue. By default they stay until the next cue or session stop.
- Keep the first caption while the desktop overlay reopens after OBS-only mode.
- Preserve the original on translation failure in the realtime overlay and in OBS original-only mode.
- Normalize kana spellings of Japanese volume checks for PLaMo 3 and Hy-MT3 without editing the displayed source. Clarify microphone and background music terms.
- Wait for all subtitle revisions before marking a file complete so the final line reaches the editor and SRT exports.
- Filter unprompted phrase loops in Japanese-to-Chinese PLaMo 3 captions. Retry once without prior examples when time and worker availability allow.
- Clear cached browser translations when the desktop engine changes.

## 4.7.1 - 2026-12-20

- Point update checks and support links to 4yuying/VocaLume. Update Vite and semver and check Firefox and OBS files in the unsigned release manifest.
- Recheck Japanese score calls on the original audio, retry rejected local PLaMo translations with a protected term, and limit repeated replies from caption history.
- Keep player speech beside ring notices and prevent ambiguous game calls from training the speaker profiles. Compare two separate voice samples before introducing a new speaker.
- Recheck short overlapping responses, suppress unsupported terms from isolated cuts, and use measured pauses at the end of live packets. Keep parallel Japanese clauses with their shared predicate.
- Reconcile a delayed main caption with a visible secondary reply. Keep ordinary Japanese adverbs translatable and distinguish squad counts from ranks.
- Check quieter replies that only partly overlap. Filter standalone ammo announcements and disambiguate peeking in combat.
- Keep player speech around specific in-game cues. Exclude those clips from speaker matching and check short replies after overlapping questions twice.
- Split a live instruction from a separately timed response. Start cancellable translation for long Japanese turns during short measured pauses.
- Check brief, quiet overlaps locally. Recheck separate speech intervals when a full-window read fails and reject repeated acknowledgements.
- Compare the ends of a short radio turn against known voices before assigning a speaker. Filter additional game equipment announcements.
- Clear speech detector history at the silent break after a loud intro. Leave the audio and session clock untouched.
- Check short tactical commands on both passes and match brief remote replies across separate cues. Release the separation model’s scratch space between calls.
- Interpret weapon attachments, lines of fire and zone calls using nearby Japanese game context.
- Catch sustained low-volume openings when both speech detectors agree with a short offset. Preserve the pause before a new exclamation.
- Recheck short Japanese verbs in overlap and require separate acoustic evidence for ambiguous courtesy phrases.
- Use battle royale terminology for closing rings, rotations and observer views.
- Process decoded live audio batches directly on supported Macs. Keep a bounded queue and release detection on stop.
- Inspect the last part of each exchange and recheck quiet replies after a pause. Show confirmed second lines even after the first caption fades.
- Keep a previous translation briefly when two finished live cues arrive together. Use shorter clean voice regions to match remote players.
- Disambiguate Japanese combat, movement and crafting terms with recent source evidence and respect personal vocabulary.

- Start local guided Japanese captions and separate overlapping voices on YouTube live pages as well as Twitch channels. Close the first caption at a clear pause.
- Check sustained speech before an isolated game sound can start a caption. Preserve short turns in an active conversation.
- Analyze the end of short exchanges. Recover independently confirmed replies and reject conflicting names, numbers and negatives.
- Keep a stable reference for returning speakers and match quiet replies without updating their voice profiles.

- Prepare a new local Haas-ja Fast recognizer for a selected Twitch session. Use temporary CPU recognition when Metal startup stalls on supported Macs.
- Keep short radio replies near recently confirmed speech. Compare overlapping speakers with independent speech detection and a second recognition pass before translating.
- Use a dominant speech interval for speaker matching. A short, strong match may reuse an existing speaker number without changing its voice profile.
- Recognize rune crafting and parrying in Japanese captions. Respect custom vocabulary and scope a channel pronunciation to its live session.

- On supported Macs, capture Twitch audio while Haas-ja Fast loads for local PLaMo 3. Retry an empty fast playlist probe with the normal decoder settings.
- Use Silero v5 on guided Twitch streams. Reject isolated short effects and keep a lower speech threshold during conversation.
- Trim background tails before speaker matching. Confirm a new speaker after the first one with a second matching cue. Keep uncertain matches out of the voice profiles.
- Check overlapping Twitch speech every two seconds when resources permit. Recover short, complete Japanese replies beside a strong foreground match. Limit repeat suppression to overlapping audio windows.

- Use a native greedy Metal decoder for the bundled Apple Silicon PLaMo 3 Q4_K_M configuration. Keep the local fallback for large requests and unsupported systems.
- With speaker identification enabled, check overlapping Japanese speech in the background on supported Twitch streams. Show a distinct second translation on its own line. Stop extra processing under memory or thermal pressure.
- Keep kana names in short greetings and questions. Isolate new place names in split Japanese lists. Check recent game terms before interpreting ambiguous item names. Distinguish key presses, voice chat, vehicle impound and thermal clothing or paste from similar game terms.

- Start the local livestream recognizer while an installed PLaMo 3 model loads. Separate short Japanese replies after a pause. Keep PLaMo 3 failures local.
- Limit CPU work when Metal handles the entire PLaMo 3 0.8B model and reuse model-specific stop tokens. Preserve the context length and cancellation checks.
- On supported Macs, the optional speaker setting uses the installed FluidAudio feature and embedding models for live cues. A late label can update only its own caption. Skip ambiguous voices and throttle under thermal load.
- Stop the optional speaker helper cleanly under memory pressure. A cancelled startup no longer launches the fallback helper.
- Overlap local PLaMo 3 startup with livestream link checks on eligible devices. Use a checked Metal load for the 0.8B Q4_K_M model on Apple Silicon.
- Preserve replies after pauses, isolate identified speaker changes and match Japanese game terms from nearby speech. Keep personal terms first and reject unrelated changes in an optional Haas keyword pass.
- Warm an installed PLaMo 3 model on demand, keep one shared worker and show provisional text in eligible caption, reader and desktop translation views.
- Give live audio and interactive translations priority over queued page work. Keep visible paragraphs ahead of off-screen ones and preserve blank lines in pasted text.
- Respect personal glossary entries and language changes. Refine Japanese livestream terminology and distinguish regional Chinese tags in PFML3 prompts.
- Keep automatic desktop page and draft requests local on failure. A manually selected provider or browser mode can still use the network.
- Restore captions after YouTube seeks, track changing caption windows and native video cues, and read multipart Twitch messages in order.

## 4.7.0 - 2026-12-07

- Add a master on/off switch to the extension popup header. Turning it off pauses page, chat and typing translation, captions, reader tools and shortcuts on every site, and the toolbar icon shows OFF.
- Widen the Opera extension popup and keep caption history scrollable instead of snapping back to the bottom.
- Use natural Japanese phrasing for 開台 and translate standalone elongated English praise such as “soooo good” without assuming it describes food.
- Remove the obsolete quality selector from the extension popup. Drafts use PLaMo 3 automatically.
- Keep the desktop subtitle window at its last dragged position when the pointer is released.
- Run the macOS Whisper fallback for voice replies in a separate process so a native recognition failure leaves the app open.
- Reconnect when a live audio decoder stops producing samples, and preserve the reason when a stream becomes sign-in only.
- Give waiting Twitch messages a turn even when newer messages continue to arrive.

- With SenseVoice and PLaMo 3, selecting Cantonese speech and Traditional Chinese output rewrites the final caption into written Traditional Chinese.
- OBS bilingual output displays identical source and translation text once. Browser Source can recover captions through regular requests if its event stream disconnects.

- Reading and reply text stays on PLaMo 3: the extension waits for a slow or busy model instead of switching to Google after a few seconds, and replies in every language pair ask it first, not only Chinese to Japanese. Google answers only while the desktop app cannot be reached or when the model's answer is unusable. Written drafts use PLaMo 3 instead of HY-MT2 7B.
- Chat words PLaMo 3 read literally now keep their livestream meaning: stream and 방송 as 直播, 開台 as go live, and a leading 初見です as 第一次來看.
- The text tab and the phone page keep PLaMo 3 loaded for three minutes between messages.
- **Livestream links.** Choose 直播網址 as the desktop app's sound source, paste a YouTube, Twitch, Kick or TwitCasting livestream link and press Start; captions come straight from the stream, so the page does not need to play. The first use asks you to download yt-dlp (about 54 MB on macOS, 24 MB on Windows) from its official GitHub release, checked against the published SHA-256, and the same button updates it later. A short disconnection rejoins at the live position, and speech during the gap is not captioned. Streams that need a sign-in are not supported, and captions are not synchronized with a player you watch separately. Linux downloads the Linux build of yt-dlp.
- **Faster, more accurate live Japanese captions (macOS).** With Haas-ja speech recognition and on-device translation, the recognizer hears the end of the previous caption again and uses its word times to decide where each caption ends: at a sentence, topic or clause break instead of after a fixed silence or length. Translation starts as soon as the end is decided. Captions are shorter and appear more often. This covers the desktop app and the browser extension in desktop mode; Windows, cloud translators and the extension's browser mode behave as before. [Measurements and limits](docs/retests/2026-12-04-guided-captions.md). Drawn-out fillers such as 「嗯ー」 no longer get a Chinese translation rejected.
- Translate more livestream slang and spoken game titles in on-device captions, including the extension's desktop mode: メン限 (會員限定), 赤スパ (紅色超級留言), 同接, 凸待ち and てぇてぇ, and マイクラ, モンハン, エペ, スプラ, エンドラ and 音ゲー under their Taiwan names. 歌枠, スーパーチャット, メンバー限定 and ROM専 now apply in short captions that name no stream. On 60 test sentences 12 translations improved, none got worse, and speed is unchanged ([measurements](docs/retests/2026-12-05-livestream-terms.md)).
- Translate livestream words in other languages on the device too (desktop app and the extension's desktop mode). Korean captions now read 합방 as 聯動直播 / コラボ配信 instead of 合併, 방종 as 關台 instead of 放鬆, and 방송, 채팅, 슈퍼챗, 다시보기, 최애 and 덕질 as stream words. Japanese to Korean writes a live-chat コメント as 채팅 rather than 댓글, 推し as 최애 and 推し活 as 덕질; Japanese, Chinese and English to and from each other get メン限, 同接, 超級留言, 我推, VOD and collab right. 방송국, a video's コメント欄 and the verb 推して are left alone. Every term was kept only after it fixed a measured mistake; 88 sentences were re-checked with the final list ([measurements](docs/retests/2026-12-06-multilingual-live-terms.md)).
- Read こん + a name (こんマリ, こんすい) as a hello that suits any time of day (你好, never 晚上好), in the desktop app and in both extension modes. It counts only when the name is real: a katakana name right after こん, or part of a name in your glossary or the channel's glossary. こんど, こんすい with no such name (it can be 昏睡), コンビニ and こんまほ学園 stay as written. On the device, translation also gets more proper nouns and Cantonese chat right: にじさんじ (彩虹社), ぶいすぽっ！, 치지직 (CHZZK), 숲 (SOOP), 버튜버, 도네, 저챗, 唔該晒, 聽日, 開live, raid, mods, bits and gifted subs ([measurements](docs/retests/2026-12-06-kon-greetings-and-proper-nouns.md)).
- **Desktop caption appearance matches the extension.** The app's subtitle settings have the extension's controls: preview, text size 14–42 px, outline color and width, background color, background and overall opacity, and a reset to the extension's look. Drag the caption box anywhere on the screen and resize it from its edges and corners; the size and position are kept for each display. This also fixes an error dialog that could appear while dragging captions near the edge of the screen.
- Drop more invented Japanese video sign-offs and subtitle credits from Haas-ja and MLX Whisper captions when little speech was detected.
- Keep live caption previews for very quiet speakers: silence trimming now follows the loudness of the audio instead of a fixed level.
- Suggest wrong Japanese spellings of glossary terms from recent caption transcripts; nothing is added until confirmed.
- **Voice reply.** Press ⌘⇧Y (Ctrl+Shift+Y on Windows) anywhere, speak in your language and press again. VocaLume recognizes the speech, translates it on the device and says the translation through the speaker or a virtual microphone (BlackHole, VB-CABLE) chosen in the 文字翻譯 tab. On macOS 26 replies use Apple's on-device SpeechTranscriber in any supported language; elsewhere they use the caption recognizer. Japanese, Chinese and Korean are spoken with the system's own voices (macOS `say`, Windows System.Speech), since the bundled Kokoro voices are English-only. The translator stays loaded for three minutes between replies, so a follow-up sentence takes about 2.5 s on Apple Silicon. Chinese written with 臺, as speech recognition does, gets the same Japanese streaming terms as 台.
- **Phone companion.** Read live captions and translate text from a phone. The desktop app serves a page on 127.0.0.1 only; reach it from your own devices with Tailscale Serve and an eight-digit pairing code. Funnel and other public routes are rejected. An optional setting lets phones on the same Wi-Fi connect directly with the same pairing code; that connection is not encrypted. Captions scroll as a history that fills in after a dropped connection, with adjustable text size, translation-only and distraction-free views, and a dark theme. The screen stays on while the computer is listening, and reloading the page keeps the pairing.
- Add reading tools for foreign web pages, novels, anime subtitles, manga and PDFs, using the existing translation engine. Translate a whole page in bilingual or replace mode (viewport first, ruby skipped, `<br>`-separated novel lines kept apart) and optionally remember a site. Translate a selection from a floating button, the context menu or Alt+S; the translation replaces the selected text in place, with links and emphasis kept around the right words, and clicking it brings the original back. Selections use the on-device PLaMo 3 model first unless an API is selected or live captions are running. Japanese-to-Chinese messages and Chinese-to-Japanese drafts also use it first, and fall back to the previous services when the desktop app does not answer. Overlay translated streaming-site subtitles (Netflix, Disney+, Prime Video, Crunchyroll, Bilibili, ABEMA and common HTML5 players) above the originals; YouTube stays on VocaLume's own caption mode. Recognize manga speech bubbles on the device (PP-OCRv6 via onnxruntime-web; about 23 MB of models downloaded once and verified by SHA-256) and overlay vertical translations. Open PDFs in a reader that overlays or sets side by side the translated paragraphs, keeping two-column layouts, with OCR for scanned pages. Add per-site and global glossaries. Shortcuts: Alt+A page, Alt+S selection, Alt+M manga.
- Credit the bundled components in `extension/reader/vendor/NOTICE.md`: the OCR pipeline from Sakutto (MIT), PaddleOCR models and dictionary (Apache-2.0), onnxruntime-web (MIT) and pdf.js (Apache-2.0).
- Fit manga translations inside their speech bubbles: paint the bubble's own colour over the original lettering and set the translation in the largest area inside it. Bubbles on screentone or open backgrounds keep the box overlay.
- Translate Japanese chat slang and streaming terms reliably: ｗｗｗ, 草, 乙 and 赤スパ get fixed Chinese instead of literal readings, and streaming words such as 配信 keep their meaning inside ordinary sentences.
- Web pages, chat, video titles, X posts, subtitles and selected text are translated by PLaMo 3 on the device first, in both translation methods. Google answers only while VocaLume cannot, for example while the model first loads. The desktop app keeps PLaMo 3 loaded for 10 minutes after the last text, so a message after a pause no longer waits up to a minute for the model to reload, and desktop mode no longer fails page and chat text while it loads. PLaMo 3's 我的推, 剪報 and 神集數 now read 我推, 精華剪輯 and 神回.
- In testing, built from source: a native iPhone app (Haas-ja speech recognition and PLaMo 3 Translate on the phone, [`iphone-app/`](iphone-app/README.md)) and a YouTube captions web app ([`youtube-pwa/`](youtube-pwa/README.md)).
- The glossary now corrects Haas-ja speech recognition. Each term can list the wrong spellings seen in Japanese captions (常聽錯成), and they are replaced with the right name before translation.
- Fixes: voice replies in Russian, Dutch, Polish, Arabic, Thai, Vietnamese and Indonesian no longer reuse the previous reply's recognition language; Windows voice output no longer breaks on translations that contain double quotes.

## 4.6.9 - 2026-12-06

- Added dedicated Korean Zipformer recognition on Windows and Linux and fixed packaging PortAudio in the Linux AppImage.
- Added SenseVoice Cantonese mode and joined spoken English initials within Cantonese captions.
- Expanded livestream terms for Korean, English, Chinese and Japanese and fixed reply translation when Twitch redraws the chat input.
- Added a Firefox package for website, chat and selected-text translation. See the [Firefox installation guide](docs/firefox-extension-install.md).

## 4.6.8 - 2026-12-05

Live translation, plus bundled speech engine.

- The Windows x64 and Linux x64 installers now include Haas-ja, like the Apple Silicon one.
- Faster Japanese live captions with better breaks (macOS, Haas-ja and on-device translation): word times end each caption at a sentence, topic or clause break, each pass hears the end of the previous caption again, and translation starts once the break is decided. [Measurements and limits](docs/retests/2026-12-04-guided-captions.md).
- A drawn-out filler such as 「嗯ー」 no longer gets a Chinese translation rejected.
- More livestream slang and spoken game titles in on-device captions ([measurements](docs/retests/2026-12-05-livestream-terms.md)).
- Extension browser mode locks livestream terms and game titles before Google translation ([measurements](docs/retests/2026-12-05-browser-caption-terms.md)).

## 4.6.7 - 2026-11-08

- Combine the Windows local browser connection and OBS push support with Mac package and caption performance updates.
- Add Japanese and Korean interface languages, language synchronization, cursor-aware captions, and desktop text translation.
- Improve file translation and folder watching, YouTube caption handling, live chat and reply drafts, and release verification for each platform.

See the [4.6.7 release notes](docs/releases/4.6.7.md) for downloads, setup and the full list of changes.

## Unreleased - 2026-10-28

- Add a remembered English / Traditional Chinese interface selector to the desktop App and extension popup, independent of translation language pairs. Localize desktop settings, onboarding, accessible labels and common status messages; keep spoken captions, drafts, personal terms and API values unchanged. Add visible Chinese quick-start instructions to the English README and retain the full Chinese guide.
- Verify that packaged desktop code matches the current source and build outputs. Rebuild before packaging, reject missing/stale build records and development artifacts, and keep type checking from emitting files into the production App.
- Use editor input transactions for YouTube and X reply drafts. If a site rejects replacement, preserve a copyable translation instead of changing only the visible text. Add Tab translation to YouTube and the shared social adapter, with active-IME and modifier-key protection; never send automatically.
- Discard late optional recognition corrections after a session or configuration change, clear completed correction timers, and skip unnecessary same-language retranslation.
- Expand explicit written Japanese contractions before JA→ZH translation while respecting custom terminology. Allow bounded personal recognition hints for explicit Chinese input, and clear hints when changing source languages. These changes do not add capture waiting; ambiguous pronouns and unknown names still need review.
- Record the release-readiness checks, real-model limitations and Opera capture results separately from commercial qualification. See [the October 28 assessment](docs/quality/release-readiness-2026-10-28.md).
- Pass speech through unchanged when its detected language already matches the selected target, and discard interim work from a previous language direction. This avoids unnecessary model calls and prevents an older direction from replacing the current subtitle. Keep rolling-audio checkpoint comparison exact while removing per-sample callback overhead.
- Reduce idle social/general-page subtitle status requests to one per ten seconds and stop hidden-page polling/scanning. Returning to a tab refreshes immediately; capture pushes and active caption polling keep their existing response path. Ignore an older status response after a newer pushed caption.
- Bind social reading jobs to their language-setting revision, preserve shared work while any matching message still needs it, and keep late cleanup from deleting a newer job. Bound each page's translation cache to 500 recent entries.
- Suppress stale desktop recognition, translation and error results after a language/glossary change or stop. Clear speculative translations and old-language context without releasing a busy recognition lock. See [focused checks and limits](docs/retests/2026-10-28-idle-and-stale-results.md).
- Show unavailable latency measurements as unavailable instead of 0 ms, and label the audio-window-to-decode interval without implying it is only queue time.
- Preserve all recognized sentences in each rolling browser realtime hypothesis until the matching prefix has been displayed with a translation. Retain context for short continuations and Japanese endings that may reverse the preceding phrase. The current completed caption can remain visible while awaiting translation, and a result that takes longer than three seconds is not automatically thrown away; the existing bounded work queue and cancellation remain in effect.
- Record bounded, local-only distributions for desktop caption delivery from audio-window end to final source, source to translation (including queueing), and audio-window end to translation. Surface p50/p95/p99 and sample counts in extension diagnostics.
- Add narrowly scoped JA↔ZH contextual replies for unfinished preparation and completion; unrelated, ambiguous or custom-glossary cases retain the ordinary model route. No additional audio is collected or waited for.

## Unreleased - 2026-10-27

- Ignore late X subtitle responses after a Space closes or its panel is replaced; avoid redundant status writes and caption renders. Keep the start/stop label consistent.
- Reacquire pointer capture when dragging inline social reply controls into the floating layer so the pointer can leave the button without losing the drag.

- Keep X Spaces caption controls outside the native dialog layout. Preserve the dialog’s positioning and reuse the controls across scans, preventing repeated panel removal and vertical jumping.

- Remove the outer frame around social reply translation controls. Hold the language button for 350 ms to drag it; release without translating. Keep the chosen position for the current page and clamp it to the viewport.
- Detect invalidated extension connections, stop futile retries, and show instructions to preserve unsent text before refreshing the page.

- Insert translated Discord/Twitch reply drafts through the editor's input or plain-text paste transaction, keeping its submission state in sync. Preserve a selectable draft if the site rejects insertion instead of changing only the visible DOM. Keep line breaks and emoji, protect active IME composition, and never submit a message automatically.
- Place Discord/Twitch translation controls in a separate row before the native composer. Anchor other floating controls outside the composer and its Send area, including after scrolling or resizing.
- Style failed page/chat translation retry buttons consistently with a refresh icon, rounded mint treatment, hover feedback, accessible labels and keyboard focus. Keep the existing bounded automatic retry and manual recovery.

## 4.6.0 - 2026-10-26

- Simplify the extension to **文字翻譯 / 語音字幕 / 字幕與設定**. Reading and reply directions share one page; synchronized replies show their reverse direction without duplicate language selectors. Existing reading/writing tab preferences open the combined page.
- Keep speech Start/Stop and status outside the scrolling settings area. Active capture remains stoppable while changing subtitle appearance or text settings; navigation never starts capture or enables website translation.
- Put caption mode beside speech languages and make font size, colors and outline directly accessible. Keep optional engines, background details, keys and diagnostics grouped behind descriptive controls.
- Replace the desktop App's long Advanced Settings form with **Translate / Subtitles / Models / More** tabs. Put language and sound source first, add a language swap button, and keep Save/Start/Stop visible. Preserve unsaved choices when switching sections and support keyboard tab navigation.
- Add a provider selector for OpenAI, Gemini, Claude, NVIDIA, OpenRouter and custom OpenAI-compatible APIs. Keep separate masked credentials and models, request only the chosen host permission, and provide a fixed-sample connection test. Explicit selection routes text/drafts and browser captions to that provider; desktop speech retains its App engine. Reject redirects, unsafe URLs and silent cross-provider fallbacks.
- Verify existing translation behavior and settings preservation with 240 extension tests, 832 desktop tests and 16 desktop UI tests. See [scope and limits](docs/retests/4.6.0.md). This UI update adds no capture waiting or model changes.
- Add a frozen 28-clip JA↔ZH synthetic corpus, eight context cases, separately reported ASR/translation timings, tail-latency summaries and an unfilled bilingual review worksheet. Reject incomplete measurements rather than reporting missing data as a pass. See [quality evaluation](docs/quality/README.md).
- Publish the 4.6.0 preview with concise download instructions and a full user manual. Archive obsolete root-level progress documents while retaining their evidence. Include the Mac native-host installer in the extension download, check matching versions and required assets, and checksum the release provenance manifest.

## 4.5.9 - 2026-10-26

- Stop stale unfinished-sentence feedback from blocking a later breath in browser-to-desktop speech captions. Keep fresh negations/hanging clauses protected and ignore older out-of-order feedback.
- Use completed Japanese predicates at acoustic pauses even without ASR punctuation. Allow a substantial breath after 2.5 seconds to close a useful caption fragment; retain existing bounded long-speech handling without increasing capture waiting.
- Preserve adjacent audio samples, context recovery and final-caption ordering. A new sentence does not cancel the previous accepted translation. See [boundary tests, measured comparison and limits](docs/retests/4.5.9.md).
- App and extension source/local version is 4.5.9. Public preview downloads remain 4.4.5.

## 4.5.8 - 2026-10-26

- Validate local model output before its native cache accepts it, including candidates reused by speech captions. Quickly failed final translations can recover once from invalid output, lost name markers or a worker exit without recognizing the audio again. Slow, cancelled and overloaded requests are not retried; persistent failures remain visible.
- Apply nonempty/format/script validation to all 14 supported extension languages, including local, cloud, draft and caption results. Invalid results are not cached; a later retry can recover. Retained names and URLs cannot substitute for missing translated prose. Accept legitimate unchanged same-alphabet words and Han-only Japanese.
- Use Unicode script evidence for reading, including Vietnamese letters outside Latin-1. Keep literal-only rows quiet. Extend conservative already-target bypasses to Korean, Russian, Arabic and Thai without guessing between Latin-alphabet languages.
- Remove contradictory Traditional-Chinese style instructions from Chinese → other-language HY-MT1.5/2 requests. State the source language for other languages → Chinese; explicitly preserve actual name markers in Chinese → other-language requests. Keep the Japanese/Chinese-specific templates and other non-Chinese templates unchanged.
- Verify 182 language-pair validation contracts and 40 authored real-model cases. Script checks are not semantic language identification or a claim that all language pairs have equal accuracy. See [results and limits](docs/retests/4.5.8.md).
- Keep capture waiting, VAD thresholds, model selection, icon and saved preferences unchanged. Existing bounded retry/manual recovery is shared across languages. Public preview installers remain 4.4.5.

## 4.5.7 - 2026-10-26

- Keep literal-only chunks (emoji, dates, URLs, handles and punctuation) unchanged instead of rejecting an otherwise valid multi-line translation. Ordinary Japanese, Chinese and English still use the translation route; a model cannot replace real prose with an emoji and pass validation.
- Use the requested page-reading language pair independently of the active speech pair. Japanese → Chinese reading no longer accidentally follows Korean → English captions.
- Retry a temporarily full native text queue once within the existing deadline, without closing the shared port or replaying audio/control operations.
- Add a per-row **再試一次** button after bounded automatic retries on YouTube and social sites. Preserve stale-node, language-setting and opt-in guards; observers cannot resubmit a failed row forever.
- Verify both reproduced failures, bounded recovery, desktop behavior and nine selected real-model examples. See [results and limits](docs/retests/4.5.7.md).
- Keep capture waiting, silence thresholds, models, icon and saved preferences unchanged. Public preview installer assets remain 4.4.5; this is a source/local-app update.

## 4.5.6 - 2026-10-26

- Preserve known creator names, including standalone `まほろ`, full names and attached honorifics, instead of allowing a translation model to invent a Chinese spelling. Validate restored names before caching a local result; suppress incomplete internal markers in partial output.
- Skip reading translations for Chinese containing a recognized kana name and for name-only messages. Keep explicit Chinese → Japanese writing. Preserve the selected speech target when recognition already returns that language.
- Clear stale translations when a reused chat node changes to Chinese; prevent an older social request from removing a newer result.
- Verify 20 authored real-model examples, desktop/extension regression tests and Opera GX title/chat/draft behavior. These checks do not establish general translation accuracy or faster end-to-end speech. See [results and limits](docs/retests/4.5.6.md).
- Keep capture waiting, silence thresholds, models, icon and saved preferences unchanged. Public preview installer assets remain 4.4.5; this is a source/local-app update.

## 4.5.5 - 2026-10-26

- Establish reproducible Japanese/Chinese audio, text, context and forced-cut controls against 4.5.4. Separate ASR-only timing from paced caption latency and retain before/after outputs.
- Skip unused timestamps in short Japanese/Chinese MLX recognition. Reuse stable punctuation revisions only when the existing acoustic checks also pass.
- Restore short endings after proven adjacent audio cuts using already captured audio and literal source anchors, preserving negation and clause punctuation. Add no capture waiting or second recognition request.
- Use narrow source-question context for ambiguous short replies in both directions; keep glossary precedence and ordinary translation for unsupported senses.
- Reduce repeated optional preview work without dropping accepted final captions. See [measurements and limits](docs/retests/4.5.5.md); overall latency gains and broad live-speech accuracy are not established.
- Public preview installer assets remain 4.4.5; this is a source/local-app update.

## 4.5.4 - 2026-10-25

- Defer desktop windows and microphone access for browser-only companion launches. Open the UI on demand for settings and desktop capture; retain hidden playback windows when TTS or virtual-microphone routing is enabled. Stop the original microphone stream when audio setup fails.
- Update Electron from 33.4.11 to 44.9.3, refresh compatible native-build metadata/headers and declare the macOS system-audio permission description. Desktop development now requires Node 22.12+; CI covers Node 22 and 24.
- Correct a narrow Chinese → Japanese tense error for explicit current/future inability. Leave past events, quotes, conditions, questions, uncertain polarity and multiple inability clauses alone. No extra capture wait or correction inference is added.
- Verify 32 authored text pairs and six paced final captions. Measurements do not establish faster model inference; Opera GX tab-capture verification is postponed. See [checks and limits](docs/retests/4.5.4.md).
- Public preview installer assets remain 4.4.5; this is a source/local-app update.

## 4.5.3 - 2026-10-25

- Reuse identical recognized audio within a cue and conservatively reuse quiet tails, with context, PCM and speech-evidence guards. Preserve accepted final sentences when optional drafts are throttled.
- Add bounded Japanese recognition vocabulary for personal terms and relevant streamer/game names; keep auto-detection and other source languages unprompted.
- Send short MLX audio in memory with the same PCM16 samples as the previous temporary WAV transport; retain file transport for large inputs.
- Reduce optional draft work under measured memory pressure and expose memory status in extension diagnostics. Preserve existing thermal protection and gradual recovery.
- Keep capture waiting, silence thresholds, model choices and translation settings unchanged. See [measurements, tests and limits](docs/retests/4.5.3.md); reduced processing does not imply a guaranteed end-to-end latency gain.
- Public preview installer assets remain 4.4.5; 4.5.3 is the current source and local installation.

## 4.5.2 - 2026-10-25

- Answer a small allowlist of standalone Japanese replies without local model inference, while respecting cancellation and custom terminology. Ambiguous replies such as `大丈夫` and `やばい`, names, quotations and longer sentences remain on the model path.
- Preserve open meaning in `明日は？`, `それはちょっと…` and isolated `ません`; do not invent a weekday, adjective or missing verb.
- Recover more already-captured Japanese continuations, including colloquial contractions, negative adjective endings and quoted speech. The broader rules require a proven contiguous audio cut; existing bounded context and speaker/language guards remain.
- No additional audio wait, silence threshold, preview interval, second translation pass or model-size change. Longer recovered input still has a small inference cost; see [paired measurements and limits](docs/retests/4.5.2.md).
- Public preview installer assets remain 4.4.5; 4.5.2 is the current source and tested local installation.

## 4.5.1 - 2026-10-25

- Recover adjacent Japanese grammatical continuations from recognized source text before final translation. Examples include `逃げて / しまいました`, `配信する / つもりはありません`, and `勝てるかも / しれません`. Show the recovered clause in the new caption instead of hiding it in model instructions.
- Bound source context to the preceding clause (120 characters). Check capture adjacency and known speaker/language changes; clear it on restart, model/language or glossary changes. Expanded source text participates in translation cache keys.
- Join bare polite verb endings only at an explicitly measured contiguous capture cut. Validate capture positions against the received audio length.
- Allow a recent unfinished clause up to four additional seconds before the mandatory audio cut, with a 12-second maximum. Ordinary short replies keep the existing pause behavior.
- Preserve the open meaning of `それはちょっと…` instead of inventing an adjective such as “exaggerated”.
- Verification and limits: [4.5.1 checks](docs/retests/4.5.1.md). Public preview installer assets remain 4.4.5.

## 4.5.0 - 2026-10-25

- Reuse the final speech transcript only when the cue, PCM prefix and last detected speech position are unchanged and appended audio is quiet. Missing evidence or new speech causes normal recognition.
- Prepare complete HY-MT Japanese/Chinese sentences without displaying a provisional translation. Promote only exact source/language/engine/glossary matches, including the saved SimulMT path; cancel changed or stopped work.
- Require fresh recognition evidence for the shorter 480 ms complete-sentence pause; retain longer guards for hanging clauses. Reserve additional idle time when measured recognition becomes slow.
- Expand the bidirectional game/livestream vocabulary from 78 to 244 pairs. Retain context checks, personal glossary priority and bounded prompt hints. Avoid adding “helping” to thanks for coming.
- Recognize the spoken title ヴァロラント as 特戰英豪. Keep whole greetings out of longer-sentence terminology prompts: they could cause HY-MT 1.5 to translate only the greeting and drop an adjacent clause.
- Add optional speech punctuation/laughter styles to desktop settings and the extension: natural, ww, 笑 and 草. macOS includes a local sound classifier; uncertain, slow or thermally constrained analysis is skipped. Other desktop platforms use explicit transcript markers.
- Add a high-resolution wordmark and retain the original application icon; sharpen the extension header icon.
- Verification: 190 extension tests, 706 desktop tests, type checking, production build and local macOS signature checks. See [measured scope](docs/retests/4.5.0.md) and [tone guide](docs/speech-tone.md).
- Desktop and extension source/local installation are 4.5.0. Public preview installer assets remain 4.4.5; this is not a newly notarized public installer release.

## Extension 4.4.10 - 2026-10-25

- Send desktop speech for translation in shorter cues: seek a 160 ms voice-detection pause after four seconds, preserve early breaths and recognized unfinished clauses, and cap uninterrupted audio at eight seconds instead of twenty. Keep the complete audio in order and retain the desktop engine's preceding translation context.
- Stop merging queued final audio under the newest cue ID. Every source draft now retains its matching final, including after decoder recovery. Four-entry captions use separate cue rows instead of joining an entire uninterrupted monologue.
- Distinguish waiting from failed translations on the overlay. Failed recordings remain available under **Listen → Caption records → Retry failed translations**, and recovered final results can replace an earlier failure. Single-pair captions still wait for the current translation before advancing.
- Extension-only change; compatible with the installed desktop 4.4.8. Public preview installers remain 4.4.5. See [verification](docs/retests/4.4.10-extension.md).

## Extension 4.4.9 - 2026-10-25

- Replace the long popup with four task tabs: Read text, Write replies, Listen to audio and Settings. Keep navigation and save feedback visible while advanced controls scroll.
- Add guided reply steps, clear opt-in/site-access status, one-click language swaps, and an explanation of synchronized reading/writing directions. Preserve the existing 14 languages, preferences and manual text opt-in.
- Put speech start/stop controls above the fold, retain model-loading progress, and keep failed actions visible and retryable. Preserve complete-sentence captions and pending translations after stopping capture.
- Group caption appearance, optional cloud keys and diagnostics under Settings. Label original/translated text colors independently of the selected language; keep outline and background controls separate.
- Add keyboard tab navigation, labeled controls, persistent task selection, and empty transcript guidance. See the [quick guide](docs/extension-guide.md) and [verification](docs/retests/4.4.9-extension.md).
- This is an extension-only update. Desktop remains 4.4.8; public preview installers remain 4.4.5.

## 4.4.8 - 2026-10-25

- Coalesce identical local translation requests. Completed results are reused for five minutes in a bounded, memory-only desktop cache; language direction, model options, writing style, full text and terminology remain part of the key.
- Cancel each waiting caller independently. Shared inference is cancelled only when all callers stop waiting; failed, cancelled and empty results never become cached translations.
- Merge duplicate local requests from browser page text, captions and drafts before sending them to the native bridge.
- Retain existing prompts, models, complete-sentence handling and caption order. Keep website text translation opt-in from 4.4.7.
- See [verification and measured scope](docs/retests/4.4.8.md). This improves repeated/concurrent identical text; it does not claim faster inference for every new sentence.

## Extension 4.4.7 - 2026-10-25

- Website text translation now requires explicit opt-in in the popup, including dedicated social sites. New and existing installations start off until the user chooses to enable it; the choice persists.
- Turning text translation off also hides typing controls, without starting or stopping speech captions.
- Desktop remains 4.4.5. Automated extension checks passed; Opera reload could not be verified because the computer-use service disconnected.

## Extension 4.4.6 - 2026-10-20

- Add dedicated Discord message-body selection. Translate complete multi-line messages below each message instead of channel titles, usernames, role labels or live-region announcements.
- Enable Discord as a dedicated site and show it in the extension's supported-site hint. The selected reading language still controls which messages translate.
- This browser-only patch is compatible with desktop 4.4.5; the desktop app and public 4.4.5 installers are unchanged.

## 4.4.5 - 2026-10-18

### YouTube navigation and recycled translations

- Remove the previous video's translated title when the current title no longer matches the reading language, including Japanese-to-Chinese video navigation.
- Give each translation request ownership of its display line so a late, older result cannot overwrite or remove a newer translation on a recycled node.
- Restore translations when a heading returns after its translation line was removed.
- Handle X draft translation at window capture before document/editor shortcut handlers, avoiding a conflicting Tab handler in the tested profile. IME, modified Tab and unrelated editors retain normal behavior.
- See [verification](docs/retests/4.4.5.md).

## 4.4.4 - 2026-10-18

### Contextual game vocabulary

- Add 78 Japanese / Taiwan Traditional Chinese term pairs: Pokémon names and mechanics, game titles, common shooter vocabulary, VALORANT weapons and agents, and Apex items and characters.
- Translate exact unambiguous names without model inference. Sentences retain negation and other content; they are not replaced by dictionary entries.
- Select at most eight matching, longest-first term hints. Ambiguous terms require the corresponding game's context, and katakana boundaries prevent ダウン from matching ダウンロード.
- Pass contextual hints through local Llama translation modes and configured browser chat-model providers. Plain machine-translation APIs do not accept these sentence hints.
- Preserve explicit terminology supplied in the desktop translation context. Keep existing creator greetings and thermal scheduling.
- See [the vocabulary and sources](docs/game-vocabulary.md) and [verification](docs/retests/4.4.4.md).

## 4.4.3 - 2026-10-18

### Reduce sustained recognition load

- Leave actual idle time after slow rolling recognition instead of immediately starting the next decode when the old start-based interval has elapsed.
- Remove the 2.5-second preview cadence ceiling. Adapt optional recognition to observed service time, thermal state and CPU speed limits on the desktop and browser paths.
- Prioritize accepted final sentences and pause speculative drafts at critical OS pressure. Full source audio and final translation remain in order; optional extra draft recognition and preview diarization pause while warm.
- Recover gradually after cooling, at one step per 30 seconds, rather than immediately restoring full-rate work on a nominal reading.
- Show skipped drafts, cooling recovery and paused previews in extension diagnostics.
- Include all statically imported runtime modules in the beta extension archive and verify that dependency list.
- Keep the same recognition and translation models. See [thermal behavior and limits](docs/thermal-performance.md) and [verification](docs/retests/4.4.3.md).

## 4.4.2 - 2026-10-18

### Creator greetings

- Recognize eight creator-specific Japanese greetings, including こんまほ / konmaho and おつかの / otsukano supplied by the user, with case, width, katakana, elongation and emoji handling.
- Translate standalone greetings without model inference; normalize only an opening greeting in a longer Japanese sentence, retaining its remaining content and names.
- Recognize standalone romanized greetings in Japanese-reading website adapters. Preserve ordinary English, unknown name combinations, questions, quoted expressions, hashtags and handles for normal translation.
- Keep Chinese-to-Japanese writing in standard Japanese rather than inventing a creator catchphrase. Desktop personal terminology overrides the built-in greeting translation.
- Share one catalogue between the extension and local desktop translator. See [the vocabulary and sources](docs/streamer-vocabulary.md).

## 4.4.1 - 2026-10-18

### Faster local written drafts

- Default Chinese-to-Japanese drafts to the caption model so the first reply does not silently load the larger 7B draft model.
- Add a fast / quality model choice in the extension. Quality uses the desktop draft-model preference while idle; active captions keep their model to avoid hardware contention.
- Isolate cached drafts by model choice and writing style, so switching settings takes effect immediately.
- Use VocaLume in native application menus while preserving the existing settings and model directory.
- Include all ordered-caption, native recovery, terminology and original-icon changes from 4.4.0.

## 4.4.0 - 2026-10-18

### Ordered local Japanese / Chinese captions

- Keep recognized source drafts visible while translating completed sentences once on local HY-MT engines.
- Preserve sentence order in single-pair mode, including late translations and out-of-order completion; four-entry mode continues filling matching rows.
- Tolerate short breathing pauses; use recognition punctuation and hanging-clause evidence to choose a longer pause before finalization. This remains a heuristic, not perfect semantic sentence detection.
- Retain completed desktop audio in single-pair mode and adapt preview frequency to measured processing time and OS thermal / CPU speed-limit signals.

### Written translation and native recovery

- Add natural, livestream-viewer and polite Chinese-to-Japanese writing styles in the extension. General writing no longer assumes the reader is a streamer.
- Restrict ambiguous platform terminology to matching contexts and isolate memoized drafts by language pair and writing style.
- Restore Tab translation in X composers, protect edits made during translation and leave submission to the user.
- Recover text requests once after a native-host disconnect and repair stale application launch registrations after a rename or reinstall.
- Recover an inaccessible external Whisper cache into a VocaLume-owned local cache; preserve that working local cache when the external disk returns.
- Package the original blue/green speech-bubble and orange-waveform icon for macOS and Windows.
- Keep all product names and package names as VocaLume. Legacy native identity and storage directories remain compatible with existing profiles.

## 4.3.0 - 2026-09-29

### VocaLume branding

- Renamed the desktop application, browser extensions, release packages, documentation, and GitHub repository to **VocaLume**.
- Kept the existing application ID, storage path, encryption key, native messaging identity, and plugin manifest filename for upgrade compatibility.
- Updated in-app support, privacy, update, and release links to the renamed repository.

## 4.2.2 - 2026-09-22

### Quieter website translation

- Kept automatic translation on YouTube, Twitch, X, TikTok, Bilibili, Facebook, and Instagram.
- Changed all other websites to per-host opt-in from the extension popup.
- Prevented ChatGPT and similar general conversation pages from receiving automatic translation rows under user messages.
- Preserved tab-audio captions on general websites even when page-text translation is off.
- Added a regression test proving a general conversation hostname stays untouched until explicitly enabled.

## 4.2.1 - 2026-09-22

### Website coverage

- Enabled page translation on ordinary HTTP and HTTPS websites.
- Added dedicated Facebook and Instagram rules for titles, comments, chat, and writing editors.
- Preserved specialized YouTube, Twitch, X, TikTok, and Bilibili adapters.
- Added a conservative fallback for semantic titles, chats, comments, replies, and message editors on other websites.
- Added all-frame support so compatible embedded chat and comment surfaces can be translated.

### Safer writing translation

- Kept generated replies as reviewable drafts; the extension never presses a site's submit button.
- Limited the general writing control to fields identified as comments, messages, chat, replies, or posts.
- Excluded search, login, password, email, phone, and URL fields from the general adapter.

### Languages and captions

- Kept independent language choices for page reading, typed replies, and spoken captions.
- Kept the optional synchronized mode that reverses the reading pair for typed replies.
- Retained movable bilingual captions, display modes, transcript history, configurable colors, background, opacity, and fully removable text outline.

### Reliability and packaging

- Aligned the extension and desktop app at version 4.2.1.
- Verified 129 extension tests and 668 desktop tests.
- Passed desktop TypeScript checks, production build, macOS deep signature verification, and an Opera GX start/stop integration run.

### Known limits

- Text drawn into images, video, canvas, or inaccessible closed components is not available to page scripts.
- General website matching is intentionally conservative; unusual custom editors may need a dedicated adapter.
- Public beta packages are unsigned and can trigger operating-system warnings. Follow [BETA-TESTING.md](docs/beta-testing.md).

## 4.2.0 - 2026-09-22

- Added production-style beta packaging for macOS, Windows, Linux, and the Chromium extension.
- Added checksums, provenance metadata, update channels, rollback guidance, and public feedback templates.
- Expanded multilingual caption, translation-engine, TTS, virtual-microphone, and compatibility support.

## 4.1.1 - 2026-09-22

- Added an unsigned cross-platform preview and excluded the unsupported Windows audio backend from Windows packaging.
