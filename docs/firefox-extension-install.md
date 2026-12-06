# 在 Firefox 安裝 VocaLume

需要桌面版 Firefox 140 或更新版本。

安裝時，Firefox 會顯示資料傳輸權限。使用線上翻譯時，VocaLume 可能將網頁文字、聊天訊息或輸入草稿傳送給翻譯服務。使用自訂 API 時，VocaLume 會將 API 金鑰傳送給你選擇的服務以驗證請求。

## 能用的功能
- 網頁整頁翻譯、選取文字翻譯（Alt+A / Alt+S）
- YouTube、X、Twitch、Bilibili、TikTok 的聊天室與留言翻譯
- 輸入框打字翻譯、圖片／漫畫文字翻譯（Alt+M）

## 不能用的功能
Firefox 沒有擷取分頁聲音的 API（`tabCapture` / `offscreen`），所以**分頁即時語音字幕**只能在 Chrome、Edge、Opera 使用。

## 暫時安裝（開發／測試）
1. 解壓縮 `vocalume-extension-firefox.zip`。
2. 開啟 `about:debugging#/runtime/this-firefox`。
3. 按「載入暫時附加元件…」，選資料夾裡的 `manifest.json`。

暫時附加元件在關閉 Firefox 後會移除。要長期安裝，需把 ZIP 送到 addons.mozilla.org 簽署（可選「不公開上架」自行散佈）。

## 第一次使用
Firefox 預設不會自動授與網站權限。到 `about:addons` → VocaLume → 「權限」，開啟需要翻譯的網站權限。

如果按下啟動字幕時顯示「不支援擷取分頁聲音」，可在有原生字幕的 YouTube 影片上手動選 YouTube CC 模式。要從分頁音訊辨識語音，請使用 Chrome、Edge 或 Opera。

## 使用本機 PLaMo

先安裝並開啟同版本的 VocaLume 桌面程式，再從解壓縮的擴充功能資料夾執行對應的連接指令。

**Windows（PowerShell）**

```powershell
powershell -ExecutionPolicy Bypass -File .\desktop\install-windows.ps1 -Firefox
```

**macOS（終端機）**

```sh
ELECTRON_RUN_AS_NODE=1 /Applications/VocaLume.app/Contents/MacOS/VocaLume ./desktop/install-mac.cjs --firefox
```

重新載入擴充功能，選擇電腦版模式，並在桌面程式選用 PLaMo 3。第一次翻譯需要下載模型。
