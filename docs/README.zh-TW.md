<p align="center">
  <img src="./brand/VocaLume-icon-original.png" width="96" height="96" alt="VocaLume 標誌：藍色「中」對話框與薄荷綠「あ」對話框，旁邊有聲波">
</p>

<h1 align="center">VocaLume</h1>

<p align="center">
  <strong>看懂每一場直播，用任何語言回覆。</strong><br>
  免費、在自己電腦上執行的雙語字幕、聊天室翻譯與回覆草稿翻譯，適用直播、影片與聊天。
</p>

<p align="center">
  <a href="https://github.com/4yuying/VocaLume/releases/tag/5.0.0"><img src="https://img.shields.io/github/v/release/4yuying/VocaLume?label=release" alt="最新版本"></a>
  <a href="https://github.com/4yuying/VocaLume/actions/workflows/compatibility.yml"><img src="https://github.com/4yuying/VocaLume/actions/workflows/compatibility.yml/badge.svg" alt="相容性與穩定性檢查"></a>
  <img src="https://img.shields.io/badge/platform-Windows%20%7C%20macOS-informational" alt="平台：Windows 與 macOS">
  <img src="https://img.shields.io/badge/status-stable-brightgreen" alt="狀態：正式版">
</p>

<p align="center">
  <a href="#下載">下載</a> ·
  <a href="#快速開始">快速開始</a> ·
  <a href="#功能">功能</a> ·
  <a href="https://vocalume.4yuying.tech/#demo">影片示範</a> ·
  <a href="./user-guide.md">使用手冊</a> ·
  <a href="./README.md">文件</a><br>
  <a href="../README.md">English</a> · <a href="./README.zh-CN.md">简体中文</a> · <a href="./README.ja.md">日本語</a> · <a href="./README.ko.md">한국어</a>
</p>

[![VocaLume 在日文 YouTube 直播上的畫面：影片上顯示日文與繁體中文雙語字幕，右側聊天室每則留言下方都有中文翻譯。點擊前往 VocaLume 網站觀看示範影片。](https://vocalume.4yuying.tech/assets/demo-poster.png)](https://vocalume.4yuying.tech/#demo)

<p align="center"><sub>▶ 到 VocaLume 網站<a href="https://vocalume.4yuying.tech/#demo">觀看示範影片</a>。<br>直播片段：<a href="https://www.youtube.com/watch?v=KISmMEKMBjk&t=1465s">鹿乃まほろ・原直播 ↗</a> · #まほろくりっぷ<br>實錄字幕，介面、聊天室與觀看人數為模擬。非官方，無合作或推薦關係。</sub></p>

VocaLume 由桌面 App 與瀏覽器擴充功能組成。App 會聽電腦播放的聲音，即時顯示雙語字幕；擴充功能可以翻譯支援網站上的貼文、標題和聊天室，也能把你打好的草稿翻成另一種語言，再由**你自己**決定是否送出。本機模式的語音辨識與翻譯都在你的電腦上執行，不需要帳號，也不需要付費 API，而且絕不會替你自動送出訊息。

語音、閱讀和打字可以分別選擇翻譯語言，不只限於日文。

**近期更新**

- **[5.0.0](./releases/5.0.0.md)** · 可依語言記住常用的語音辨識模型。即時字幕更早顯示開頭的字句，同一次瀏覽中重新整理網頁，可沿用已完成的譯文。
- **[4.9.1](./releases/4.9.1.md)** · 雙語瀏覽時，若網頁移除了重複短段落的第一段，快速捲回來仍能補上其餘幾段的譯文。YouTube 更換播放器時會丟棄舊收音，停止收音後保留你手動調整的音量。另修補桌面版相依套件的安全問題。
- **[4.9.0](./releases/4.9.0.md)** · 日文字幕在停頓處的斷句更穩定，沒有新語音時字幕會自動隱藏。原文和譯文可各選字體，聊天室譯文可自訂顏色。翻譯網頁時優先處理畫面上的段落和選取文字，支援的 Apple Silicon Mac 可同時翻譯多個段落。
- **[4.8.0](./releases/4.8.0.md)** · 可以關閉翻譯、只看原文。YouTube 可選「僅影片聲音」，不收進分頁內的其他音效。更多網站支援可拖曳的浮動字幕。
- **[4.7.0](./releases/4.7.0.md)～[4.7.2](./releases/4.7.2.md)** · 直播網址字幕、語音回覆、整頁／漫畫／PDF 翻譯、可選用的 Hy-MT3 1.8B 模型，以及匯出原文 SRT。

請一起更新桌面版和擴充功能。完整清單見[更新紀錄](../CHANGELOG.md)。

## 下載

**最新版：[VocaLume 5.0.0](https://github.com/4yuying/VocaLume/releases/tag/5.0.0)**。直接點選適合你電腦的檔案即可；**Source code 是原始碼，不是安裝程式。**

**Apple Silicon 升級提醒**　替換前請先保留一份舊版 VocaLume.app。想沿用內附的 Haas-ja，請在新版「模型」找到對應的 Q5 或 Q8，按「匯入」並選取保留的 App。

| 你的電腦 | 安裝檔 |
| --- | --- |
| Windows x64 | [VocaLume.Setup.5.0.0.exe](https://github.com/4yuying/VocaLume/releases/download/5.0.0/VocaLume.Setup.5.0.0.exe) |
| Mac · Apple Silicon（M1–M5） | [VocaLume-5.0.0-arm64.dmg](https://github.com/4yuying/VocaLume/releases/download/5.0.0/VocaLume-5.0.0-arm64.dmg) |
| Mac · Intel | [VocaLume-5.0.0.dmg](https://github.com/4yuying/VocaLume/releases/download/5.0.0/VocaLume-5.0.0.dmg) |
| 瀏覽器擴充功能 · Windows（Chrome／Edge） | [vocalume-extension-windows.zip](https://github.com/4yuying/VocaLume/releases/download/5.0.0/vocalume-extension-windows.zip) |
| 瀏覽器擴充功能 · 通用版（Chrome／Edge／Opera GX，含 Windows 連接工具） | [vocalume-extension.zip](https://github.com/4yuying/VocaLume/releases/download/5.0.0/vocalume-extension.zip) |
| 瀏覽器擴充功能 · Firefox 140+（網頁與聊天翻譯，不支援分頁語音字幕；[暫時安裝](./firefox-extension-install.md)） | [vocalume-extension-firefox.zip](https://github.com/4yuying/VocaLume/releases/download/5.0.0/vocalume-extension-firefox.zip) |
| Linux x64 · 實驗性 | [VocaLume-5.0.0.AppImage](https://github.com/4yuying/VocaLume/releases/download/5.0.0/VocaLume-5.0.0.AppImage) |

不確定 Mac 的型號？請查看「關於這台 Mac」。Mac 版使用臨時簽章，未經 Apple 公證。Windows 安裝程式未簽章。可用發行頁上的 `SHA256SUMS.txt` 核對下載檔案（[作法](./user-guide.md#核對下載)）。

## 快速開始

1. **安裝桌面 App**，選擇聽到的語言。在「模型」下載需要的語音辨識模型並按「使用」。要顯示譯文時，再選擇翻譯模型。
2. **要在網站上使用，再加裝擴充功能。** 把 ZIP 解壓縮到固定資料夾（**之後不能刪除**），開啟 `chrome://extensions`（Chrome）、`edge://extensions`（Edge）或 `opera://extensions`（Opera GX），打開「開發人員模式」，選「載入未封裝項目」。
3. **讓擴充功能和 App 連接一次**，瀏覽器字幕才能使用本機引擎：[Mac](./user-guide.md#連接-mac-app-與-extension) · [Windows](./user-guide.md#連接-windows-app-與-extension)。
4. **播放影片並開始字幕**，或在支援的網站開啟文字翻譯。回覆時先看過譯文，再自己送出。

[完整安裝與使用手冊](./user-guide.md) · [常見問題](./user-guide.md#常見問題) · [擴充功能與 API 設定](./extension-guide.md)

## 功能

| | 可以做什麼 |
| --- | --- |
| **聽懂** | 把電腦上任何聲音即時轉成雙語字幕，可選單組或四組字幕。YouTube 的 **CC 模式**可直接翻譯影片本身的字幕。桌面版可直接貼上 YouTube、Twitch、Kick 或 TwitCasting 直播網址，YouTube 也能只收影片聲音。 |
| **讀懂** | 在 YouTube、X、Discord、Twitch 等支援的網站，於貼文、標題和聊天訊息下方顯示譯文。 |
| **回覆** | 用熟悉的語言打字，按翻譯按鈕（或 Tab）就在原本的輸入框裡換成對方的語言。不會自動送出。 |
| **說出來** | 在「語音回覆」開始錄音，說完後停止錄音。VocaLume 翻譯後用喇叭唸出來，或送到虛擬麥克風讓 Zoom、Meet、Discord 的對方聽到。 |
| **讀更多** | 整頁翻譯（Alt+A）、選取翻譯（Alt+S）、Netflix、Prime Video、Crunchyroll 等播放器的字幕、漫畫對話框（Alt+M）與 PDF，可設定各網站的詞彙表。 |
| **檔案字幕** | 把影音檔轉成字幕，可匯出原文、譯文或雙語 SRT。 |
| **用手機看** | 透過 Tailscale Serve 私人連結與配對碼，在手機上看即時字幕、翻譯文字。 |
| **直播** | 透過 OBS 瀏覽器來源或文字檔顯示字幕；Windows 也能直接推送到 OBS 文字來源。可只顯示譯文，或同時顯示原文。 |
| **調整** | 依頻道設定主播名稱、遊戲用語與直播詞彙；自訂字幕字型、顏色、外框與背景。 |
| **選擇引擎** | 本機模型（PLaMo 3 Translate、Hy-MT3 1.8B、SenseVoice、Haas-ja、Qwen3-ASR），或選填自己的 Gemini、OpenAI、Claude 及相容 API 金鑰。 |

<table>
  <tr>
    <td width="50%"><a href="https://vocalume.4yuying.tech/#demo"><img src="https://vocalume.4yuying.tech/assets/chat-poster.jpg" alt="模擬的 Discord 聊天：日文訊息下方顯示中文翻譯，「中 → 日」按鈕把使用者的草稿翻成日文"></a></td>
    <td width="50%"><a href="https://vocalume.4yuying.tech/#demo"><img src="https://vocalume.4yuying.tech/assets/obs-poster.jpg" alt="模擬的 OBS 直播：主播的日文語音顯示為日文與繁中字幕，觀眾的英文、中文、韓文留言翻成日文給主播看"></a></td>
  </tr>
  <tr>
    <td align="center"><sub><strong>用另一種語言回覆</strong> · 聊天示範</sub></td>
    <td align="center"><sub><strong>主播雙向翻譯</strong> · OBS 示範</sub></td>
  </tr>
</table>

## 支援平台與需求

| | 狀態 |
| --- | --- |
| **Windows x64** | 桌面 App 與擴充功能。本機連接已在 Chrome 與 Edge 測試（[驗收報告](./reports/windows-acceptance-2026-11-06.md)）。 |
| **macOS** | 提供 Apple Silicon 與 Intel 版本。瀏覽器連接已在 Chrome 與 Opera GX 測試。Apple Silicon 與 Windows x64 可另行下載 Haas-ja 和 Qwen3-ASR。 |
| **Linux x64** | 實驗性；可使用獨立 App 或純瀏覽器模式。 |
| **iPhone** | 測試中，需從原始碼建置。原生 App（[`iphone-app/`](../iphone-app/)）與 YouTube 字幕網頁版（[`youtube-pwa/`](../youtube-pwa/)）。 |
| **純瀏覽器字幕** | 需要 WebGPU 與網路文字翻譯。 |
| **介面語言** | English、繁體中文、简体中文、日本語、한국어。App 與擴充功能連接後會同步介面語言；擴充功能在官網啟用時，官網也會跟著同步。翻譯語言另外設定。 |

速度取決於電腦效能與當下負載。模型會在第一次使用時下載，並各自有授權條款。

## 隱私

本機模式下，聲音、字幕和草稿都在你的電腦上處理。純瀏覽器翻譯，以及你啟用的任何雲端引擎，會把要翻譯的聲音或文字送到該服務商，並適用他們的隱私條款與收費。VocaLume 不會替你發文或送出訊息。回報問題時，請不要附上密碼或 API 金鑰。詳見[隱私說明](./legal/privacy.md)。

## 能保證與不能保證的事

- **辨識與翻譯可能出錯。** 重要內容請對照原文；人名、代名詞與俚語最需要留意。
- **語音回覆**在 macOS 26 可辨識各種支援的語言；Windows 與較舊的 Mac 使用字幕辨識引擎，可能只聽得懂字幕語言。Windows 語音尚未在實機測試。
- **自動檢查不等於人工審閱。** 品質結果只涵蓋特定語言組合與裝置，不代表所有環境。詳見[測試結果與待驗證項目](./quality/README.md)。
- **安裝檔未簽章。** 在完成開發者簽章前，第一次安裝會出現系統警告。

## 追蹤新版本

- **新版通知：** 在 [GitHub 專案頁](https://github.com/4yuying/VocaLume)選 **Watch → Custom → 勾選 Releases → Apply**。按 ⭐ Star 只是收藏，不會通知你，也不會自動更新 App。
- **更新紀錄：** [CHANGELOG.md](../CHANGELOG.md) 與[版本說明](./releases/README.md)，包含如何回到舊版。
- **更新方式：** 先停止收音，再直接安裝新版本（[詳細步驟](./user-guide.md#更新與回復舊版)）。

## 回饋與參與

[回報問題或提出功能建議](https://github.com/4yuying/VocaLume/issues/new/choose)。請附上作業系統、VocaLume 版本、選擇的語言，以及發生了什麼事。

### 已合併至 `main` 的貢獻

- [**humanNoC3**](https://github.com/humanNoC3) 在 [#74](https://github.com/4yuying/VocaLume/pull/74) 提供測試方法與案例，涵蓋播放器切換、廣告等情境。我們只採用其中的測試，[改寫後](https://github.com/4yuying/VocaLume/commit/1a97bdfaf33b80790a18d0e0a5487ee6c33452b9)透過 [#78](https://github.com/4yuying/VocaLume/pull/78) 合併。
- [**skytale-bot**](https://github.com/skytale-bot) 在 [#77](https://github.com/4yuying/VocaLume/pull/77) 提交自動化維護更新。[原始提交 `088db0e`](https://github.com/4yuying/VocaLume/commit/088db0e184c5eda3c0c8e5dae77ee5e564c6553d) 將桌面版鎖定檔中的 `ws` 從 8.23.1 更新至 8.23.4。

[貢獻者與參與內容](../CONTRIBUTORS.md#繁體中文)也列出其他問題回報、提問與上游專案。

<details>
<summary><strong>給開發者：</strong>專案結構、建置與測試</summary>

| 資料夾 | 內容 |
| --- | --- |
| [`extension/`](../extension/) | 瀏覽器擴充功能與 native messaging 連接 |
| [`desktop-app/`](../desktop-app/) | Electron 桌面 App 與本機語音／翻譯引擎 |
| [`website/`](../website/) | 多語產品網站與安裝頁面 |
| [`docs/`](./) | 使用說明、版本說明、品質報告與法律聲明 |
| [`scripts/`](../scripts/) | 打包與維護腳本 |

從[開發說明](./development.md)開始。Windows：[安裝與疑難排解](./windows-repair.md) · [效能報告](./reports/windows-validation-2026-11-06.md)。正式版由 [`release`](../.github/workflows/release.yml) 與 [`beta`](../.github/workflows/beta.yml) workflow 建置；[`compatibility`](../.github/workflows/compatibility.yml) 負責穩定性檢查。

</details>

## 授權與致謝

VocaLume 原創部分依 [VocaLume Noncommercial License 1.0](../LICENSE) 免費供**非商業**使用；商用與轉售需事先取得書面同意，衍生版本須在 README 與關於介面註明 VocaLume。第三方原授權保留，舊版已授予的權利不受影響。桌面部分衍生自 [LiveTranslate](https://github.com/rioX432/live-translate)，保留其 MIT 授權；模型與其他第三方程式碼保留各自授權（[第三方來源與授權](./legal/third-party-notices.md)）。
