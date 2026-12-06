# VocaLume iPhone 原生測試版

「即時字幕」使用 Haas-ja Q4_K（約 352 MB）辨識日文，並用 PLaMo 3 Translate 0.8B Q4_K_M（約 573 MB）翻譯。「文字翻譯」只載入 PLaMo。兩個引擎在 App 內執行，麥克風音訊與文字都留在手機上。模型首次從各自的來源下載，驗證後保存在 App 裡。網頁版保存的權重位於瀏覽器的儲存空間，原生 App 會另外下載一份。

## 安裝到 iPhone

1. 在 Mac 安裝完整的 Xcode 26 和其中的 iOS 平台支援，並安裝 CMake 3.24 或以上。若 Xcode 尚未選為開發工具，在 Xcode 的 Settings → Locations 選擇其 Command Line Tools。
2. 從專案根目錄執行 `iphone-app/scripts/prepare-native.sh`。PLaMo 建置使用桌面端 `node-llama-cpp` 3.22.3 隨附的 `llama/gitRelease.bundle`。若它放在別處，可透過 `VOCALUME_LLAMA_BUNDLE` 指定。首次安裝原生相依項目需要網路。
3. 開啟 `iphone-app/VocaLume.xcodeproj`，在 Signing & Capabilities 選擇自己的 Team，選擇已配對的 iPhone 並按 Run。iPhone 需要允許開發者模式。這個流程只裝到測試手機。

## 驗證手機上的兩個模型

在 App 選「即時字幕」→「開始收音」，依畫面等兩個模型就緒並允許麥克風。可以用另一台裝置播放日文直播，或直接說日文。App 會同時顯示日文原文與譯文，並記錄辨識與翻譯時間。停止收音或切到背景會釋放推論資源，下載好的模型會保留。

`scripts/smoke-native.swift` 可在 Mac 驗證同一程序保留兩個模型時的辨識與翻譯。以 `swiftc -O` 編譯它及 `VocaLume/HaasInference.swift`、`VocaLume/NativePLaMo.swift`，透過 `-F` 與 `-Xlinker -rpath -Xlinker` 指定兩個框架各自的目錄。執行時依序傳入 Haas-ja GGUF、PLaMo GGUF、16 kHz 單聲道 WAV。iPhone 的穩定性、速度和記憶體須在實機量測。
