<p align="center">
  <img src="./docs/brand/VocaLume-icon-original.png" width="96" height="96" alt="VocaLume logo: a blue 中 speech bubble and a mint あ speech bubble with a sound wave">
</p>

<h1 align="center">VocaLume</h1>

<p align="center">
  <strong>Understand any stream. Reply in any language.</strong><br>
  Free, on-device bilingual captions, chat translation and reply drafts for live streams, videos and conversations.
</p>

<p align="center">
  <a href="https://github.com/4yuying/VocaLume/releases/tag/5.0.0"><img src="https://img.shields.io/github/v/release/4yuying/VocaLume?label=release" alt="Latest release"></a>
  <a href="https://github.com/4yuying/VocaLume/actions/workflows/compatibility.yml"><img src="https://github.com/4yuying/VocaLume/actions/workflows/compatibility.yml/badge.svg" alt="Compatibility and stability gates"></a>
  <img src="https://img.shields.io/badge/platform-Windows%20%7C%20macOS-informational" alt="Platforms: Windows and macOS">
  <img src="https://img.shields.io/badge/status-stable-brightgreen" alt="Status: stable">
</p>

<p align="center">
  <a href="#download">Download</a> ·
  <a href="#quick-start">Quick start</a> ·
  <a href="#features">Features</a> ·
  <a href="https://vocalume.4yuying.tech/#demo">Video demos</a> ·
  <a href="./docs/installation.md">Install guide</a> ·
  <a href="./docs/README.md">Docs</a><br>
  <a href="./docs/README.zh-TW.md">繁體中文</a> · <a href="./docs/README.zh-CN.md">简体中文</a> · <a href="./docs/README.ja.md">日本語</a> · <a href="./docs/README.ko.md">한국어</a>
</p>

[![VocaLume on a Japanese YouTube live stream: bilingual Japanese and Traditional Chinese captions over the video, and every chat message translated underneath. Click to watch the demo on the VocaLume website.](https://vocalume.4yuying.tech/assets/demo-poster.png)](https://vocalume.4yuying.tech/#demo)

<p align="center"><sub>▶ <a href="https://vocalume.4yuying.tech/#demo">Watch the demos</a> on the VocaLume website.<br>Stream clip: <a href="https://www.youtube.com/watch?v=KISmMEKMBjk&t=1465s">鹿乃まほろ / Kano Mahoro · original stream ↗</a> · #まほろくりっぷ<br>The clip and its subtitles are real recordings; the browser, chat and viewer count are simulated. Unofficial; no partnership with or endorsement by the streamer.</sub></p>

> **免費在自己的電腦翻譯直播與聊天。** 看雙語字幕、讀懂聊天室，打中文也能翻成日文再回覆。→ [繁體中文說明](./docs/README.zh-TW.md) · [中文使用手冊](./docs/user-guide.md)

VocaLume is a desktop app and browser extension. The app listens to your computer's audio and shows live captions in two languages; the extension translates posts, titles and chat on supported sites and turns your draft into another language before **you** send it. Local mode runs speech recognition and translation on your own computer, needs no account and no paid API, and never sends a message for you.

**Recent updates**

- **[5.0.0](./docs/releases/5.0.0.md)** · Choose a speech model per language. Live captions can show the first words sooner. Reloading a page can reuse finished translations in the same browser session.
- **[4.9.1](./docs/releases/4.9.1.md)** · In bilingual view, scroll back to a repeated short paragraph to finish translating it even if the first copy is gone. When YouTube replaces its player, VocaLume drops late audio from the old one. Stopping capture keeps your last manual volume setting. The desktop app also includes security fixes.
- **[4.9.0](./docs/releases/4.9.0.md)** · Japanese captions split more reliably at pauses, and captions hide after a silence. Pick separate fonts for the original and the translation, and a color for translated live chat. Page translation starts with visible text and selections; supported Apple Silicon Macs can translate several paragraphs at once.
- **[4.8.0](./docs/releases/4.8.0.md)** · Turn translation off to show the original only. Caption just the sound of a YouTube video, without other sounds in the tab. Drag the floating captions on more sites.
- **[4.7.0](./docs/releases/4.7.0.md) – [4.7.2](./docs/releases/4.7.2.md)** · Livestream links, voice reply, page, manga and PDF translation, the optional Hy-MT3 1.8B model, and SRT export of the original text.

Update the desktop app and the extension together. Full list: [CHANGELOG](./CHANGELOG.md).

## Download

**Latest: [VocaLume 5.0.0](https://github.com/4yuying/VocaLume/releases/tag/5.0.0)**. Pick the file for your computer; you do not need the *Source code* archives.

**Upgrading on Apple Silicon?** Save a copy of your old VocaLume.app before replacing it. To reuse a bundled Haas-ja model, open **Models**, choose **Import** next to the matching Q5 or Q8 entry and select the saved app.

| Your computer | Installer |
| --- | --- |
| Windows x64 | [VocaLume.Setup.5.0.0.exe](https://github.com/4yuying/VocaLume/releases/download/5.0.0/VocaLume.Setup.5.0.0.exe) |
| Mac · Apple Silicon (M1–M5) | [VocaLume-5.0.0-arm64.dmg](https://github.com/4yuying/VocaLume/releases/download/5.0.0/VocaLume-5.0.0-arm64.dmg) |
| Mac · Intel | [VocaLume-5.0.0.dmg](https://github.com/4yuying/VocaLume/releases/download/5.0.0/VocaLume-5.0.0.dmg) |
| Browser extension · Windows (Chrome / Edge) | [vocalume-extension-windows.zip](https://github.com/4yuying/VocaLume/releases/download/5.0.0/vocalume-extension-windows.zip) |
| Browser extension · universal (Chrome / Edge / Opera GX; includes Windows setup) | [vocalume-extension.zip](https://github.com/4yuying/VocaLume/releases/download/5.0.0/vocalume-extension.zip) |
| Browser extension · Firefox 140+ (page and chat translation, no tab-audio captions; [temporary install](./docs/firefox-extension-install.md)) | [vocalume-extension-firefox.zip](https://github.com/4yuying/VocaLume/releases/download/5.0.0/vocalume-extension-firefox.zip) |
| Linux x64 · experimental | [VocaLume-5.0.0.AppImage](https://github.com/4yuying/VocaLume/releases/download/5.0.0/VocaLume-5.0.0.AppImage) |

Not sure which Mac you have? Check **About This Mac**. Mac apps are ad hoc signed and lack Apple notarization. Windows installers are unsigned. Check downloads against `SHA256SUMS.txt` on the release page ([how](./docs/installation.md#verify-downloads)).

## Quick start

1. **Install the desktop app** and choose your spoken language. In **Models**, download a speech model and select **Use**. For translated captions, pick a translation model too.
2. **Add the browser extension** for website features. Unzip it to a folder you will keep, open `chrome://extensions` (Chrome), `edge://extensions` (Edge) or `opera://extensions` (Opera GX), turn on **Developer mode** and choose **Load unpacked**.
3. **Connect the extension to the app once** so browser captions can use the local engines: [Mac](./docs/installation.md#connect-the-mac-app) · [Windows](./docs/installation.md#connect-the-windows-app).
4. **Play a video and start captions**, or turn on text translation on a supported site. Review a translated reply, then send it yourself.

[Step-by-step installation](./docs/installation.md) · [Troubleshooting](./docs/installation.md#troubleshooting) · [Extension controls & API settings](./docs/extension-guide.md)

## Features

| | What you get |
| --- | --- |
| **Listen** | Live bilingual captions from any audio on your computer, with one or four caption groups. YouTube **CC mode** translates a video's own captions instead. Paste a YouTube, Twitch, Kick or TwitCasting livestream link into the app, or caption only the sound of a YouTube video. |
| **Read** | Translations under posts, titles and chat messages on YouTube, X, Discord, Twitch and other supported sites. |
| **Reply** | Type in your language and press the translate button (or Tab) to turn the draft into the other language inside the site's own composer. Nothing is sent automatically. |
| **Speak** | Open **Voice reply** to start and stop recording in your language. VocaLume translates it and says it out loud on your speakers, or on a virtual microphone so Zoom, Meet or Discord hear it. |
| **Read more** | Translate a whole page (Alt+A) or a selection (Alt+S), subtitles on Netflix, Prime Video, Crunchyroll and other players, manga speech bubbles (Alt+M) and PDFs, with per-site glossaries. |
| **Transcribe files** | Turn an audio or video file into subtitles and export the original, the translation or both as SRT. |
| **On your phone** | Read live captions and translate text on your phone through a private Tailscale Serve link and a pairing code. |
| **Stream** | Show captions in OBS through a Browser Source or a text file; Windows can also push straight to an OBS text source. Show the translation alone or with the original. |
| **Tune** | Per-channel names, game terms and streamer vocabulary; caption fonts, colours, outlines and backgrounds. |
| **Choose an engine** | On-device models (PLaMo 3 Translate, Hy-MT3 1.8B, SenseVoice, Haas-ja, Qwen3-ASR) or your own optional Gemini, OpenAI, Claude or compatible API key. |

<table>
  <tr>
    <td width="50%"><a href="https://vocalume.4yuying.tech/#demo"><img src="https://vocalume.4yuying.tech/assets/chat-poster.jpg" alt="Simulated Discord chat: a Japanese message with its Chinese translation below, and a 中 → 日 button that turns the user's draft into Japanese"></a></td>
    <td width="50%"><a href="https://vocalume.4yuying.tech/#demo"><img src="https://vocalume.4yuying.tech/assets/obs-poster.jpg" alt="Simulated OBS stream: the streamer's Japanese speech captioned in Japanese and Traditional Chinese, and viewers' English, Chinese and Korean chat translated into Japanese for the streamer"></a></td>
  </tr>
  <tr>
    <td align="center"><sub><strong>Reply in another language</strong> · chat demo</sub></td>
    <td align="center"><sub><strong>Two-way translation for streamers</strong> · OBS demo</sub></td>
  </tr>
</table>

## Platforms & requirements

| | Status |
| --- | --- |
| **Windows x64** | Desktop app and extension. Local connection tested with Chrome and Edge ([acceptance report](./docs/reports/windows-acceptance-2026-11-06.md)). |
| **macOS** | Apple Silicon and Intel builds support Chrome and Opera GX. Apple Silicon and Windows x64 offer optional Haas-ja and Qwen3-ASR downloads. |
| **Linux x64** | Experimental; standalone app or browser-only mode. |
| **iPhone** | In testing; build from source. A native app ([`iphone-app/`](./iphone-app/)) and a YouTube captions web app ([`youtube-pwa/`](./youtube-pwa/)). |
| **Browser-only captions** | Need WebGPU and network translation. |
| **Interface languages** | English, 繁體中文, 简体中文, 日本語 and 한국어. Once the app and extension are connected they share the setting, and the official website follows it while the extension is active there. Translation languages are set separately. |

Speed depends on your hardware and what else is running. Models download on first use and carry their own licenses.

## Privacy

In local mode, audio, captions and drafts are processed on your computer. Browser-only translation and any cloud engine you enable send the audio or text being translated to that provider, under their privacy terms and charges. VocaLume never posts or sends a message on your behalf. When you report a problem, never include passwords or API keys. Details: [Privacy](./docs/legal/privacy.md).

## What VocaLume does and does not promise

- **Recognition and translation can be wrong.** Check anything important against the original; names, pronouns and slang need the most care.
- **Voice reply** recognizes any supported language on macOS 26. On Windows and older Macs it uses the caption recognizer, which may understand only the caption language. The Windows voice has not been tested on a real machine yet.
- **Automated checks are not human review.** Quality results cover specific language pairs and devices, not every setup. See [Quality results & limitations](./docs/quality/README.md).
- **Unsigned installers.** Expect a one-time system warning until builds are code-signed.

## Stay updated

- **Releases:** on the [GitHub project](https://github.com/4yuying/VocaLume), choose **Watch → Custom → Releases → Apply** to be notified about new versions. A ⭐ Star bookmarks the project but does not notify you.
- **Changelog:** [CHANGELOG.md](./CHANGELOG.md) and [release notes](./docs/releases/README.md), including how to roll back.
- **Updating:** stop capture first, then install the new version over the old one ([details](./docs/installation.md#updating)).

## Feedback & contributing

[Report a problem or suggest a feature](https://github.com/4yuying/VocaLume/issues/new/choose). Include your OS, VocaLume version, the languages you chose and what happened.

### Contributions merged into `main`

- [**humanNoC3**](https://github.com/humanNoC3) contributed the test setup and cases for player changes and ads in [#74](https://github.com/4yuying/VocaLume/pull/74). Only the [adapted tests](https://github.com/4yuying/VocaLume/commit/1a97bdfaf33b80790a18d0e0a5487ee6c33452b9) from that PR were merged through [#78](https://github.com/4yuying/VocaLume/pull/78).
- [**skytale-bot**](https://github.com/skytale-bot) submitted the automated dependency update in [#77](https://github.com/4yuying/VocaLume/pull/77). [Commit `088db0e`](https://github.com/4yuying/VocaLume/commit/088db0e184c5eda3c0c8e5dae77ee5e564c6553d) updated `ws` from 8.23.1 to 8.23.4 in the desktop app’s lockfile.

[Contributors and their work](./CONTRIBUTORS.md) also lists bug reports, questions and upstream projects.

<details>
<summary><strong>For developers:</strong> repository layout, builds and tests</summary>

| Folder | Contents |
| --- | --- |
| [`extension/`](./extension/) | Browser extension and native-messaging connection |
| [`desktop-app/`](./desktop-app/) | Electron desktop app and local speech / translation engines |
| [`website/`](./website/) | Multilingual product website and install pages |
| [`iphone-app/`](./iphone-app/) | Native iPhone test app (Haas-ja and PLaMo 3 on the device) |
| [`youtube-pwa/`](./youtube-pwa/) | YouTube captions web app, in testing |
| [`docs/`](./docs/) | Guides, release notes, quality reports and legal notices |
| [`scripts/`](./scripts/) | Packaging and maintenance |

Start with [Development](./docs/development.md). Windows: [setup & troubleshooting](./docs/windows-repair.md) · [performance report](./docs/reports/windows-validation-2026-11-06.md). Release builds come from the [`release`](./.github/workflows/release.yml) and [`beta`](./.github/workflows/beta.yml) workflows; [`compatibility`](./.github/workflows/compatibility.yml) runs the stability gates.

</details>

## License & credits

**Built with PLaMo** · [Preferred Networks, Inc.](https://huggingface.co/pfnet/plamo-3-translate-0.8b-GGUF) · [PLaMo Community License](https://plamo.preferredai.jp/info/plamo-community-license-en) · [模型授權說明 / Licensing guide](https://github.com/4yuying/VocaLume/blob/main/docs/legal/third-party-notices.md#plamo-3-translate-08b)

VocaLume 是免費提供的非商業專案。個人學習、興趣與其他非商業用途使用本機 PLaMo 3 翻譯模型，無須付費或事先向 PFN 登記。

The optional PLaMo 3 translation model is free for personal and noncommercial use without prior registration with PFN.

Original VocaLume material is free for **noncommercial** use under the [VocaLume Noncommercial License 1.0](./LICENSE). Commercial use and resale need written permission, and derivative versions must credit VocaLume in their README and About screen. Desktop components derive in part from [LiveTranslate](https://github.com/rioX432/live-translate) and keep its MIT license; models and other third-party code keep their own licenses ([third-party notices](./docs/legal/third-party-notices.md)).

原創部分免費供非商業使用；商用與轉售需事先取得書面同意。衍生版本須在 README 與關於介面註明來源。第三方原授權保留，舊版已授予的權利不受影響。
