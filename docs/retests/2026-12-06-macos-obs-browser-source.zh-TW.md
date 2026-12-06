# VocaLume 4.6.9 macOS OBS Browser Source 複驗

2026 年 12 月 6 日，macOS 26.7.3 Apple Silicon，OBS Studio 33.0.3、obs-browser 2.27.6。測試建置以 `main` 的 `b5d2e99` 為基礎。

| 項目 | 結果 |
| --- | --- |
| 測試 App 的字幕頁 | SenseVoice 與 PLaMo 產生兩組粵語原文與繁中譯文。獨立 Chromium 顯示第一組、替換成第二組，停止翻譯後清空。 |
| SSE 異常恢復 | 模擬連線被封鎖及連線靜默停滯，確認改用本機輪詢後能更新與清除。 |
| OBS 33.0.3 Browser Source | 啟用的來源回報 `videoActive=true`、`videoShowing=true`，兩組字幕的 OBS 場景截圖皆完全透明。清除後仍透明，無法判定 OBS 畫面清除是否正常。 |
| OBS 獨立控制頁 | 隔離設定下，以純靜態 HTML 作為 Browser Source，仍重現透明畫面或截圖請求逾時。VocaLume 的字幕推送程式未參與這項控制測試。 |
| OBS 原生文字來源 | 同一份重打包 App 實測粵語加繁中、粵語加英文兩輪。FreeType 2 文字來源出畫，停止後清空。 |


VocaLume 現在定期確認 SSE 是否仍有資料往來。連線靜默超時後會改以本機 JSON 查詢字幕。macOS 可在 OBS 建立「文字（FreeType 2）」來源，維持「從檔案讀取」關閉，啟用有密碼的 OBS WebSocket，再從 VocaLume 選「直接推送」並輸入來源名稱。Browser Source 在此 Mac 的出畫驗收仍未通過。

## 第三輪驗收通過的啟動方式

在同一台 Apple Silicon Mac，使用簽署的 OBS Studio 33.0.3 與隔離設定，把 Browser Source 放進場景集合，讓 OBS **在啟動時**載入。先用獨立本機 HTML 驗證，OBS 擷取的畫面出現預期的綠色背景及測試文字。再以 [VocaLume Browser Captions 場景集合](<fixtures/VocaLume Browser Captions.json>) 和 4.6.9 測試 App，讓同一個 Browser Source 依序顯示兩組粵語原文與繁中譯文。兩張 OBS 場景擷取有不同的可見文字，停止翻譯後擷取的畫面恢復完全透明。

在 OBS 已啟動後才新增純靜態 Browser Source，複驗仍可重現空白或崩潰。崩潰時程序收到 `SIGTRAP`，Apple 崩潰紀錄的堆疊顯示 Chromium Embedded Framework 正在處理 AppKit 的鍵盤輸入來源變更通知。切換為 Metal 也曾重現。這些結果定位到 OBS／CEF 初始化路徑，尚未確定 CEF 的內部斷言。場景集合可讓原版 OBS 33.0.3 的 Browser Source 出畫，執行中新增來源的穩定性仍未通過。測試 App 的程式與前一輪相同。

### 使用測試場景

1. 開啟 VocaLume，啟用 OBS 字幕，讓預設網址 `http://127.0.0.1:17648/` 可用。
2. 完全退出 OBS。把 JSON 複製到 `~/Library/Application Support/obs-studio/basic/scenes/`。使用獨立的 **VocaLume Browser Captions** 場景集合。
3. OBS 位於 `/Applications/OBS.app` 時，用下列指令開啟該集合。字幕會在 Browser Source「VocaLume Captions」顯示。

```sh
open -a /Applications/OBS.app --args --collection 'VocaLume Browser Captions'
```

同版 Intel OBS 在 Rosetta 下也做了執行中新增靜態來源的對照，場景仍透明。啟動場景的完整字幕驗收使用 Apple Silicon 原生版。

## 第四輪驗收可直接新增 Browser Source

使用 macOS 26.7.3 Apple Silicon、簽署的 OBS 33.0.3 與兩個乾淨的測試設定，從空場景的 OBS 介面點「來源 → ＋ → Browser → Add a new Browser」，在屬性貼上 `http://127.0.0.1:17648/`。兩輪都在 OBS 已經開著時新增第一個 Browser Source。最後一輪使用重新打包的 VocaLume App，字幕設定已加上這條操作提示。

| 測試 | 結果 |
| --- | --- |
| 第一組粵語原文及繁中譯文 | OBS 場景截圖有可見文字。 |
| 第二組粵語原文及繁中譯文 | 同一來源更新，OBS 場景截圖顯示第二組。 |
| 停止翻譯 | OBS 場景截圖恢復完全透明。 |
| OBS 開啟後以 WebSocket 建立第一個來源 | 前次冷啟動控制用靜態 HTML 仍可重現透明畫面或 `SIGTRAP`。 |
| 從 OBS 介面建立第一個來源後，再用 WebSocket 建立第二個來源 | 第二個來源的綠底靜態頁在 OBS 畫布正常顯示。 |

OBS 33.0.3 使用的 obs-browser macOS 建置啟用 Qt 訊息迴圈，第一次建立 Browser Source 時在呼叫端直接執行 `CefInitialize`。同版 obs-websocket 在執行緒池處理請求，`CreateInput` 直接建立來源。這與實測的冷啟動差異相符，合理推測首次由 WebSocket 建立時，CEF 在非主執行緒初始化造成問題。OBS 及其 WebSocket 外掛使用官方原版，VocaLume 的字幕網址由 OBS 介面新增即可使用，先前的場景集合仍可供測試。未定位 CEF 內部的確切斷言。

- [OBS 33.0.3 的 obs-browser 初始化](https://github.com/obsproject/obs-browser/blob/08a0ada1d77b7003735823ff07cf1be1fb427ac1/obs-browser-plugin.cpp#L440) · [macOS 編譯設定](https://github.com/obsproject/obs-browser/blob/08a0ada1d77b7003735823ff07cf1be1fb427ac1/cmake/os-macos.cmake#L3)
- [同版 obs-websocket 執行緒池](https://github.com/obsproject/obs-websocket/blob/e28f84975984340e84fc4879cfc05741cc0afde1/src/websocketserver/WebSocketServer.cpp#L352) · [直接建立來源](https://github.com/obsproject/obs-websocket/blob/e28f84975984340e84fc4879cfc05741cc0afde1/src/utils/Obs_ActionHelper.cpp#L69)
- [CEF 主執行緒及訊息迴圈要求](https://github.com/chromiumembedded/cef/blob/master/docs/general_usage.md#message-loop-integration)

桌面建置、TypeScript 及 5 項 OBS 字幕測試通過。測試 App 的 `app.asar` SHA-256 為 `a746c8b64a9393aa9eef9ab4df6d99d80a94d8707fda46ee5cfd0cf9fb0c6f85`。

## 第五輪 WebSocket 首次建立冷啟動驗收

在 Apple Silicon 的 OBS Studio 33.0.3 新增一個選用的 [相容外掛](../../tools/obs-browser-bootstrap/README.md)。它在 OBS 載入模組完成後呼叫內建瀏覽器的初始化入口，並檢查執行緒為 macOS 主執行緒和 OBS 版本為 33.0.3。如此一來，WebSocket 的第一個 `CreateInput` 建立來源時，CEF 已完成初始化。使用原版 OBS、obs-browser、obs-websocket 和標準 `CreateInput`。

| 冷啟動對照 | 結果 |
| --- | --- |
| 空場景，透過 WebSocket 新增第一個 Browser Source，網址為綠底靜態 HTML | OBS 場景截圖顯示綠底與測試文字。 |
| 空場景，透過 WebSocket 新增第一個 Browser Source，網址為 VocaLume 字幕頁 | 兩個全新的隔離設定均通過。標準 `GetInputList` 確認建立前有零個 Browser Source，第一次 `CreateInput` 成功，兩組粵語原文與繁中譯文依序出畫。停止翻譯後截圖完全透明，OBS 正常退出。 |

外掛以本機 ad hoc 簽署，測試限 Apple Silicon macOS 26.7.3 與 OBS 33.0.3。測試包沿用第四輪 App，新增外掛、原始碼和驗收證據。未安裝到日常 OBS 設定，未發佈。

## 2026 年 12 月 7 日安裝版操作

在 VocaLume 的「字幕 → OBS 即時字幕」啟用字幕輸出，下載「OBS 瀏覽器場景」。在 OBS 選「場景集合 → 匯入」，選取下載的 JSON 並切換到 **VocaLume Browser Captions**。完全退出 OBS 後重新開啟，讓瀏覽器來源在啟動時初始化。匯出的 JSON 使用既有的本機字幕網址。

同一台 Apple Silicon Mac 使用原版 OBS 33.0.3 載入場景。韓文、粵語測試字幕先後出現在 OBS 場景預覽，清空字幕後回復空白。冷啟動時透過 WebSocket 直接建立第一個來源的失敗另有上文記錄。
