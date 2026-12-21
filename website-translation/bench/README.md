# 重跑網站測試

本目錄的工具均在隔離環境使用，請勿指向日常設定檔。測試用 GitHub 原始碼為 [Sakutto v1.15.2](https://github.com/jammaru/sakutto/tree/f7ee8bc6d0f6d61a779ec4033042a9d3ad2ea141)，MIT，© 2026 jammaru。對照採 [官方發行包](https://github.com/jammaru/sakutto/releases/tag/v1.15.2)。[原作者測試說明](https://github.com/jammaru/sakutto/blob/f7ee8bc6d0f6d61a779ec4033042a9d3ad2ea141/bench/README.md) 說明如何在瀏覽器載入頁面。本次採用其中的 long-article.html 及自建測試頁，另外計算每一段的完成時間。

## 本機路徑

在「網站翻譯」資料夾執行下列命令。Apple Silicon 版 macOS，Node 24，Chromium 145，Playwright 1.58.2。測試工作卷在外接碟的 `/Volumes/Crucial X6/VL471-Web-Dec19/web.sparsebundle`，掛載點 `/Volumes/VLWeb471`。舊設定檔與模型未放入 ZIP。請另取測試名稱，以免改寫報告。

```sh
export D="$PWD"
export W=/Volumes/VLWeb471
export M="$HOME/Library/Application Support/live-translate/models/gguf/plamo-3-translate-0.8b-Q4_K_M.gguf"
export TMPDIR="$W/tmp"
bash bench/run.sh new-S sak speed
bash bench/run.sh new-V vl speed
SHOTS=1 bash bench/run.sh new-all vl all
INTERACTIONS=1 bash bench/run.sh new-input vl extras
VL_APP_BIN="$D/../VocaLume-4.7.1/4.7.1 字幕修訂版/VocaLume.app/Contents/MacOS/VocaLume" bash bench/run.sh new-caption vl compat
bash bench/lanes.sh new-lanes
```

完整交錯組可執行 `bash bench/repeat.sh S11 V11 S12 V12` 及 `bash bench/final-pairs.sh S13 V13`，接著執行 `python3 bench/stats.py 11 12 13` 和 `python3 bench/audit.py 11 12 13`。後者還會以既存 S3、V3、V-ui 量測檔檢查回歸。final-pairs.sh 在完成所有速度測量後，接續版面、跨段選取、保留集及互動測試。每次建立全新的使用者目錄，S 組從完成模型匯入且未翻譯過內文的設定檔以 APFS 複製。每輪內同頁還原後立即重譯算快取。S1、V1、S3、V3 這四個保留名稱會開啟額外版面測試，與一般 speed 模式分開檢視。S3 在 1140 像素沿用前一頁切換後的取代模式，兩種模式都取樣，依 JSON 的 state.display 識別。

`bench/run.mjs` 使用原 App、擴充功能、NativeClient 和原生主機，在隔離的 HOME 啟動 Electron，先驗證 app.isPackaged、版本與 userData。以 Playwright 轉接原生埠，約每 5 毫秒輪詢，測試不用安裝原生通訊主機。瀏覽器封鎖外部名稱解析，僅由測試程式回應 example.invalid。S 組以原套件的 content script 和命令進入，V 組使用現有頁面讀取器。沒有自製推論結果進入時間或準確度統計。單獨的 `bash bench/power.sh` 用真實 Chromium 及模擬的 App 狀態測試關閉、重開和復原，寫入 power.json。它不計入速度與語意評分。

## 重建隔離環境

若已掛載本機工作卷，可重用其中的 officialBase 和套件，無需再同意授權。另建時請用全新且可寫入的 APFS 工作目錄設定 W，並將 TMPDIR 和 npm 快取移到該卷。套件路徑不可中途改名，Chromium 的未封裝套件 ID 取決於所在位置。

```sh
mkdir -p "$W/tmp" "$W/npm"
cp bench/package*.json "$W/"
ln -s "$D/bench" "$W/bench"
cd "$W"
npm_config_cache="$W/npm" npm ci --ignore-scripts --no-audit --no-fund
git clone --depth 1 --branch v1.15.2 https://github.com/jammaru/sakutto.git upstream
git -C upstream rev-parse HEAD
curl -fL https://github.com/jammaru/sakutto/releases/download/v1.15.2/sakutto-1.15.2-chrome.zip -o sak.zip
echo "e6f6a093efc35aba6ee12eb6f4df0faa0dc508c83999f3a52581f46aeddc37ae  sak.zip" | shasum -a 256 -c -
unzip -q sak.zip -d sak
shasum -a 256 "$M"
```

如尚未安裝 Chromium，在外接碟設置 PLAYWRIGHT_BROWSERS_PATH，再使用鎖定版本的 Playwright 安裝 Chromium，重跑時維持同一環境變數。確認 sak/manifest.json 直接位於該路徑。setup.mjs 只適用於已取得使用者明確授權的隔離測試，會按下官方介面的 PLaMo 同意按鈕。請先閱讀 [PLaMo Community License](https://plamo.preferredai.jp/info/plamo-community-license-en)。授權者才可在該卷以 `PLAMO_AUTH=isolated node --preserve-symlinks-main bench/setup.mjs` 匯入已安裝的 GGUF。它將上游同版匯入器臨時載入設定頁，透過 OPFS 儲存和核驗檔案。接著以 `node --preserve-symlinks-main bench/grant.mjs` 僅授予合成測試網址 https://example.invalid/*。實測另啟程序使用未改動的正式包。

## 來源和打包

`source` 保留既有 4.7.1 工作樹的未提交變更。差異檔以原交付的 `VocaLume-4.7.1/source` 為起點。請在另建副本使用 `git apply --check`，再套用。可直接用現有網站翻譯副本執行下列步驟。打包腳本會重建本站 ZIP 和差異檔，並以原資料夾作唯讀核驗。

```sh
cd "$D"
(cd source && node --test --test-concurrency=1 extension/tests/*.test.mjs)
shasum -a 256 -c validation/holdout-before.txt
bash bench/stage.sh
python3 bench/package.py
python3 bench/sums.py
shasum -a 256 -c SHA256SUMS.txt
```

多序列實驗只載入本機模型和專案的 plamo-3-prompt.ts，使用 node-llama-cpp 3.22.3。新的工作卷需要本次 V1.json 中的原文欄位。每個序列分別建立 LlamaCompletion，依序測 1、2、4、4、2、1 路，記錄每句原文、輸出、完成毫秒、程序 RSS 和取消測試。這不包含桌面排程、原生埠或 DOM。

## 正式資料與額外實驗

本次正式速度資料可用下列命令重新計算，保留集輸出直接來自 S3 和 V3，另以第 6 輪複驗。第 6 輪加入跨段選取，另用 S-across 讀取原位未改寫時的浮窗。沒有使用這些額外項目縮短或取代正式頁面的計時。

```sh
python3 bench/stats.py 4 5 6
python3 bench/report.py 4 5 6
python3 bench/cost.py V1 V2 V3 V4 V5 V6
python3 bench/audit.py 4 5 6 7
python3 bench/recheck.py
node bench/new-sheet.mjs
python3 bench/quality.py
bash bench/run.sh extra-across sak across
```

WebGPU 原型另以同樣的模型和測試頁執行。測試腳本只會在 W/tmp 的新資料夾建立原型，檢查本機模型與既有官方包內引擎資產的雜湊、核對原始碼 commit 和套件版本，使用該版本的核心及 runtime，另存其授權告知。讀取本機模型會用測試限定的檔案選擇器。瀏覽器端以專用實驗頁持有引擎，讓擴充功能的 NativeClient 透過測試埠呼叫它，無原生 App。擴充功能的選取、呈現、翻譯驗證、快取與分段維持不變。保留交付版的權限和來源目錄。這個實驗埠不能當成桌面狀態或取消協議的產品實作，也沒有納入 ZIP。

```sh
PILOT_AUDIT=1 PILOT_SLOTS=6 bash bench/pilot.sh new-pilot speed
```

## 位置、匿名和增量複驗

- 先前跨段測試的 V6 原始紀錄保留還原失敗。修正後用 `bash bench/run.sh new-across vl across`，以及同名不同代號的 sak 組，檢查前後節點與跨段結果。這個模式接著翻譯 [12 句新題](fresh.mjs)，定稿檔案可用 `shasum -a 256 -c validation/fresh-before.txt` 核對。兩組都先跑完才檢視輸出。
- 在 W 工作卷執行 `node --preserve-symlinks-main bench/selection-race.mjs`，環境變數 D 指向網站翻譯目錄、TMPDIR 指向外接卷的 tmp。它重放 V6 兩次原生回覆，刻意延後第二句，檢查還原、關閉、網站作者更新及兩句完成。這項只評估 DOM 行為。
- 若有另一位評分者準備好的 28 句手寫題，輸入應使用純 JSON，ja、en、ko、es 四個陣列依序包含 12、12、2、2 個字串。請勿放入姓名以外的真實個資、網址、評分點或標準譯文。在全新測試副本內執行 `bash bench/blind.sh "/完整路徑/inputs.json"`。兩套擴充各開四個本機頁面，每句一段，每句逐一隨機分配 ① 和 ②。評分者先只閱讀 validation/匿名評分.tsv，保留的對照表和完整原始輸出存放於 W/tmp/anonymous-*，評分定稿後才解開。這個程序不會覆寫已有的匿名表。
- 增量檔只供已經合併網站前版的工作樹。bench/delta.py 使用本次工作卷留存的早期副本。如果從既有 4.7.1 開始，直接使用根目錄的網站翻譯-4.7.1.patch 即可。

## 首屏及直接解碼

第 7 組只有 VocaLume 套用首屏排程增量及新圖說語境。以 `python3 bench/viewport.py S4 V4 S5 V5 S6 V6 S7 V7` 復原送出順序、可見性與共用內容。首屏內共用的原文可能對應多個 DOM 節點。S 組無法從外部取得引擎每個段落開始執行的時間，故保留首變及完成時間。

直接解碼實驗搭配同層直播進階版 App。執行 `bash bench/direct.sh D9 >validation/D9.log 2>&1`，再執行 `python3 bench/compare-direct.py D9`。這模式先後檢查 App 的 Info.plist、執行檔、app.asar 和 plamo-metal 之雜湊，使用一般速測流程，再依原本的分頁和語言順序重放保留集 22 句、已解盲的 28 句和補充 12 句。重放只比較輸出，不當成新評比。另行紀錄 decoder=direct，若中途退回標準 Metal，檢查程式將拒絕把這份輸出當成全程直接解碼。


## 免啟動模型的核對

在網站翻譯目錄下，`shasum -a 256 -c SHA256SUMS.txt` 可驗證根目錄說明及差異檔、source/extension、release、bench 與 validation 的一般檔案。完整工作樹其餘未改動的專案、.git、外接測試設定檔不在清單中。`python3 bench/verify.py` 另檢查 ZIP、版本和相對連結。以下重建命令會寫回衍生表格，可在本機測試副本執行。

- `python3 bench/score.py` 只讀已保留的原始評分、輸入、原始兩套輸出及對照鍵，核對測前雜湊、原始匿名檔和 101 點校驗值，重建 [盲測統計](../validation/盲測結果.md)、匿名全表及解盲全表。逐題語意分為兩欄，避免試算表將首個 0 去掉。原始檔與匿名鍵保存在 validation/blind，無須重新執行 blind.sh 或 unblind.py。
- `python3 bench/geometry.py` 核對第 3、6 輪的 16 個版面，含原始位置、同列與跨列、裁切邊界、對應和還原。`python3 bench/audit.py 4 5 6 7` 另外核對實測模式、選取、同文、頁面完成及已知的外部連線紀錄。
- 已解盲題目不能再當作新的盲測。若換引擎後文字有異，按原題列差異並另以未曾出現的題目評閱。

## 12 月 20 日的合併版

[合併版雜湊及測試路徑](../validation/pack8.json) 記錄原封 ZIP 在獨立測試卷上的解壓位置。位置不存在時，可在外接碟另建測試副本，指定 VL_EXTENSION，先用 verify-pack8.py 核對。下列命令依序核對既存資料，未重新抽取匿名鍵。交錯測試使用原包的 NativeClient 和本機原生主機，未將模型檔寫入擴充。

```sh
python3 bench/verify-pack8.py
python3 bench/audit.py 4 5 6 7 9 10 11
python3 bench/report.py 9 10 11
python3 bench/direct-results.py V11
python3 bench/compare-direct.py V11
python3 bench/distribution.py V9 V10 V11
python3 bench/position.py 11
python3 bench/line-break.py
python3 bench/name-score.py
python3 bench/verify.py
```

另跑新一組，可用 OUT 指定外接碟空白資料夾，QUIET_FIRST=1 bash bench/metal-pairs.sh S21 V21 S22 V22 S23 V23。先確定同機沒有其他模型作業和 VM。第 11 輪才會另外執行 62 句和實際排版。開啟 VL_REPLAY_SET、PILOT_AUDIT、VL_REAL_LAYOUT 和 SHOTS，指定 BLIND_INPUT 為本目錄的 blind-input.json 可在新的 speed 測試用同樣組合。第 11 輪含標記以外的額外測項，輸出計時依各頁命令起算。

已完成的 14 句評分使用 names.sh，程式拒絕覆寫已有匿名表。採一題一獨立隨機位元。評分凍結後才保存對照，name-score.py 驗證輸入、完整輸出、原始評分與映射一致。之後同題重跑都屬回歸。新 App 可用 VL_APP_BIN 與 VL_EXTENSION 指定測試副本後，執行 bash bench/run.sh new-regression vl regression，先驗證 validation/quotation-regression-before.txt，再逐條比較新 16 句及舊 14 句。任何重測都不修改原匿名表。

原生微實驗採用 [獨立程式](metal-duo/probe.mm)。另建工作目錄，例如在 W 下新建 metal-duo-test，複製 bench/metal-duo 下的檔案。指定 B 為原交付 VocaLume-4.7.1 絕對路徑，W、D、M 和 TMPDIR 同前。W 下需已有相同的 node-llama-cpp 套件與 esbuild。進入新目錄，執行 bash prepare.sh，核對本機標頭 commit、程式版本、動態庫及模型雜湊。python3 run.py 會在負載許可時以一路、兩路、兩路、一路量測，每次新開一個獨立原生程序。輸入為 V9 的完整長頁序列與合成測例。對照輸出用 python3 summarize.py "$(cat last)" 產生。這個實驗沒有安裝到 App 或擴充功能，不能代表使用者端到端速度。

## 建置 9 和原生直連

先確認實際應用程式與 extension 在 W/web-candidate9/版本名/ 下同層，APP 名稱使用 VocaLume.app。runtime 為原始設計建置 9，duplex2、duplex3 為外接實驗副本。原型必須在基準來源副本套用對應的單一版本 patch 及獨立引號 patch。VL_PAGE_PAIR=1 建置 Mac arm64 原生 helper，並在啟動時另設 VL_PAGE_PAIR=1 才嘗試雙路。未啟用的版本仍可用原單路。測試名稱不能與舊資料相同。

```sh
VL_NATIVE=1 bash bench/page-test.sh duplex3 1 new-port port
VL_NATIVE=1 VL_FUNCTIONAL=1 bash bench/page-test.sh duplex3 1 new-stop interrupt
VL_NATIVE=1 VL_FUNCTIONAL=1 bash bench/page-test.sh runtime 0 new-control proof
VL_NATIVE=1 VL_FUNCTIONAL=1 bash bench/page-test.sh duplex3 1 new-dual proof
DUO=duplex3 QUIET_FIRST=1 AUDIT=V43 bash bench/straight.sh S41 V41 V42 S42 S43 V43
python3 bench/metal-duo/actual.py duplex3 native-replay
```

[直連方法與限制](../validation/實際原生連線.md)。直連不改寫 connectNative，不得在正式壓測前另用連線占用相同 socket。單路與雙路各自建立模型程序。actual.py 使用前一階段 metal-duo/inputs.json 中的原生輸入，依 trial-duo1.json 實際要求順序重放。原生標準版、雙路僅用序列零、雙路合併三組分開，單獨測部分取消、全部取消、詞庫和超限後重用。先前量測另用 variants.py、config-run.py，再分開用 separate.py、separate-run.py，彙整方式為 summary-config.py 加上當次日誌目錄。

## 凍結直連候選

先看[組合說明](../修訂/增量/直連候選說明.md)。以建置 9 為底，兩端都套用完整差異。在隔離副本中用原有建置相依項目與本機標頭。工作目錄為 W/web-candidate9，runtime 內有建置 9 原版 VocaLume.app 和 extension，src-base 保留源檔，桌面與擴充來源在工作目錄的 desktop-app 和 extension。複製本目錄的 pack-local.cjs 與 package-page.sh 至工作目錄。不要把沉重的暫存放在內碟。外接測試目錄須能對同卷檔案做 APFS clone。建立新名稱，勿覆蓋既有證據。下列重跑以全新工作目錄為例。

```bash
unset VL_PAGE_PAIR
bash bench/package-candidate.sh candidate
python3 bench/candidate.py
QUIET_FIRST=1 bash bench/straight.sh V52 S52 S53 V53 V54 S54
python3 bench/final-web.py 52 53 54
```

本次正式取樣編號 42 至 44，41 另列。各輪 Chromium 均實際叫用隔離的 NativeMessagingHosts 註冊。時間與 DOM 直接觀察，未用舊版轉接計時。主報告按 Apple M5 及台灣時區整理。若測試途中與其他服務重疊，使用新編號重跑整對並保留衝突原始資料。final-web.py 只接受沒偵測到衝突、相同原文、覆蓋完整、還原成功的直接連線資料。不要用這個腳本混入單路或其他版本。

```bash
VL_NATIVE=1 VL_FUNCTIONAL=1 bash bench/page-test.sh candidate auto recheck92 replay92
python3 bench/replay92.py recheck92
python3 bench/quotes-result.py recheck92
VL_NATIVE=1 VL_FUNCTIONAL=1 bash bench/page-test.sh candidate auto recheck-stop interrupt
FALLBACK_BUILD=candidate RUN_PREFIX=again bash bench/fallback.sh missing legacy caption
VL_NATIVE=1 VL_REAL_LAYOUT=1 SHOTS=1 bash bench/page-test.sh candidate auto new-geometry geometry
VL_REAL_LAYOUT=1 SHOTS=1 bash bench/run.sh new-sak sak geometry
```

首次版面紀錄用 candidate-geometry、straight-geometry。複驗另設 STABLE_LAYOUT=1，兩種模式均在狀態讀取後多等 2300 毫秒，使用 stable-vl、stable-sak。python3 bench/geometry-final.py 會核對這些紀錄。額外文章由 articles.sh 使用 ARTICLE_INPUT 對應本目錄 articles.json，輸出一次性匿名表。原有匿名表不可重新洗牌。評分定稿後再用 python3 bench/articles-score.py 重算，會檢驗輸入、匿名表、鍵、評分與真實引擎輸出。舊 62 句、14 句姓名與 16 句引文是已見重測，和兩篇陌生文章分開。

語境試驗只在 W/quality-dev 的外接獨立來源作業。步驟見[語境實驗](../validation/準確度開發實驗.md)。排版試驗採已存譯文重放，不納入速度結論。

## 三組凍結驗證

[版本、隔離範圍和分組](../validation/三組盲測準備.md)。在網站翻譯目錄與上方外接卷環境中，離線先執行下列命令。這部分不啟動模型。

```sh
shasum -a 256 -c validation/三組腳本雜湊.txt
node bench/quality/preflight.mjs
python3 bench/quality/three.py check
```

待確認桌面與 VM 釋放、記憶體及暫存空間允許，才以 `python3 bench/quality/three.py run` 單次順序測三套。各組自動分開保存私有日誌。指定輸出是 validation/三組文章盲測.tsv 與 validation/三組長文盲測.tsv。只能分兩次各自顯示匿名表。兩份均評分前不顯示個別引擎的輸出、時間、觸發次數、鍵與差分。三組輸入與腳本檢查之外不重新執行 freeze。

盲評定稿後，先執行 `shasum -a 256 -c validation/三組匿名表事前雜湊.txt` 及 `shasum -a 256 -c validation/三組評分事前雜湊.txt`。在工作副本以 `python3 -B bench/quality/reveal.py` 按已封存的兩組鍵重算，不重新排列。人工編寫的語意條件、逐行原判讀與分數分開保留，見[評分報告](../validation/三組盲評結果.md)。

## 建置 10 診斷

[實際安裝版時序](../validation/安裝副本時序.md)另列，保留原有 V42–44 與 S42–44 原始資料。以下命令在網站翻譯目錄執行。前三項可離線核對觀測器、插入的完整場景及各輪數字。指定新編號的最後一項才會啟動程式與模型。執行前先確認已授權的本機模型、相符的 App、ZIP 與獨立工作卷均可用，並等其他高負載作業釋放。不會在日常瀏覽器登錄主機。

```sh
export D="$PWD" W=/Volumes/VLWeb471 TMPDIR=/Volumes/VLWeb471/tmp
node bench/dispatch-trace.mjs
python3 -B bench/installed-trace.py check
python3 -B bench/installed-summary.py
export VL_APP_BIN="$D/../介面設計/交付/建置10/VocaLume.app/Contents/MacOS/VocaLume"
export VL_DIAG_ASAR_SHA=d44ac628283f0e147369a73782f06ed39538a5463caeca4e7eae4829dddf691a
export VL_DIAG_ZIP="$D/../介面設計/交付/建置10/VocaLume-Extension-4.7.1.zip"
export VL_DIAG_ZIP_SHA=915381ecad4c326f49cf92e73952f1ef172625186d369b9a0b30683c9049cf0b
export VL_DIAGNOSTIC=isolated
python3 -B bench/installed-trace.py 91
```

最初實測使用外接交付路徑的同一 ZIP。兩處雜湊一致。建置 10 已驗收副本的絕對路徑為允許清單唯一 App。原始檔案不改寫，重新測試時用尚未出現的兩位數編號。

## 可見前段開發試驗

[開發題](quality/nearby-dev.json)與舊盲測資料分開。先核對 `shasum -a 256 -c validation/鄰段開發/事前雜湊.txt`。以 `node bench/quality/nearby-interface.mjs` 只讀比對三份桌面 ASAR 和原生程式。以 `node bench/quality/nearby-guard.mjs` 測試實驗副本的取文邊界、背景路由和開關。以 `python3 -B bench/quality/nearby-score.py score` 核對既有開發題排列及逐段分數，不重抽。

需重建實驗時請使用全新隔離工作副本，保留原資料。預備原來的 web-candidate9/candidate、quality-dev/heading1、上游原始碼與 prepare.mjs 產生的提示和斷句模組。新副本的 W/tmp/adjacent-study 必須不存在。驗證目錄保留事前雜湊，以下步驟只適用空白結果目錄。setup、原始報告、匿名鍵與匿名輸出均防止重複產生。

```sh
python3 -B bench/quality/nearby-run.py setup
node bench/quality/nearby-guard.mjs
python3 -Bu bench/quality/nearby-run.py baseline previous heading
node bench/quality/nearby-audit.mjs
node bench/quality/nearby-interface.mjs > validation/鄰段開發/三版介面.json
node bench/quality/nearby-packaged.mjs
python3 -B bench/quality/nearby-score.py make
```

每列獨立排列。檢視開發打散.tsv 並依題目事前列出的條件寫入開發評分.json 後再執行 score。每列依序有編號、三個二位字串和說明。新跑的排列與輸出可能不同，不能照搬舊的逐欄分數。

提示核對以 [ASAR 實際函式](quality/nearby-packaged.mjs)的輸出為準。首版核對使用舊的無語境提示模組，詳見[鄰段開發報告](../validation/鄰段語境開發.md)。以 `python3 -B bench/cold-archive.py` 重算[原三對冷頁](../validation/冷頁三對.md)，不啟動 App 或瀏覽器。

[面板實機](../validation/面板實機.md)沿用安裝副本診斷的環境設定。以 `python3 -B bench/installed-trace.py panel check` 只檢查腳本。需要另外啟動一次時才指定未用過的兩位數，例如 `python3 -B bench/installed-trace.py panel 92`。原紀錄編號 11 保留。

## 最後兩篇獨立複驗

[兩篇原文](quality/final18.json)與[18 列五欄匿名表](../validation/末次複驗匿名.tsv)另存，不併入之前的任何分數。每篇一標題及九段正文，各列保留完整原文和三欄譯文，流水號從 1 到 18。使用[原匿名封包工具](quality/three.py)和[兩篇專用入口](quality/final18.py)在全新隔離環境執行。三套程式與工具先凍結，逐組只跑一次。各列的三欄排列獨立抽取，先保留原始結果、標題、各頁時間、送達記錄、鍵及雜湊。核對 `shasum -a 256 -c validation/末次複驗事前雜湊.txt` 即可，請勿重抽排列或覆寫本批。

已依[原始評分與逐行鍵解盲](../validation/末次複驗結果.md)。在工作副本執行 `python3 -B bench/quality/final18-reveal.py` 可核對封存檔及匿名欄位並重算逐段、語意、自然度、送達和版面表。此步驟不重新翻譯、不抽新排列。
