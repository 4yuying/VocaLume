# VocaLume UI2 瀏覽器推論試驗

只適用於本機研究。這份副本把 VocaLume 網頁翻譯的模型端接到 Sakutto 1.15.2 的瀏覽器 SDK，用於分辨譯文差異來自網頁擷取、詞庫或後處理，還是推論後端。測試保留 UI2 讀取器、原文位置、詞庫、人名稱謂保護、狀態和彈出視窗。沒有把正式 Sakutto 的譯文複製到 VocaLume。

## 試驗版本

- 上游為 [jammaru/sakutto](https://github.com/jammaru/sakutto/tree/f7ee8bc6d0f6d61a779ec4033042a9d3ad2ea141)，主套件版號 1.15.2。該提交下 core 和 runtime-wllama 的套件版號均為 1.15.1。直接從既有離線副本打包，呼叫 createTranslator 與 createWllamaRuntime。打包時核對 SDK 的 PFML3、斷句、批次和清理四個模組確實進入包內。WebGPU 資產來自已核准的 Sakutto 1.15.2 套件，逐檔核對 SHA256。程式碼採 MIT 授權，Copyright (c) 2026 jammaru。建置時完整保留原授權、NOTICE 及第三方通知，位於測試擴充的 pilot-licenses。PLaMo 的模型條款另計，沒有隨附權重。
- 正式對照仍獨立使用原版擴充與既有授權設定，完全分開啟動。瀏覽器試驗不變更任何已安裝的擴充、主線或建置 10。
- 試驗限定 https://example.invalid/ 合成內容、頂層頁面和英日翻台灣繁中。移除 nativeMessaging 權限，連線政策只允許本機資產，模型後端指定 webgpu。研究程式仍使用 UI2 的 speechMode=desktop 設定作為本機模型通道，實際通訊改走同一擴充的 chrome.runtime.connect，不啟動 App 或原生主機。模型透過試驗設定頁的本機檔案欄位交付，須保持該頁開啟。這是隔離研究副本，無一般網站權限或可直接發布的模型管理介面。
- 首個有效翻譯請求才開始載入模型。事前只檢查本機 GGUF 的檔案大小和摘要，沒有先送入文章。context 預設關閉，對應這次 Sakutto 的實際設定。建置加 --context 可以使用原本讀取器已通過檢查的同頁前文。含詞庫、選取文字、缺少有效頁面識別或超過既有長度限制的請求不啟用前文。獨立請求不跨訊息併批。收到讀取器已編號的同頁短行後，交由 SDK 分組，依段落識別還原順序。行數不足、錯碼或僅有暫譯都不算完成。

## 離線核對

在本資料夾執行。第一項用替身檢查訊息和取消，第二項用實際 SDK 與固定的詞元輸出檢查四個模組。兩類測試均不觸發推論，不能代替實際品質與速度評比。

```sh
node --test transport.test.mjs sdk.test.mjs
node build.mjs /Volumes/VLWeb7/ui-proof7/extension /Volumes/VLWeb7/ui-browser8new/extension --check
```

使用 Node 24，既有 /Volumes/VLWeb471 下的 upstream、sak 和 esbuild，外接測試卷 /Volumes/VLWeb7。拿掉 --check 才會在新目錄建置，已存在的目錄不覆寫。輸入可改為同一外接測試卷上另一份待測的 UI2 讀取器。實機執行及模型摘要檢查由上層 browser8.py 負責。輸出 pilot.started、ready、requests、calls 分別記錄模型開始載入、就緒、每次請求及實際 SDK 執行的提示格式與時間。calls 記錄實際語言、前文和詞庫標記，不能單由 requests 推定某段一定進入模型。僅使用自製合成測資，試驗記錄會包含原文及譯文。
