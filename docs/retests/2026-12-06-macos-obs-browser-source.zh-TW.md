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
