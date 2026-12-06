# VocaLume 直播字幕 PWA

這是未發佈的日翻繁中測試版。影片用 YouTube 的嵌入播放器播放，字幕翻譯在瀏覽器的背景工作執行。預設使用 OPUS-MT，首次約下載 260 MB，瀏覽器會嘗試保存模型供下次使用。直播影片與即時字幕來源依然需要網路。

## 本機預覽

在專案根目錄執行 `python3 -m http.server 8769 --bind 127.0.0.1 --directory youtube-pwa`，再開啟 `http://127.0.0.1:8769/`。手機測試版需要手機可到達的網址。要測正式的 PWA 安裝與離線開啟，請用受信任的 HTTPS 測試網址。

按「啟用手機翻譯」，等模型就緒後，按「播放測試字幕」可跑六句內建日文字幕。畫面下方的「延遲測試」會顯示成功出畫數、中位數、P95 和被新字幕取代的譯文數。

## 接入影片與字幕

- 回放時，開啟可嵌入的 YouTube 影片並載入與它對應的日文 WebVTT 檔。字幕跟著影片的播放位置切換。
- 直播時，開啟可嵌入的 YouTube 直播並輸入創作者提供的即時字幕串流。串流須提供 HTTPS、允許此網頁來源讀取，並回傳 `text/event-stream`。以下是一則事件：

  ```text
  event: caption
  data: {"id":"line-1","videoId":"KISmMEKMBjk","start":12.4,"end":15.8,"text":"今日も来てくれてありがとう。"}

  ```

  `start` 和 `end` 使用 YouTube 播放器時間軸的秒數。沒有兩個欄位時，字幕會在播放期間於收到後顯示，可能與每個觀眾的直播延遲不同。

[YouTube 嵌入介面](https://developers.google.com/youtube/iframe_api_reference#onApiChange) 提供字幕樣式與重新載入設定。[官方下載字幕](https://developers.google.com/youtube/data/reference/rest/v3/captions/download)需要影片編輯權限，所以單貼一般直播網址時，播放器可以播放影片，由創作者串流或 WebVTT 提供日文字幕文字。

## 直播沒有 CC 時

在 iPhone Safari 從受信任的 HTTPS 網址開啟測試頁。先按「啟用手機翻譯」，等模型就緒後按「開始麥克風辨識」，允許本頁收音。預設的 Whisper Tiny 日文辨識模型首次約下載 44 MB。準備完成後可先說一句日文，再用 iPhone 喇叭外放直播，觀察播放器音量及日文原文是否出現。

語音只在瀏覽器處理。切換字幕來源、關閉翻譯或離開頁面會停止收音。麥克風模式的延遲從每段音訊錄完時開始計算，包含辨識與翻譯。

## 手機測試

用同一部 iPhone、亮度、Wi-Fi、影片畫質與字幕來源，保持前景播放且拔掉充電線。模型下載完後，對照「關閉手機翻譯」和「啟用手機翻譯」各 30 分鐘的整機電量變化。測耗電時關閉鏡像。用「延遲測試」讀字幕在播放器時間到達後的額外譯文出畫時間，並記錄跳過譯文數。這個數字不包含 YouTube 自身的直播緩衝。

字幕來源的驗證可執行 `node --test youtube-pwa/captions.test.mjs`。預設使用 [OPUS-MT 日翻英](https://huggingface.co/Xenova/opus-mt-ja-en) 和 [英翻中](https://huggingface.co/Xenova/opus-mt-en-zh)，再用 [OpenCC](https://github.com/nk2028/opencc-js) 轉成台灣繁體。英文是中介語言，會影響直播俚語與專有名詞的翻譯。

## Haas-ja ＋ PLaMo 3 本機測試

啟用 Emscripten 7.0.0 後，在專案根目錄執行 `bash youtube-pwa/prepare-haas-runtime.sh youtube-pwa/haas-runtime`。啟動本機預覽，開啟 `http://127.0.0.1:8769/?models=haas-plamo&mic=haas`。先啟用手機翻譯，再啟用麥克風辨識。

此模式使用 Haas-ja Q8_0 和 PLaMo 3 Translate 0.8B Q4_K_M，首次約下載 1.23 GB。權重存放在同一網址的瀏覽器快取。iPhone Safari 的記憶體佔用、字幕延遲和耗電仍待實機測試。
