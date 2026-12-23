# VocaLume 網站翻譯第六輪

本目錄只供本機研究。完整報告在 [語境六結果](../../validation/語境六結果.md)。[離線查閱](../../validation/語境六/離線查閱.html)可依語言、前後差異或失分過濾 36 段新文章。瀏覽器端不需發出網路請求。

## 不啟動模型的驗證

在研究資料夾根目錄執行下列指令。使用 Python 3，採用標準函式庫，無需 GitHub 登入。請勿用 -O 停用斷言。

```sh
python3 -B bench/context6/verify.py
```

驗證器會比對檔案清單、版本凍結、同模型指紋、試題、匿名鍵與評分封存。從實機證據重算各段得分和九趟首段、首屏、後續、全文、低負載門檻及中位數。另核對 44 個位置的最終文字出現時刻、版位與原文還原。舊機器上的實際 App、授權、執行檔與記憶體狀態只能在原測試環境重查。

若要實際套用修補檔，在既有的外接暫存目錄建立全新子目錄。驗證器保留副本供檢查。

```sh
python3 -B bench/context6/verify.py --apply /Volumes/VLWeb471/tmp
```

研究基線與修補後原始碼.zip 內的 study5 和 study6 各提供涉及異動的完整檔案。獨立研究.patch 改 9 個程式檔，研究測試.patch 新增 2 個測試檔。兩者以第五輪研究原始碼為基準。請勿直接套用在建置 10、4.7.1 發行版、4.7.2 主線或已安裝的 App。測試計時用的 time.inc 與記錄路徑不在產品修補檔。

## 同機重現的環境

- Apple M5、16 GB、macOS arm64、Chromium 145。固定使用本機 PLaMo 3 Translate 0.8B Q4_K_M，檔名及公開權重雜湊見 lab.py 和同模型核對.json。F16 或 Q8 指推論時的 KV 快取格式。模型檔沒有改變。
- 第五輪研究分支 [research/website-translation-471-study5](https://github.com/4yuying/VocaLume/tree/c4fc0ad91e378d99fdad2a86b6c79e78bfd881dd)，保留實機卷原有的 study4/desktop-app、study4/extension、study4/.github/workflows/beta.yml、study5/choice、study5/plamo-page.mm。第五輪增量在 validation/語境五/獨立研究.patch。完整實機環境無法僅由遠端研究分支取得。
- 測試卷 /Volumes/VLWeb471 位於 Crucial X6。需要原有的 metal-duo/headers、upstream/bench/pages/long-article.html、Playwright 與 node_modules、tmp、sak.zip、sak 和只含既有測試授權的 officialBase。全部設定檔、編譯與測試暫存保留在此卷，不使用日常瀏覽器設定檔。實驗不需要金鑰、個人帳號或外部翻譯。
- Sakutto 正式組固定使用已授權的 1.15.2。實測前核對原始壓縮檔的 SHA256、解包內容以及測試設定檔內同一模型的位元組。不要為了重現而自動同意新授權。1.15.3 僅研究[網頁排程](https://github.com/jammaru/sakutto/blob/v1.15.3/src/dom/session.ts#L2281-L2395)與[獨立分段的預算](https://github.com/jammaru/sakutto/blob/v1.15.3/packages/core/src/engine/text/plan.ts#L24-L38)，沒有拿它替代正式組。提示格式參照 [PFN 模型卡](https://huggingface.co/pfnet/plamo-3-translate-0.8b-GGUF)。
- 桌面端在外接副本使用第五輪程式和封裝內既有原生依賴。建置工具讀取已安裝的 Node 相依套件，可由 VL_NODE_CACHE 指向唯讀參考目錄。Vite 工具為 7.3.8，與研究期 lock 記載的 7.3.7 有小版本差異。封裝是本機研究副本，沒有簽署或上架。編譯原生工具需要 Apple Command Line Tools。模型、專有授權、瀏覽器設定檔、完整 App 與 node_modules 均不附在交付包。

## 執行順序

請在獨立測試卷與新的資料副本中操作。所有標記檔都屬於單次實驗，勿拿來覆寫交付證據。若只想核對這次的結果，使用前述離線驗證器即可。重新做盲測時，在全新工作區先僅複製 bench/context6 的腳本、inc、harness、controls、規則、開發題和測試檔，排除 material.tsv、articles.json 與先前 validation 產物。在 validation/語境六 建立空目錄，僅帶入封存前的開發選擇.md。setup.py 只接受沒有 study6 的測試卷。已有本輪工作卷時不要重建它。

```sh
export TMPDIR=/Volumes/VLWeb471/tmp
export PYTHONDONTWRITEBYTECODE=1
cd bench/context6
python3 -B setup.py
python3 -B weight_check.py
python3 -B check-desktop.py sense
python3 -B check-desktop.py sensewide3
python3 -B pilot.py safe
python3 -B wide-study.py prepare study report
python3 -B match-study.py mixed
python3 -B select-candidate.py mixed test
python3 -B patch.py
python3 -B controls-run.py candidate
python3 -B functional.py candidate window3 v6 private layout compat interrupt scroll
python3 -B legacy.py
python3 -B functional_report.py
```

要重做排程比較，先建立對應的桌面控制組，見 desktop.py、arm-study.py、wide-study.py、matching.py、match-study.py。開發用固定文章不列入盲測。測試框架直接使用原生通訊與桌面程式，不會把 API 模擬器的結果算成正式應用成績。更換版本或路徑後應建新的結果集，不可沿用舊封存、匿名鍵或評分檔。

```sh
python3 -B trial.py freeze
# 封存後才提供 material.tsv。每行依序為語言、標題、正文、要點一、要點二。
python3 -B trial.py prepare
python3 -B trial.py collect
# 評審此時只能拿到匿名逐句.tsv。依 rules.md 完成全體匿名評分.tsv。
python3 -B trial.py seal
python3 -B trial.py reveal
python3 -B trial.py speed
python3 -B formal.py
python3 -B blind_status.py
python3 -B functional.py base base prev layout
python3 -B functional.py sak base sak layout
python3 -B layout.py 正式 第五輪:check-prev-layout 第六輪:check-v6-layout 'Sakutto 1.15.2:check-sak-layout'
python3 -B layout_reset.py
python3 -B sensitivity.py
python3 -B viewer.py
python3 -B archive.py
```

匿名評分.tsv 有段、甲、乙、丙、盲評說明五欄。每個三位碼依序為語意一、語意二、自然度，各自 0 或 1。每段重新洗牌，相同譯文同分。正式速度頁固定且與盲題分離，所以速度可在匿名評分期間串行執行。正式比較時不要同時啟動其他推論。每輪前連續五次取樣，首尾相隔至少 20 秒。時間起點、輸出判定、排除條件與分數定義見 [rules.md](rules.md)。作業系統檔案快取沒有清除。所有試次都使用新的程序和瀏覽器設定檔。

## 檔案分工

- lab.py 管理 SHA256、資源檢查、原生通訊、完整覆蓋和結果檢查。harness 內包含固定合成頁面、逐段最終 DOM 追蹤和只記錄雜湊的通訊觀測。
- context.inc、anchor.inc、privacy_rules.py、block.inc、page_checks.py、tw.inc 生成網頁隱私、語境與繁中用字變更。sense.inc 生成桌面端詞義判斷。候選來源可直接從修補後原始碼閱讀，不需手動拼接。
- native.py、wide.py、wide_ts.py、time.inc 負責原生隔離、容量協商和測試計時。direct.py、decoder-bench.py 與 decoder_report.py 是合成開發題解碼診斷，不屬於正式網頁時間。執行九種設定前先用 native.py 建出 timing、flat、async、batch128、batch256、packed、splitkv、three、four 九組。
- controls/fitness.mjs 檢驗隱私、動態內容、輸入框、詞庫、跨頁中斷及快速捲動。layout.py 使用字形範圍，區分同列並排和真實重疊。
- trial.py 負責版本、題目、匿名鍵、評分四次封存及交錯順序。seal 之後才可 reveal。formal.py 計算實機各趟、干擾、分段和慢例。verify.py 完全離線重算。

## 追加檢查和重現後測

layout_reset.py 僅改動測試端發出的模式切換指令。Sakutto 的切換會留給下一頁，每次記錄替換結果後再切回雙語並讀回核對。過去那趟 390 px 由替換模式起跑的檔案保留在「正式版位」表。正式判讀請用「同模式版位」表。sensitivity.py 額外依第一輪順序測一次，沒有替換原定三輪。原評分檔不隨追加實驗更新。

詞界後測要在正式候選已建立且完全封存、首次盲評已解盲之後進行。需保留 desktop-sensewide3 研究建置目錄及依賴。lexical2.py 建立已淘汰的擴充單側實驗，僅供重現失敗。lexical3.py 建置兩端一致的後測程式，不改原本兩組。以下指令在 bench/context6 內執行，所有可變設定檔和暫存均放在外接卷。

```sh
python3 -B english_probe.py
python3 -B lexical2.py
node --test lexical2.test.mjs
python3 -B post_case.py
python3 -B lexical3.py
node --test lexical3.test.mjs
python3 -B controls-run.py lexicalc
python3 -B follow_lab.py dev controls
python3 -B lexical_report.py
```

先核對正式候選、兩端新程式的執行檔與所有輸入材料，再於後測資料夾放入全新試題。獨立盲測使用 [confirm.md](confirm.md) 及 rules.md 評分。不應把交付資料中已知身份的譯文重新當成盲測。若只是需要重算原有證據，使用 verify.py 即可。

```sh
python3 -B confirm.py freeze
# 在 validation/語境六/詞界後測/獨立盲測/ 建立題目.tsv，每列五欄，不含標頭
python3 -B confirm.py questions
python3 -B external_round.py collect
# 只閱讀匿名逐句.tsv，按相同格式建立匿名評分.tsv
python3 -B confirm.py seal
python3 -B confirm.py reveal
python3 -B external_round.py controls
python3 -B lexical_report.py
python3 -B viewer.py
python3 -B archive.py
python3 -B verify.py --apply /Volumes/VLWeb471/tmp
```

儲存空間有限的這台實機在部分後測使用環境變數 VL_EXTRA_ONLY=1，僅適用已啟動過的相同執行檔、外接卷上的設定檔與非測速任務。額外檢查見 extra_room.py。取樣要求無競爭推論、記憶體壓力正常、無新換出、可用交換空間至少 900 MiB、系統記憶體可用比例至少 55%、可用與檔案快取合計至少 4,300 MiB、CPU 合計低於 360%、內碟保留至少 200 MiB、外接研究卷保留超過 3,500 MiB。這些為本次實驗的開跑檢查，無法保證作業系統或其他程式之後的用量。主試驗原有門檻與計時資料不變。日常重現請準備有充分空間的環境。

本次第二批盲評在任何譯文產生前，因內碟空間改用 external_round.py。候選封存、問題、取樣順序、身份洗牌、評分與正式測速都不重設。新增的 [外接執行紀錄](../../validation/語境六/詞界後測/獨立盲測/外接執行紀錄.json) 綁定執行器與先前兩份封存檔。可寫的 HOME、CFFIXED_USER_HOME、快取、臨時目錄與設定檔各使用外接卷的新目錄。只在測試家目錄連結原本的 GGUF，沿用系統已安裝的瀏覽器執行檔。測速仍只取原主試驗的九趟。額外前置檢查、每趟完整原始資料與實際資源樣本一併保存。試次未啟動就不會填入結果。

離線查閱的測試指令如下。測試頁攔截在本機，沒有外部圖片或字型。

```sh
cp -n check-viewer.mjs /Volumes/VLWeb471/study6/
node /Volumes/VLWeb471/study6/check-viewer.mjs ../../validation/語境六/離線查閱.html
node /Volumes/VLWeb471/study6/check-viewer.mjs ../../validation/語境六/詞界後測/獨立盲測/離線查閱.html
```

archive.py 只彙整允許的合成資料、計時及封存檔。unit_summary.py 是本次測試環境的日誌摘要器，包含幾個刻意保留的失敗紀錄，獨立新實驗不需要複製這些舊日誌。deliver.py 在外接卷重新打包、解壓並且用獨立副本驗證。預設不寫到原交付位置。需要在全新專案副本產生本機壓縮檔時才使用 --deliver。它會拒絕覆寫與本次內容不同的舊成品。

## 單路回退的開發測試

這項修正接在詞界後測之後，沒有重跑或改寫盲評。交付檔內可直接執行 `python3 -B verify.py`。加上 `--apply /Volumes/VLWeb471/tmp` 會在外接卷建立獨立副本，逐檔核對補丁。要重新收集資料，請在已配置上述實機測試環境的新副本依序執行以下指令。

```sh
python3 -B fallback.py
python3 -B fallback_run.py
python3 -B archive.py
python3 -B fallback_checks.py --write --apply /Volumes/VLWeb471/tmp
python3 -B verify.py --apply /Volumes/VLWeb471/tmp
```

本次保留第一次把雙路斷言用在單路的失敗檔 `devlex-fallback-interrupt-v0`。正式檢查各自要求雙路有配對、單路無配對。離線驗證器按本次試次編號、原始紀錄和逐句結果核對。新實驗若沒有原先的失敗，請在獨立副本按實際試次整理對照，保留原始交付資料。
