# VocaLume contributors

[English](#english) · [繁體中文](#繁體中文)

## English

### Development and tests

- [4yuying](https://github.com/4yuying) maintains VocaLume. They develop the desktop app and browser extension, integrate speech and translation models, and test and ship releases.
- [humanNoC3](https://github.com/humanNoC3) proposed capturing audio directly from the YouTube player in [#74](https://github.com/4yuying/VocaLume/pull/74). Their [test setup](https://github.com/4yuying/VocaLume/commit/1a97bdfaf33b80790a18d0e0a5487ee6c33452b9) let us reproduce a bug where the previous player could send audio after a switch. We adapted those tests and fixed the bug in [#78](https://github.com/4yuying/VocaLume/pull/78).

### Reports and questions

- [meowdeshou](https://github.com/meowdeshou) shared the steps and error messages for Windows startup and SenseVoice loading failures in [#1](https://github.com/4yuying/VocaLume/issues/1).
- [gddh6yvvvg](https://github.com/gddh6yvvvg) asked where the Windows app and browser extension store downloaded models. The reply in [#17](https://github.com/4yuying/VocaLume/issues/17) explains the difference.
- [Cuquinillo777](https://github.com/Cuquinillo777) reported a WebGPU error during YouTube captioning on Linux in [#75](https://github.com/4yuying/VocaLume/issues/75) and trouble using a volume booster alongside VocaLume in [#76](https://github.com/4yuying/VocaLume/issues/76).

### Automated maintenance

- [skytale-bot](https://github.com/skytale-bot) flagged a security issue and submitted the desktop lockfile update from ws 8.23.1 to 8.23.4 in [#77](https://github.com/4yuying/VocaLume/pull/77).

### Projects we build on

Parts of the desktop app come from [rioX432’s LiveTranslate](https://github.com/rioX432/live-translate). We adapted parts of [jammaru’s Sakutto](https://github.com/jammaru/sakutto) for page translation, text selection and rolling YouTube captions. See the [third-party notices](./docs/legal/third-party-notices.md) for model and library credits.

## 繁體中文

### 開發與測試

- [4yuying](https://github.com/4yuying) 維護 VocaLume，負責桌面 App 與瀏覽器擴充功能的開發、語音辨識與翻譯模型整合、測試及發行。
- [humanNoC3](https://github.com/humanNoC3) 在 [#74](https://github.com/4yuying/VocaLume/pull/74) 提出直接擷取 YouTube 播放器聲音的做法。我們沿用這套[測試方法](https://github.com/4yuying/VocaLume/commit/1a97bdfaf33b80790a18d0e0a5487ee6c33452b9)，重現切換播放器後舊播放器仍會送出聲音的問題，並在 [#78](https://github.com/4yuying/VocaLume/pull/78) 加入測試與修正。

### 問題回報與提問

- [meowdeshou](https://github.com/meowdeshou) 在 [#1](https://github.com/4yuying/VocaLume/issues/1) 提供 Windows 啟動失敗及 SenseVoice 載入異常的重現步驟和錯誤訊息。
- [gddh6yvvvg](https://github.com/gddh6yvvvg) 在 [#17](https://github.com/4yuying/VocaLume/issues/17) 詢問 Windows App 和瀏覽器擴充功能下載的模型存放在哪裡，讓我們有機會說明兩者的差異。
- [Cuquinillo777](https://github.com/Cuquinillo777) 在 [#75](https://github.com/4yuying/VocaLume/issues/75) 回報 Linux 上使用 YouTube 字幕時的 WebGPU 錯誤，也在 [#76](https://github.com/4yuying/VocaLume/issues/76) 回報與音量增強工具一起使用時遇到的問題。

### 自動化維護

- [skytale-bot](https://github.com/skytale-bot) 通報安全性問題，並在 [#77](https://github.com/4yuying/VocaLume/pull/77) 提交桌面版相依套件鎖定檔的修正，將 ws 從 8.23.1 更新至 8.23.4。

### 上游專案

桌面版沿用 [rioX432 的 LiveTranslate](https://github.com/rioX432/live-translate) 部分程式碼。網頁翻譯、文字選取和 YouTube 捲動字幕的部分功能改寫自 [jammaru 的 Sakutto](https://github.com/jammaru/sakutto)。其他模型與函式庫的作者及授權請見[第三方聲明](./docs/legal/third-party-notices.md)。
