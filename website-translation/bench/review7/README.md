# VocaLume 網站翻譯第七輪 · 離線研究包

[完整報告](validation/語境七結果.md)　[逐段查閱](validation/語境七/maple/逐段查閱.html)　[逐句 TSV](validation/語境七/maple/逐句對照.tsv)　[原始測次](validation/語境七/maple/全部測次.tsv)　[最小修補](validation/語境七/maple/單獨修補.patch)

研究版獨立於預覽安裝包和正式版。本包只包含程式、修補、合成實驗材料與結果。沒有個人設定檔、模型、瀏覽器、登入資料、私有授權紀錄或安裝檔。閱讀 HTML 不需網路，測試原文、譯文和分數都在單一檔案裡。下列路徑相對於 ZIP 解壓後的根目錄。

## 只核對結果

Python 3.9 以上，不需安裝第三方套件。請保留原本的檔名、編碼和換行，勿用 Python 的最佳化模式。所有寫入結果的腳本會先檢查已有檔案，內容不同即中止。以下命令在解壓的副本中執行。

```sh
P="validation/語境七/maple"
T=bench/review7
shasum -a 256 -c SHA256SUMS.txt
python3 -B "$T/checks.py" "$P"
python3 -B "$T/replay.py" "$P"
python3 -B "$T/paired.py" "$P"
python3 -B "$T/diagnose.py" "$P"
python3 -B "$T/queueing.py" "$P"
python3 -B "$T/functionality.py" "$P"
python3 -B "$T/reader.py" "$P"
```

- checks 核對封存先後、每段代號、重複譯文同分、三組各 36 段的結果、各次速度和 16 次長頁所有位置。
- replay 從本地合成頁面紀錄重看最後一次 DOM 變更、完稿、各段原文、初始可見範圍、測前和執行中負載、App 即時樣式、擴充三個檔案及真實原生通訊。對照組另核對 WebGPU。測試方法已封存的檔案在 bench/verified7 和 bench/context7。
- paired 分開統計語意與自然度、各篇得分、同一段的勝負和每趟時間差。逐趟差的中位數與兩組中位數相減有可能不同。
- diagnose 分解原生時間，queueing 只在同一頁能唯一對應送出與入模兩邊的原文和前文摘要時比較時間。等待涵蓋原生通訊及排隊，與其他段落的推論可能重疊。顯示位置從 1 起算，同文共用一次請求時列出所有位置。
- functionality 只重讀本次功能紀錄。功能通過不表示其耗時符合正式測速條件。前次受干擾的 spring 紀錄留於先行測次，不能合併計分。

## 核對程式

Git 核對指令額外需要一個已存在的離線 VocaLume 副本和獨立的暫存目錄。此處指定的原倉庫只供讀取，暫存索引及物件保留在新建子目錄。網站修補針對 UI2，沒有單獨改版號。不要把重疊的修補重複套用，也不要直接套到 4.7.1、建置 10、現用 App 或公開主線。

```sh
TMPDIR=/Volumes/VLWeb7/tmp
export TMPDIR
python3 -B "$T/checks.py" "$P" --apply
python3 -B "$T/verify_tree.py" "$P" /path/to/repository "$TMPDIR"
```

以 93de04335ad0f0af5f3fa42a8c5ced59ccf99d4b 為起點。UI2/full.patch 重建介面預覽樹 b760ae2584d38666db55820c0f366a563907d9de。從這裡套用單獨修補即可取得網站候選。若需先看對照組，依序套用對照修補及第六至七輪修補，應得到同一棵樹。三組變動檔案的原始內容都在原始碼資料夾，可逐位元組核對。計時和故障注入不會混入交付修補。

## 完整實機重跑的需求

使用本案已有的隔離測試環境。測試卷、舊實驗、合法模型與授權設定檔由重跑者自行保有。僅重算本包的結果不需這些資源。

1. 同一台 M5 16 GB Mac，Chromium 145、Playwright、Node 24、Electron 44、Xcode 編譯工具與鎖定的專案套件。外接測試卷 /Volumes/VLWeb7，先前環境 /Volumes/VLWeb471 唯讀。瀏覽器、暫存和應用程式副本都指向外接測試卷。
2. 保留既有的 Sakutto 1.15.2 原封 ZIP、解開的 sak 目錄、合成頁測試用的 officialBase 和 PLaMo 3 Translate 0.8B Q4_K_M 共 573,126,848 位元組。同模型核對.json 記錄兩套環境的摘要。測試網址只有本機攔截的 example.invalid。不要帶入日常瀏覽器設定、真實文章或個人資料。
3. 在 VLWeb7/ui2/work 放置已完成相依套件連結與建置的 UI2 樹，在 ui2/previews/arm-B 備妥對應 Apple Silicon 桌面預覽。先前研究環境有原生解碼器標頭、Metal 函式庫與隔離測試快取。snapshot.py 直接從附帶的變更內容重建兩版，免重新選擇開發條件。project 核對工作樹，build 只供具備原生組建環境的獨立副本使用。
4. 重播原始加速條件時，新建置分別使用 ui-snapshot-control 和 ui-snapshot-study。已驗證卷的正式實驗目錄為 ui-proof6 和 ui-proof7。兩者用相同 UI2 版本，對照的「第六輪」是同機移植組。原第六輪保留作歷史數據。不可將新程式冒充先前凍結的執行檔，重編後應使用新的封存與新代號。

```sh
python3 -B "$T/snapshot.py" "$P" verify /Volumes/VLWeb7/ui2/work
python3 -B "$T/snapshot.py" "$P" project
```

既有卷的重測入口在 bench/context7/trial7.py 和 bench/review7/admit.py。另取全新代號，先以 admit.py 的 prepare 和 freeze 封存相同候選。再另作四篇文章，每篇九段，兩個語意要點先寫在新文章.tsv。下列命令只供新的隔離副本使用，不要重寫本次封存。

```sh
Q=bench/context7
N=newstudy
python3 -B "$T/admit.py" "$N" prepare
python3 -B "$T/admit.py" "$N" freeze
# 此時才建立新文章，格式沿用新文章.tsv
python3 -B "$Q/trial7.py" "$N" material
python3 -B "$T/admit.py" "$N" blind
python3 -B "$Q/trial7.py" "$N" hide
# 僅閱讀匿名逐段.tsv，填好匿名評分.tsv，封存後才能查看版本
python3 -B "$Q/trial7.py" "$N" seal
python3 -B "$Q/trial7.py" "$N" reveal
python3 -B "$Q/evidence.py" "$N" context
python3 -B "$T/admit.py" "$N" speed
python3 -B "$Q/evidence.py" "$N" speed attempts
```

新副本需要 spring 的候選來源檔。本包已保留 spring，供 prepare 指令讀取。不要複製評分或解盲表到新代號。

功能測試用 coverage7.py 的 private、compat、scroll、interrupt、layout、sak、baseline、mixed、solo。另以 privacy.py 檢查每一種狀況在新請求時的實際前文，以 geometry.py 確認對照每個分頁都從雙語開始。冷啟動逾時試驗用 functional7.py 和獨立故障副本，測量時間不能列入正式速度比較。若要評估新的翻譯策略，須先完成獨立開發題再重新封存，不能沿用這次盲測作新策略的正式評分。
