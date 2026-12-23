# 交接：VocaLume 網站翻譯研究，第十二輪

2026-12-23，LOCAL 要求暫停並交接。我的測試程序都已停止。**第十二輪正式測速一趟都沒有跑，目前沒有已驗收的新版。**

## 目標

LOCAL 的要求：英文和日文翻成台灣繁中，準確度追平或超越 Sakutto 1.15.2，速度也更快。Sakutto 的 MIT 程式碼可以直接移植，保留授權和來源標示。原有功能、隱私保護和速度優勢不能退步。

## 現況

|版本|建置|狀態|
|---|---|---|
|C|`ui-e8-named-c`|第十輪正式選出，盲測品質和正式測速都完成|
|F|`ui-e8-fast-c`|第十一輪淘汰，見[結果](../語境十一/結果.md)|
|quick-c|`ui-e8-quick-c`|F 加上專屬著色器快取。原始碼測試、八項功能、四組隱私、盲測文章重放都通過，沒有正式測速|
|**words-c**|`ui-e8-words-c`|quick-c 加上快速斷詞表，是目前候選。只跑過原始碼測試和兩趟試測|

第十輪品質（英文語意／英文自然／日文語意／日文自然）：C 是 28／10／34／12，Sakutto 是 28／10／32／12。每種語言只有 18 段，由同一個 AI 出題和評分，不能說 C 顯著較好。

第十輪 C 仍輸 Sakutto 的項目：啟動至首段、冷頁各欄、一般選取文字。第十一、十二輪就是在處理這些。

## 已查明的事

1. **第一次翻譯偶爾多花 4 秒以上，是在重編 GPU 著色器。** 解碼程式沒有識別碼，和其他程式共用快取，會被擠掉。quick-c 和 words-c 已加識別碼 `org.jtl.desktop.plamo-page`。quick-c 執行其他建置三輪、再等 60 秒後，不載模型的啟動仍是 0.11 至 0.15 秒。
2. **模型載入的大半時間在建斷詞表。** words-c 改用自己的斷詞表（規則照 llama.cpp，MIT）。1,237,238 次編碼、17,385,046 個 token 和原版比對，0 個不同。解碼程式啟動中位數 186 ms，舊版 993.5 ms，各 8 次交錯，當時系統偏忙。
3. **一般選取文字慢，是第一次選取才讀繁簡字典。** 已改成載入模型時先讀。試測 147 至 177 ms，第十輪 Sakutto 是 193.5，第十一輪是 211。
4. **舊測試條件對 VocaLume 不利。** 它每趟用空白設定檔和新產生的連線腳本，Sakutto 用設定好的設定檔。新測試程式改成兩邊都是「已安裝、已設定、用過」。

## 還沒解決：整頁變慢

words-c 的兩趟試測，整頁都比 quick-c 慢，而且兩趟數字接近：

|試測，ms|quick-c（條件修正後兩趟）|words-c（兩趟）|
|---|---|---|
|冷頁首段|388、438|337、272|
|`blind-three-1` 全文（英文）|899、971|1818、1771|
|`blind-three-2` 全文（日文）|815、867|1128、1101|
|長頁全文|6809、6833|8145、8209|
|一般選取|169、177|160、160|

- 直接交錯執行兩個解碼程式，各 5 次，譯文完全相同。quick-c 中位數 7887 ms，words-c 8236 ms，各次在 7352 至 9377 之間。差約 4%，小於各次的波動，沒有重現整頁的大幅變慢。
- words-c 在 App 裡送出 72 個工作，quick-c 是 66 個，分組不同。
- 當時有其他專案的 Playwright 瀏覽器測試在執行，可能佔用 GPU。**原因沒有確定**，quick-c 和 words-c 也還沒有在同一時段於 App 裡交錯比較。

## 建議接下來的步驟

1. 在系統安靜時，用 `dev12.py` 交錯跑 quick-c 和 words-c，看整頁變慢是否重現。
   - 重現：查分組為什麼不同。模型改用 `no_vocab` 載入，這是另一個可查的差異。
   - 不重現：當作干擾，保留這兩趟紀錄。
2. words-c 補跑八項功能、四組隱私、盲測文章重放。[補充紀錄](補充紀錄.md)寫明不沿用 quick-c 的結果。
3. 執行 `speed12.py seal` 封存，再跑 `f16`、`table`、`q8`、`fresh`。判定條件在[開始前紀錄](開始前紀錄.md)，G 已在補充紀錄換成 words-c。若再換候選版，要先另寫補充紀錄。
4. 匯出 words-c 的修補檔，套到發版路線重跑測試。
5. 更新[總報告](../語境十/總報告/總報告.md)的第十一、十二輪結果、重現說明、發行說明，以及各 SHA256 清單。總報告裡冷啟動原因和 Sakutto 載入時機已更正，所以 `總報告/SHA256SUMS.txt` 和 `全部檔案-SHA256.txt` 目前對不上，要重算。

## 檔案

|內容|位置|
|---|---|
|第十二輪程式|`網站翻譯/bench/context12/`|
|快速斷詞表、解碼程式、比對程式|`網站翻譯/bench/context12/words/`|
|第十二輪紀錄|`網站翻譯/validation/語境十二/`|
|quick-c 修補檔，**不含快速斷詞表**|[修補-G-疊在修補-C上.patch](修補-G-疊在修補-C上.patch)|
|第十輪交付（總報告、修補檔、分版、直播、發行說明）|`網站翻譯/validation/語境十/`|
|建置、測試程式、每趟原始紀錄|`/Volumes/VLWeb7`（剩 4.2 GB）|
|Sakutto 原始碼和已有授權的測試版|`/Volumes/VLWeb471`|
|上面兩卷的映像|`/Users/LOCAL/VocaLume-研究映像/`，沒掛載時用 `hdiutil attach`|

quick-c 修補檔接在發版路線最後（tree `ac0c4129`），測試是 App 1,760 過、2 略過，擴充 558 過、1 略過，型別 0 錯。

## 指令

```bash
export PATH=/Volumes/VLWeb7/node-bin:$PATH TMPDIR=/Volumes/VLWeb7/tmp
```

以下在 `網站翻譯/bench/context12` 執行：

```bash
python3 -B pack12w.py build ui-e8-words-c C
```

```bash
python3 -B check12w.py C 輪次名稱
```

```bash
python3 -B dev12.py 測次名稱 ui-e8-words-c
```

```bash
python3 -B replay12.py 測次名稱 ui-e8-words-c birch-blind-1-4-1
```

以下在 `網站翻譯/bench/review9` 執行：

```bash
python3 -B controls9.py 前綴 ui-e8-words-c forward backward miss solo scroll interrupt compat layout
```

```bash
python3 -B private9.py 前綴 ui-e8-words-c
```

- 功能驗收前，`/Volumes/VLWeb7/ui-forward8` 和 `ui-backward8` 要先改名留存。它們還指向 quick-c，不改名 forward 會在比對雜湊時停下。
- 新建置要先執行 `python3 -B profile12.py 建置名`，做好設定檔才能試測。words-c 已做好。
- 這裡的 shell 是 zsh，變數裡的檔名清單不會自動拆開。

## LOCAL 定的限制

- 不修改建置 10 和現有正式產品，研究都在獨立副本進行。
- 不推送 GitHub、不合併 main、不發布 Release。
- 不動用私人憑證，不接受新的付費或授權條款。Sakutto 1.15.3 只能讀原始碼。
- 不刪除使用者資料，不干涉其他正在執行的程序。
- 不得針對盲測原句硬編答案、用暫譯冒充完整譯文、預載測試內容，或單純拉長 timeout。長頁必須 44/44。
- 網站翻譯通過驗收才整合。各版分開發布，不塞進同一個 Release。
- commit 和 PR 不加 Claude 共同作者或「Generated with Claude Code」。

## 這份研究沿用的做法

- 正式測速門檻由 `quiet` 檢查：接電源、CPU 低於 360%、記憶體壓力 1、可用記憶體 55% 以上、沒有其他推論程序。到目前為止沒有降低過。
- `bench/context7` 至 `context10`、`review7`、`review9`、`final10` 和 `validation/語境十/birch/` 的既有檔案已凍結，新程式放新資料夾。
- 不直接執行 VocaLume 主程式，連 `--version` 也會打開真正的使用者設定。單獨執行 `plamo-page` 沒有這個問題。

## 等 LOCAL 決定

- 產品預設用 F16 還是 Q8。盲測和正式比較都是 F16，原始碼預設是 Q8。
- 4.7.4 的 8 組全域快捷鍵是否保留。
- 其他項目在 `validation/語境十/發行說明/發版檢查表.md`。
