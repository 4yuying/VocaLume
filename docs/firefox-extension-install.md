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

暫時附加元件在關閉 Firefox 後會移除。

## 正式版 Firefox 永久安裝

1. 取得 Mozilla 簽署的 VocaLume `.xpi`。
2. 在 `about:addons` 點齒輪，再選「從檔案安裝附加元件」，選取該 XPI。
3. 重啟 Firefox，確認 VocaLume 仍列在擴充套件中，再試一次選取文字翻譯。

### 維護者簽署候選包

使用有權管理此附加元件 ID 的 AMO 帳號，在環境中設定 `WEB_EXT_API_KEY`（JWT issuer）與 `WEB_EXT_API_SECRET`（JWT secret）。以待驗收的原始候選 ZIP 執行：

```sh
./scripts/sign-firefox-extension.sh /path/to/vocalume-extension-firefox.zip /path/to/signed-output
```

腳本先驗證候選包，再向 Mozilla 申請 `unlisted` 簽署。AMO 核准後會回傳可自行散佈的 XPI。若 AMO 要求原始碼壓縮包，可用 `WEB_EXT_UPLOAD_SOURCE_CODE` 指向對應版本的原始碼檔。 [Mozilla 簽署與散佈說明](https://extensionworkshop.com/documentation/publish/signing-and-distribution-overview/)

## 第一次使用
Firefox 預設不會自動授與網站權限。到 `about:addons` → VocaLume → 「權限」，開啟需要翻譯的網站權限。

如果按下啟動字幕時顯示「不支援擷取分頁聲音」，可在有原生字幕的 YouTube 影片上手動選 YouTube CC 模式。要從分頁音訊辨識語音，請使用 Chrome、Edge 或 Opera。
