# 語境四的重現與查核

[結果](../../validation/語境四結果.md) ｜ [固定判準](../../validation/語境四/評分規則.md) ｜ [五檔增量](../../validation/語境四/相對語境二-研究.patch)

本機研究腳本只適用原測試環境。以[網站測試環境](../README.md)的 D、W、M、TMPDIR 為準，沿用已授權模型、官方離線設定基底及已驗證的 Chromium 145。來源為語境二的 study-context 和語境三的 final，App 執行檔、依賴及原生程式均取自測試卷。沒有收錄模型、使用者資料、憑證或第三方瀏覽器設定。建置 10 不在輸入及輸出路徑。獨立驗證已交付證據可直接在網站翻譯目錄執行 `python3 -B bench/context4/verify.py`，不開模型。

## 隔離重現

封存的結果與外接卷中已存在的資料夾都不可重用為新測試的輸出。建置腳本特意檢查掛載點及空白工作目錄。完整重跑要在獨立測試卷及報告副本準備空白的 study4、validation/語境四 與原腳本要求的素材，不要清除原有工作。若使用其他掛載點須在副本更新保護條件及絕對路徑，重新計算清單，不可沿用先前評分。

1. 從[前次說明](../context3/README.md)核對 study-context、study3、web-candidate9。clone.sh 複製副本及連接既有依賴。native.py 在編譯前檢查本機標頭版本，使用系統 clang++ 和同版 Metal 動態庫。rolling.py 按固定順序使用既存的本機合成頁面輸入。依序做原生測試、build.sh 和 test.sh。build.sh 只可在全新副本跑一次。delta.py 對五檔產生統一差異，在 study-context 做 git apply --check。
2. lab.py 在相同介面及雙路排程的開發副本各跑一次 Q8 和 F16。causal.py 只整理原生與試跑資料。VL_STUDY_WEB_KV=f16 僅供研究行程使用，未設定時仍為 Q8。兩者都使用同一份 Q4_K_M 模型。研究旗標會影響該行程中的 PageMetal，沒有驗證與直播混用，請勿把它用在日常 App。這次還原原有完整啟動探測。沒有新增模型預熱或修改期限。
3. prepare.py 將材料拆成文章和評分要點。compare.py 的 freeze 核對雜湊後建立全新設定、記錄隨機順序。blind 逐一執行四個版本，每一列打亂四欄。anonymous.py 只會顯示匿名出題表與譯文。評分後執行 review.py seal，再執行 review.py reveal。解盲鍵依匿名①至④排列，v 為原雙路，b 為語境四，a 為語境三，s 為 Sakutto。每欄兩位分別為第一與第二項是否通過。自然度獨立計分。
4. timing 在原先的固定英日各九段及其餘四頁輪替三套版本。初批遭長時間停頓，interrupted.py 保留原始資料，恢復後用 rotate.sh 執行 resume.py。它確認原批次中斷，逐項比對凍結文件，在另一目錄沿用原順序重做全批。此次復測實際上在 CPU 前置等待約 24 分鐘後、仍未開始第一趟時停止等待程式，改由 observed.py 使用同一目錄和相同順序進行九趟，惟起跑 CPU 條件由 430% 改為 650%。其他負載門檻及腳本不變。若重現時沒有中斷，直接使用初批即可。watch.py 取樣只保留數字。各趟前以原等待機制檢查記憶體壓力、CPU、磁碟、其他模型和 VM。測速原始記錄與盲評獨立，不用短文盲測的順序來算速度。
5. stats.py、trace.py、gaps.py、cost.py、stability.py 整理中位數、第一個正文、命令至引擎、原生時間範圍及逐字差異。原生耗時從完成日誌的本機時間減去該次回報微秒估算起點，重疊區間只計一次，包含原生等待和 CPU 時間，無法直接分辨 GPU 佔用。view.py 產生離線 HTML，check-view.mjs 另驗證篩選與各寬度。prior-check.py 在交錯完成後只回放舊題一次，使用封存的前次要點，不重評舊成績。cold.py、diagnose.py、live-table.py 分別列出分段等待、配對差值及每趟系統負荷。ablate.py 在嚴格條件下沒有等到可執行時段，kv-background.py 在和本輪交錯相同的負載條件下使用同一套件、只改鍵值快取，另存工作資料。kv-summary.py 列出該對照。若第四個工作開始前等不到空檔，finish-kv.py 只再等這一個位置一次。沒有更動已經完成的試驗。
