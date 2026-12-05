# Page and chat text through PLaMo 3 first — measured before/after

2026-12-05. Branch `text-plamo-first` from `main` at `04f2d55`. The extension in both translation methods, with the macOS desktop app installed. Japanese → Traditional Chinese unless noted. All text was written for the test; no recordings or real chat were used.

## What changed

- Every kind of reading text goes to PLaMo 3 in VocaLume first, in both translation methods. That covers chat, video titles, X posts, page and novel text, PDF and OCR text, subtitles and selections. It also applies while desktop captions run; the app answers captions first.
  - Before, titles and posts went to Google whenever desktop captions were running.
  - Before, page text went to Google first in browser mode.
- A text request now waits up to 6 s for PLaMo 3, or 15 s for page text. If PLaMo 3 is slower, usually because the app is starting or loading the model, the request keeps running. Google answers the text in the meantime, and PLaMo 3 takes over as soon as that request returns.
  - When the app cannot be reached at all, it is skipped for 30 s, as before.
  - In desktop mode, chat and page text had no fallback: they failed when the model did not answer within 12 s. They now fall back to Google.
- The desktop app keeps PLaMo 3 loaded for 10 minutes after the last text request and hands it to the next browser connection.
  - The extension closes its native connection after 15 s without requests. Before this change, that unloaded the model, and the next message waited for a reload.
  - Memory pressure still releases the model early. The large HY-MT2 7B draft model is never kept, and a kept PLaMo 3 is released as soon as a connection loads that model.
- Three Chinese fixes, applied only when the Japanese source contains the term:

  | Source term | PLaMo 3 wrote | Now reads |
  | --- | --- | --- |
  | 推し | 我的推 | 我推 |
  | 切り抜き (stream clips) | 剪報 or 裁剪片 | 精華剪輯 |
  | 神回 | 神集數 | 神回 |

  A newspaper clipping (新聞の切り抜き) stays 剪報.

## Method

- Native requests go through `launch-native` to the installed app. This is the host Opera GX starts, using the same 4-byte length framing.
- Text sets:
  - 50 lines: 20 chat, 20 web and 10 posts.
  - 145 lines: those 50 plus 95 livestream sentences, most of them containing a term.
  - 12 English web and post lines.
- End to end: the extension's own `background.js` and `NativeClient` ran in Node against the installed app, in desktop and in browser mode.
- Some runs happened while other work kept the Mac busy. The load average is given where it matters.

## Results

### Reloading after the browser disconnects

The app was already running; each request opened a fresh connection after the previous one had closed.

| Build | First request on the new connection | Next request, same connection |
| --- | --- | --- |
| Before | 11–41 s at load average 22–68; 5.3 s at 5; 26 s at 19; 66 s at 183 | 0.08–0.46 s |
| After | 0.14–0.24 s after gaps of 4, 20 and 60 s; 0.18–0.31 s end to end after the extension's 15 s idle close | 0.06–0.09 s |

Starting the app and loading the model took 11.5 s, and 4.5 s in an end-to-end run under light load. While PLaMo 3 is kept loaded, its worker process holds about 0.8 GB.

### PLaMo 3 against Google

50 lines with the Mac heavily loaded:

| Engine | Failures | Median | p90 |
| --- | --- | --- | --- |
| PLaMo 3 | 0 | 0.24 s | 0.45 s |
| Google | 0 | 1.58 s | 2.41 s |

On all 145 lines with the model loaded, PLaMo 3 had 0 failures, a median of 0.11 s and a p90 of 0.19 s.

### Locking chat terms for PLaMo 3: measured, not adopted

The Google path locks livestream terms. Locking them the same way for PLaMo 3 changed 44 of the 49 lines that contained a term: 19 got worse, 5 got better and the rest were about the same.

- Worse examples:
  - 新曲を配信します became 我要直播新歌 instead of 將發布新曲.
  - スプラのフェス became 音樂祭 instead of 祭典.
  - Steam's 同接 became 同時觀看人數 instead of 同時線上人數.
- Better: the three terms that the targeted fixes now handle.

PLaMo 3 reads the terms from their context, so only those three fixes were kept. Over the 145 lines they changed 5 translations, and all 5 improved:

- 我的推的歌很好聽 → 我推的歌很好聽
- 我的推已經畢業了 → 我推已經畢業了
- 買了我的推的周邊 → 買了我推的周邊
- 可以製作剪報嗎？ → 可以製作精華剪輯嗎？
- 真是神集數呢 → 真是神回呢

### End to end through the extension's code

Desktop mode, light load, with the app not running at the start:

| Request | Time | Engine |
| --- | --- | --- |
| First chat line (starts the app and loads the model) | 4.5 s | PLaMo 3 |
| Chat lines | 0.06–0.18 s | PLaMo 3 |
| Title | 0.15 s | PLaMo 3 |
| X post | 0.17 s | PLaMo 3 |
| Page paragraph (two sentences) | 0.29 s | PLaMo 3 |
| Selection | 0.08 s | PLaMo 3 |
| English line | 0.22 s | PLaMo 3 |
| Chat after the 15 s idle close | 0.18 s | PLaMo 3 |

To check the fallback, a second run in browser mode shortened the wait to 0.5 s:

- The first two chat lines came from Google in 2.2 s and 2.0 s while the model loaded.
- The third came from PLaMo 3 in 0.13 s, and every later request did too.

### English and long paragraphs

- English (12 lines): 0 failures, 0.23–0.47 s per line. 11 translations were as good as Google's or more natural, for example 按讚並訂閱 against 喜歡和訂閱. One was wrong: in "The stream starts in five minutes", PLaMo 3 read the stream as a creek (溪流); Google wrote 直播.
- Long paragraphs: PLaMo 3 translated a 757-character paragraph in 6.9 s under heavy load. A 1,244-character paragraph exceeded its output limit. The extension sends at most 240 characters per request, so pages do not reach that limit.

## Limits

- Written text on one Mac, not live chat or real pages. Opera GX itself was not driven: the extension's code ran in Node with the same native host and framing.
- Text was not measured during live desktop captions. The app answers captions first, so text may fall back to Google more often during a busy stream.
- Google's speed changes a lot between runs: its median was 0.05 s in one run today and 1.6 s in another.
- English pages now also go to PLaMo 3 first, so mistakes like the creek above can reach the page.
