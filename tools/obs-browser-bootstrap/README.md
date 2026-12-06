# OBS 33.0.3 macOS Browser Source 相容外掛

適用於 Apple Silicon 的 OBS Studio 33.0.3。外掛在 OBS 主執行緒初始化內建瀏覽器，讓 obs-websocket 的標準 `CreateInput` 可以建立第一個 `browser_source`。此流程可從空白場景啟動。

## 本機測試

1. 完全退出 OBS。
2. 把 `vocalume-browser-bootstrap.plugin` 放進 `~/Library/Application Support/obs-studio/plugins/`。
3. 以正常模式開啟 OBS 33.0.3。在 OBS 記錄檔確認出現 `[vocalume-browser-bootstrap] Browser initializer ran on the main thread`。
4. 啟用 VocaLume 的 OBS 字幕。在已設定並啟用的 OBS WebSocket 連線送出原本的 `CreateInput`，將 `inputKind` 設為 `browser_source`，並把 VocaLume 顯示的網址放在 `inputSettings.url`。

要移除外掛，完全退出 OBS 後，把 `vocalume-browser-bootstrap.plugin` 移出上述資料夾。

## 建置

準備官方 Apple Silicon OBS Studio 33.0.3、同版 OBS 原始碼、SIMDe 0.8.2 原始碼及 Xcode 命令列工具。執行 `bash build.sh` 並依序傳入 OBS App、OBS 原始碼、SIMDe 原始碼及輸出資料夾路徑。建置使用系統的 ad hoc 簽署，供本機測試。

- [OBS Studio 33.0.3](https://github.com/obsproject/obs-studio/releases/tag/33.0.3)
- [SIMDe 0.8.2](https://github.com/simd-everywhere/simde/releases/tag/v0.8.2)

此資料夾內的外掛程式碼以 GPL-2.0-or-later 提供。[授權全文](COPYING)
