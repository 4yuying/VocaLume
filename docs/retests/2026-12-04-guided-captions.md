# Guided Japanese live captions — measured before/after

2026-12-04. Working tree on `codex/caption-obs-optimization` at `5466e28` plus the uncommitted guided-caption changes. Apple M5, 16 GiB, macOS 26.7.3. Haas-ja Q8_0 on speech.cpp, PLaMo 3 Translate 0.8B, Japanese → Chinese.

## What changed

- Each preview decodes the last 4 s of the previous caption together with the open one. The words already shown are removed.
- The word times decide where the caption ends, or how much quiet ends it. Breaking at a sentence end, after a topic, comma or clause is preferred; the longer a caption stays open, the worse a break is accepted. Rules: [`CaptionBoundary.ts`](../../desktop-app/src/pipeline/CaptionBoundary.ts).
- The capture cuts at that point and the rest opens the next caption. Translation starts once the end is decided, and the final result reuses it. No Chinese is published before the caption is final, as before.
- Capture falls back to the previous rules after 2 s without guided replies.
- A long-vowel mark left over in a Chinese translation (`嗯ー`) becomes `～` instead of failing validation as untranslated Japanese.

Word times exist only on macOS. Windows, cloud translators and the extension's browser mode keep the previous capture.

## Results

Simulation that runs the production capture, recognition and boundary code over four livestream recordings (news, VTuber chat, game commentary, streamer talk; 12 minutes in total). "Wait" is the time from a word being spoken until its caption is cut; recognition and translation add about 0.25–0.3 s on top. The browser extension and desktop app are separate captures.

| Path | Recognition error | Same, against Kotoba-Whisper | Mean wait (p90) | Wait after a pause (p90) | Chinese score | Captions |
| --- | --- | --- | --- | --- | --- | --- |
| Desktop, before | 12.0% | 23.9% | 4.04 s (7.02) | 3.14 s (5.82) | 35.6 | 91 |
| Desktop, after (800 ms previews) | 5.9% | 18.2% | 2.71 s (4.34) | 1.60 s (3.02) | 40.1 | 168 |
| Extension in desktop mode, before | 10.7% | 22.1% | 2.74 s (5.47) | 1.46 s (4.15) | 38.0 | 118 |
| Extension in desktop mode, after | 7.5% | 19.8% | 2.36 s (4.03) | 1.12 s (2.27) | 39.2 | 169 |

- Recognition error is a character error rate against a consensus transcript built from many long, overlapping decodes by the same recognizer. It is not a human transcript; the Kotoba-Whisper column is a second, independent comparison.
- The Chinese score is character similarity to developer-written references. Translating whole reference passages scores 40.4, so it is close to the ceiling of this translator on these recordings. Differences of about 1 point may be noise.
- Captions are shorter: about 1.4 to 1.85 times as many for the same speech.

One run in the real app (isolated profile, the news recording played as the microphone), before the final boundary rules: mean time from a spoken word to its Chinese 3.83 s → 3.10 s, after a pause 2.77 s → 1.19 s, recognition error 7.3% → 4.8%.

Where a split hurts the translation least, from 1,527 splits of sentences compared with translating the whole sentence: sentence end 84.5, after the topic は 81.9, after a comma 75–86, after a clause 74.5, elsewhere 70–74. These numbers set the break costs.

A rule set that cut sooner was measured and not adopted: its Chinese scores fell to 38.2 (extension) and 37.4 (desktop).

## Limits

- The planned alternating before/after run in the real app (three rounds) was stopped early to ship the update, so the real-app evidence is the single run above.
- Not measured on Windows, with cloud translators, with the extension inside a real browser, or on a live stream watched while captioning.
- Four recordings, all Japanese, on one machine that was also running other work. Recordings and transcripts are not committed because they contain other people's speech.
- About 1–4% of captions fail the Chinese check on the first try (kana left over or a name lost) and are retried. This rate was not compared between the old and new capture.
