# VocaLume 使用手冊

[回首頁](README.zh-TW.md) · [Extension 詳細設定](extension-guide.md) · [回報問題](https://github.com/4yuying/VocaLume/issues/new/choose)

[▶ 觀看中文安裝影片（約 2 分鐘）](https://github.com/4yuying/VocaLume/releases/download/beta-v4.6.2/VocaLume-Chrome-Setup-Guide-Final-ZH.mp4)

影片以 4.6.0 的介面示範下載、解壓與載入擴充功能。新版的 App 連接、模型下載與首次收音請依下方步驟操作。

## 5.0.0 字幕與網頁翻譯

**Apple Silicon 升級提醒**　替換前請先保留一份舊版 VocaLume.app。想沿用內附的 Haas-ja，請在新版「模型」找到對應的 Q5 或 Q8，按「匯入」並選取保留的 App。

在桌面版「模型」依收音語言選擇辨識模型，下載後按「使用」。國語、廣東話、日文、英文和韓文可各自記住選擇。Apple Silicon 與 Windows x64 可讓這五種語言共用一份 Qwen3-ASR。翻譯模型則由各語言共用。實際選項依平台而異。

請同時更新桌面版和擴充功能。在字幕設定中，可以為原文與譯文分別選擇字體。選「指定字體」時輸入已安裝的字體名稱。瀏覽器字幕的停留時間可設 1～6 秒，單組和四組模式都適用。翻譯 YouTube 或 Twitch 直播留言時，可以在「文字翻譯」調整譯文顏色。

整頁翻譯會先處理畫面裡的段落。雙語瀏覽時，若網頁移除了最先排隊的短段落，快速捲回來時，其他相同段落仍能補上譯文。想先讀某一句可以直接選取。要在支援的 Mac 使用本機網頁加速，請在桌面版選擇 PLaMo 3，擴充功能選桌面端，兩側都開啟翻譯。初次載入模型需要一些時間。

## 收音與翻譯控制

**桌面與擴充介面：**桌面版把語音辨識和翻譯引擎集中到「模型」頁。直播頁可以預覽字幕，右側設定可以收合。擴充面板底部可以調整播放音量和停止收音。

**只看原文：**桌面版與擴充功能各有獨立的「翻譯」開關。關閉後會取消待翻譯的內容，保留原文、歷史和設定。重新開啟只處理新內容。桌面版收音中切換會停止本次收音，請重新開始。使用桌面引擎翻譯瀏覽器字幕時，兩邊的翻譯都要開啟。建議 App 和擴充功能一起更新。

**僅影片聲音：**在支援的 Chromium 瀏覽器開啟 YouTube 影片，在擴充功能的「字幕來源」選「僅影片聲音」再開始收音。這樣就不會把分頁內其他音效一起送入辨識。YouTube 更換播放器時，擴充功能會丟棄舊播放器遲到的音訊。收音期間若手動調整 YouTube 音量，停止後會保留最後選的音量。想安靜觀看請用擴充面板調低音量，最低接近靜音。直接在播放器按靜音可能使字幕中斷。重新整理後請重新開始收音。受保護的影片不支援此模式。

**浮動字幕：**更多網站在收音時會顯示可拖曳的字幕視窗。進出全螢幕時，字幕會跟著移動。網頁限制可能影響顯示。Firefox 仍不支援分頁收音。

**桌面快捷鍵：**原本八組預設全域快捷鍵不再自動啟用。已自訂的按鍵會保留。沒有設定快捷鍵時，請使用 App 的控制按鈕，例如在「語音回覆」開始和停止錄音。

## 安裝

只從 [VocaLume 5.0.0](https://github.com/4yuying/VocaLume/releases/tag/5.0.0) 的 **Assets** 下載。`Source code` 是開發用原始碼，不是 App 安裝檔。第一次使用需要網路下載所選模型，請預留數 GB 空間。

### Mac

1. 「關於這台 Mac」顯示 Apple M 系列，選 `VocaLume-5.0.0-arm64.dmg`；顯示 Intel，選 `VocaLume-5.0.0.dmg`。
2. 打開 DMG，將 **VocaLume** 拖進「應用程式」，再從那裡開啟。
3. 目前尚未取得 Developer ID 簽章與公證。如果系統阻擋，先確認下載來源，再到「系統設定 → 隱私權與安全性」查看該 App 的開啟提示。不要關閉整台電腦的安全檢查。
4. 依 Quick Start 完成模型下載。品質升級與雲端服務可以稍後設定。

### Windows

執行 `VocaLume.Setup.5.0.0.exe`，完成安裝與 Quick Start。Windows x64 安裝程式尚未簽章，SmartScreen 可能顯示「無法辨識的應用程式」。僅在核對本 Repo 的下載與校驗值後決定是否繼續。此版本的 Windows 安裝與編譯有 CI 檢查，實體 Windows 電腦的長時間收音與品質仍待驗證。

### Linux

`VocaLume-5.0.0.AppImage` 為 x64 實驗性版本。賦予檔案執行權限後開啟；不同桌面環境的收音能力仍需個別確認。

### 瀏覽器 Extension

1. Windows 的 Chrome 或 Edge 可下載 `vocalume-extension-windows.zip`。Chrome、Edge 或 Opera GX 也可下載通用的 `vocalume-extension.zip`。選一個 ZIP 解壓到固定位置，例如「文件/VocaLume Extension」。
2. Chrome 開啟 `chrome://extensions`，Edge 開啟 `edge://extensions`，Opera GX 開啟 `opera://extensions`。
3. 開啟「開發人員模式」→「載入未封裝擴充功能」，選擇含 `manifest.json` 的資料夾。
4. 將 VocaLume 固定到工具列，重新整理要翻譯的網頁。

解壓後的資料夾就是 Extension 的程式，**不要刪除、搬到外接磁碟或改名**。如果只想整理下載檔，安裝完成後可移除原本的 ZIP / DMG；不要刪除「應用程式」裡的 App。

## 連接 Mac App 與 Extension

本機瀏覽器字幕需要註冊一次。先安裝相同版本的 Mac App 與通用擴充功能，再開啟 App。這個註冊程式支援 Chrome、Edge 與 Opera GX。

1. 在瀏覽器擴充功能頁複製 VocaLume 的 32 字元 **ID**。
2. 開啟終端機，切換到解壓後的擴充功能資料夾。
3. 將下方的 `你的擴充功能ID` 換成剛複製的值，再執行指令。

   ```sh
   ELECTRON_RUN_AS_NODE=1 '/Applications/VocaLume.app/Contents/MacOS/VocaLume' desktop/install-mac.cjs 你的擴充功能ID
   ```

4. 重新載入擴充功能與影片頁，到「語音字幕 → 翻譯方式」選「桌面程式」。

新版註冊程式使用 App 內附的執行環境。從舊版 Python 連線升級時，請用新版指令重新註冊。若下載的是較舊版本，請依該版本的 [Python 註冊步驟](installation.md#connect-the-mac-app) 安裝。

## 連接 Windows App 與 Extension

1. 安裝並開啟同一版本的 Windows App，再載入擴充功能。
2. 複製瀏覽器擴充功能頁上的 VocaLume 32 字元 **ID**。
3. 在解壓後的擴充功能資料夾開啟 PowerShell。將 `YOUR_EXTENSION_ID` 換成剛複製的值，再執行指令。

   ```powershell
   & ./desktop/install-windows.ps1 -ExtensionId YOUR_EXTENSION_ID
   ```

4. 重新載入擴充功能與影片頁，到「語音字幕 → 翻譯方式」選「桌面程式」。

若 App 不在預設位置，請參考 [Windows 安裝與疑難排解](windows-repair.md#在-windows-連接-extension-與本機-app) 的完整指令。

Linux 可使用獨立 App，或在擴充功能選「瀏覽器」模式。瀏覽器模式需要 WebGPU 和網路文字翻譯。

## 第一次使用

「**介面語言**」可選繁體中文、簡體中文、English、日本語、한국어，或依 IP 地區自動選擇。無法取得地區時，會依系統或瀏覽器偏好選擇。Windows 或 Mac 的 App 與擴充功能連接後可同步此設定。擴充功能在官網啟用時，官網也可同步。語音和文字的翻譯語言可另外設定。

### 聽影片、直播

1. 先讓影片播放。
2. 點 Extension →「語音字幕」，選「聽到的語言」與「翻譯成」。
3. 選「單組」或「四組」，按「開始語音字幕」。首次載入模型會比較久。
4. 原文先出現，譯文完成後補上。單組會保留目前句子直到譯文顯示；四組依序保留不同句子。
5. 按「停止收音」結束。停止鍵在收音時持續顯示，切換設定頁也找得到。

不用 Extension 時，App 的「**即時翻譯**」頁可選麥克風或系統聲音，設定語言後按「**開始 / Start**」。系統只會在使用相應聲音來源時要求權限。不要同時用兩處收同一段聲音，以免重複耗用模型資源。

### 讀貼文、聊天室

到「文字翻譯」選語言，再開啟「網站文字翻譯」。預設關閉，不會因為看到外語而自動開啟。一般網站還需允許該網站；YouTube、Twitch、X、Discord、Facebook、Instagram 等使用專屬頁面規則。圖片裡的文字、影片燒錄字幕與網站封閉元件無法當成一般網頁文字讀取。

### 翻譯自己的留言

開啟文字翻譯後，在留言框輸入文字，點旁邊的翻譯按鈕；X 也支援 Tab。開啟「自動反向回覆」時，讀日文 → 中文，寫留言就是中文 → 日文。**確認譯文後自行送出**；程式不會替你發文。

### 校對影片字幕

在「檔案翻譯」匯入影音後，開啟「字幕後製」。點一句的時間碼可以跳回原片重聽，勾選「只顯示待確認的字幕」可以集中處理辨識失敗、翻譯失敗或可能太長的字幕。編輯譯文後，可以將該句標為已確認。

翻譯完成後，選擇匯出譯文或雙語 SRT。來源語言選日文、目標語言選中文時，對應的選項是「匯出繁中 SRT」和「匯出日中雙語 SRT」。匯出會使用檔案的時間碼與校對後的譯文，並包含搜尋或篩選隱藏的字幕。

## 常用設定在哪裡？

| 想調整什麼 | 到哪裡 |
| --- | --- |
| 網頁閱讀／留言語言 | Extension → 文字翻譯 |
| 語音語言、單組／四組 | Extension → 語音字幕 |
| 字體、顏色、描邊、背景 | Extension → 字幕與設定 |
| Gemini / OpenAI / Claude 等 API | Extension → 字幕與設定 → 網路翻譯服務 |
| 本機辨識／翻譯模型、詞彙 | App → 模型 |
| 桌面字幕外觀、OBS 輸出 | App → 字幕與 OBS |
| 影音匯入、資料夾監看與字幕編輯 | App → 檔案翻譯 |
| 支援與其他進階項目 | App → 進階設定 |

文字描邊與字幕背景是不同設定。關閉描邊不會刪掉背景。App 與 Extension 的字幕外觀分開調整。

## Gemini 與其他 API

API 是選用功能。本機字幕不必填寫。選服務後填入 **API 平台提供的金鑰** 和該帳戶可用的 **模型 ID**，按儲存並允許連線。

Gemini 使用官方 `generateContent` API；程式已包含請求與回應處理。本版驗證的是本機模擬與格式檢查，**沒有使用真實 Gemini 金鑰進行呼叫**。是否能用仍取決於帳戶、模型權限、地區、額度與網路。若需要自行確認，「測試已儲存設定」會送出一個固定示範句並消耗少量 API 額度。

選擇的 API 用於網頁文字、留言與瀏覽器模式的字幕；桌面語音使用 App 裡的引擎。細節見 [API 設定說明](extension-guide.md#使用自己的-api)。

## 直播字幕與 OBS（4.7.2 起）

- **本機翻譯**　停止收音，在「模型 → 翻譯引擎」選「Hy-MT3 1.8B（離線）」並儲存，關閉雲端即時口譯。先在「文字翻譯」試譯一句，讓模型完成首次下載，約 1.35 GB。已裝口語粵語模型可直接沿用。原本的預設離線引擎仍是 PLaMo 3。
- **OBS 輸出**　在「字幕與 OBS → OBS 即時字幕」選擇只顯示原文、只顯示譯文或原文與譯文。停頓時若不想讓畫面留著上一句，可把「OBS 字幕自動清除時間」設為 3、5 或 10 秒。每句完成後重新計時。草稿或修訂不延長時間，字幕記錄仍會保留。
- **保留最後一句**　選「保留到下一句」會維持原來的顯示方式。停止收音或關閉輸出時仍會清空 OBS 字幕。

## 更新與回復舊版

1. 停止收音，結束 App。
2. 安裝新版 App 到原位置；不必刪掉模型或設定。
3. 將新 Extension ZIP 解壓到**同一個擴充功能資料夾**，覆蓋程式檔，再到擴充功能頁重新載入。
4. 重新整理原本開著的網頁。若從舊版連接工具升級或擴充功能 ID 改變，請重新執行相應平台的連接步驟。

預覽版透過 GitHub 下載更新，不會靜默替換未簽章 App。發生問題可從 Releases 下載上一版的 App 與 Extension，一起回復；詳見[更新與回復](releases/README.md#roll-back)。

## 常見問題

| 現象 | 先檢查 |
| --- | --- |
| 一直顯示「翻譯中」 | 停止收音，確認 App 模型已就緒／API 設定正確，重新整理網頁再開始；不要連續重複按開始。 |
| `Native host has exited` / `host is forbidden` | 確認 App 安裝位置與擴充功能 ID。若有變更，重新執行相應平台的連接步驟。 |
| 有日文但沒有中文 | 查看翻譯引擎是否載入、API 是否回報錯誤；字幕記錄可重試失敗翻譯。 |
| 沒有聲音或字幕 | 確認播放中的分頁、聲音來源與系統權限；桌面模式與瀏覽器模式需各自正確設定。 |
| 電腦發熱、延遲變長 | 先用較小模型，關閉額外品質校正與不需要的聲音分析，避免同時執行遊戲或兩套模型。 |
| 中文又被翻譯／不想翻譯某網站 | 關閉網站文字翻譯，或取消該網站的允許設定；確認閱讀語言。 |

如果 OBS 33.0.3 的瀏覽器來源連其他網頁也顯示空白，可改用 OBS 的文字來源，勾選「從檔案讀取」，選擇 VocaLume 字幕設定中顯示的文字檔。macOS 可用支援粵語字形的字型，例如 Arial Unicode MS。

仍有問題時，到 [Issues](https://github.com/4yuying/VocaLume/issues/new/choose) 附上版本、電腦、瀏覽器、語言與重現步驟。App 的支援頁可匯出診斷。不要貼 API Key、私人聊天、完整個人聲音或帳號資訊。

## 核對下載

下載頁附 `SHA256SUMS.txt` 和 `release-manifest.json`。前者是檔案校驗值，後者記錄來源版本與建置流程。Mac 可用 `shasum -a 256 檔案路徑`，Windows PowerShell 可用 `Get-FileHash 檔案路徑 -Algorithm SHA256`，將結果與清單比較。校驗值不能代替作業系統的開發者簽章。


## Copyright / 版權與使用

Free for noncommercial use. Commercial use and resale require permission. Derivative versions must credit VocaLume in their README and About interface. Third-party licenses remain unchanged.

原創部分免費供非商業使用；商用與轉售需事先取得書面同意。衍生版本須在 README 與關於介面註明來源。第三方原授權保留，舊版已授予的權利不受影響。詳見 [LICENSE](https://github.com/4yuying/VocaLume/blob/main/LICENSE)。
