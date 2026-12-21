# 語境五的本機驗證

這份工作只在網站翻譯與外接測試卷進行。對照用語境四快照，沒有改建置 10。研究程式和原始資料供複核，不要覆蓋日常擴充或以修改過的原生檔案替換已安裝的 App。

## 不啟動模型的複核

從網站翻譯資料夾執行 `python3 -B bench/context5/verify.py`，核對事前雜湊、原始盲評、三十六個亂序鍵、分數、還原、交錯測速表與連結。可直接開啟[離線查閱](../../validation/語境五/實測查閱.html)切換篇目、語意或可讀性差異、首段與整頁時間。[主報告](../../validation/語境五結果.md)列出限制。

## 實驗版本

- [拆分腳本](separate.py)固定其餘條件，八個組合分別切換 F16 推論快取、日文 24 至 59 字短段是否可同時推論、英文前文是否能附同篇標題。配對不會把兩段合成同一段提示。Q4_K_M 模型權重不變。每個組合只做一次，所以不從單格推斷普遍因果。
- [原生比較](probe.py)使用原有模型提示與同一套動態庫。每輪 21 對長文、8 對特殊排程、24 對開發內容及兩次單路。比較正序原碼與新碼、反序新碼與原碼，另做取消與恢復。[原生改法](replay.inc)只把已確認的同一序列前綴分組送回，另一條序列暫停，最後一個 token 仍單獨算，沒有更改門檻、抽樣或互用譯文。
- [研究改動](../../validation/語境五/獨立研究.patch)相對外接測試卷的 study4 原始碼。語境四及五的研究 App 都需要測試環境變數 VL_STUDY_WEB_KV=f16 才會用 F16。這不是給日常版本的環境設定。研究檔的原生編譯使用外接卷動態庫路徑，不能當作可攜的發行物。
- [網頁改動](choice.py)保留第一個可見正文直接送出、英文上一段或最後完整句，停止附加標題。日文只考慮有限句首回指，排除特定時間、稱謂等風險標記。原有規則仍檢查同篇相鄰原文、可見性、原文未變、設定、個人詞庫、方向、文件與取消。片段只允許走桌面端，沒有更改選取、字幕及雲端請求。新加的[虛詞整理](prose.inc)僅在一般正文的完整本機中譯結果後套用，保留快取原值。規則不能辨認全部專名，遮罩亦可能錯失一般名詞。
- [交錯與盲測](compare.py)沿用前輪已驗證的離線 Chromium、原生通訊與 DOM 完稿觀測。四組匿名同文保留四欄，對每段獨立洗牌。交錯另用固定頁，三套輪轉，每趟一個新設定檔。正式 Sakutto 使用原版 WebGPU，VocaLume 使用桌面 Metal，兩端同款本機 PLaMo 3 0.8B Q4_K_M。無以快取或暫譯替代首次完整結果。
- [前端測試](test.sh)從語境四完整測試樹另製副本，測試前比對有改動的兩份 JS 與受測擴充相同。第一輪有一個測試預期錯誤，因為「模様」也含保護的「様」，修正測試以確認保守略過，沒有放寬產品判斷。

## 操作次序

以下為重現紀錄。重跑需要同一套本機模型、既有授權、外接 APFS 測試卷、Sakutto 原套件、Playwright Chromium、同一版四組快照及其對應原始碼與工具。須在獨立新目錄改用新的 study5 與 validation 輸出路徑，保留舊資料。腳本有防覆寫、確認外接路徑及既有雜湊的檢查。不能直接在已封存的輸出目錄重新建立測試。

1. 設定 D 為網站翻譯資料夾，W 為 /Volumes/VLWeb471，M 為本機 GGUF 完整路徑，TMPDIR 為外接卷 tmp。設定 PYTHONDONTWRITEBYTECODE=1。建立 study5 的 home、logs 及獨立驗證資料夾。用 bash 執行 clone.sh。watch.py 和 watchrun.py 僅記錄數字，前者供拆分、後者供其後測量。
2. 依序執行 separate.py、effects.py。以 Node 執行 jobs.mjs，將標準輸出放入 study5/probe-data.json。接著執行 probe.sh、develop.py。在沒有其他測試執行時，repeat.py 補跑第一次有記憶體警告的配置，pressure.py 和 factors-cost.py 保留所有記錄。
3. 執行 choice.py quick、bash test.sh。完成新材料和事先評分規則後執行 prepare.py、compare.py freeze。核對封存後才執行 compare.py blind timing。不要開啟原始結果或鍵。僅用 anonymous.py 1 36 閱讀匿名結果並完成 盲評.tsv。依序執行 review.py seal 及 review.py reveal。
4. 執行 stats.py、trace.py、gaps.py、diagnose.py、stability.py、cost.py、live-table.py、view.py 和 node check-view.mjs。最後一次只在離線、全新設定的瀏覽器檢查本機表格及篩選。所有原始試驗保留，補測不回填舊分數。

第一輪交錯的第二個測次在瀏覽器設定讀取時無回應。保留[當時的啟動資料](../../validation/語境五/啟動中斷/)，未產生任何頁面時間。後續以 resume.py 核對凍結順序，另開新設定接續。首個已完成測次的檔案逐位元沿用。coverage.py 依解盲結果產生語意和自然度得失，phases.py 由工作器紀錄計算冷頁分段時間。實際的測試腳本準備包含開啟隔離目錄、App 和瀏覽器，與日常點擊的等待分列。

第三輪因記憶體警告，另用 quiet-watch.py 與 quiet.py run 補跑三套同順序，quiet.py report 產出不替換主表的敏感度比較。audit.py 逐項核對頁內編號、原文指紋、顯示時是否改變原文、還原及裁切。檢視研究版的 `app.asar` 與 `plamo-page` 等檔案指紋請查看[封存清單](../../validation/語境五/凍結.json)。
