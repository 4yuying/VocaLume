# VocaLume 網站翻譯研究

這個分支保存到第十三輪的程式、合成網頁、盲評、交錯測速、失敗紀錄和排版截圖。研究檔都放在 website-translation 下。**未合併或發行。** 產品基準為 93de04335ad0f0af5f3fa42a8c5ced59ccf99d4b。

[第十三輪實測](validation/語境十三/網站翻譯移植實測.md) · [盲評](validation/語境十三/新文章/評閱說明.md) · [分版討論稿](版本規劃.md) · [合併差異](base/main-to-A.patch)

![選取範圍移動後的浮窗](validation/語境十三/截圖/A-popup.png)

第十三輪 A 保留 Metal 後端。測試時移植選取排程和浮鈕位置，修正頁面重排時浮窗遮擋。新題英日語意與 Sakutto 持平，中文自然度、啟動和輸出穩定性仍有差距。只有兩輪同組都無壓力警告。不能據此宣布全面追平。

## 如何核對

在本目錄執行以下命令。只需 Python 3 及 shasum，無須模型或瀏覽器。

```sh
python3 -B bench/context13/verify_archive.py
shasum -a 256 -c SHA256SUMS.txt
```

在另建的乾淨 93de043 副本，從倉庫根目錄用 git apply --index 套用本目錄的 base/main-to-A.patch。git write-tree 應為 6630ebeb66c0aeccb2fdbf706a9105c98df07402。這是完整的研究差異，包含產品相依變更。若要逐步重現，另從同一基準開始，依序套用 base 中的 02、03、04，再套 [C](validation/語境十/birch/修補-C.patch)、[quick-c](validation/語境十二/修補-G-疊在修補-C上.patch)、[A](validation/語境十三/移植合併增量-僅供研究.patch)。兩條路線已核對為同一棵樹，擴充 538 個檔案與實測副本逐一相符。不要把這些差異重複套用或直接套在發行版。

## 索引與限制

- [前五輪](第五輪索引.md)、[第六輪](validation/語境六結果.md)、[第七輪](validation/語境七)、[第八輪](validation/語境八)、[第九輪](validation/語境九)
- [第十輪](validation/語境十/總報告/總報告.md)、[第十一輪](validation/語境十一/結果.md)、[第十二輪](validation/語境十二/進度.md)、[快速斷詞實驗](bench/context12/words)、[第十三輪](validation/語境十三)
- [測試與重現方式](validation/語境十三/驗證方式.md)、[音量預覽原始碼和驗證](直播音量)、[網站移植授權](validation/語境十/授權標示/說明.md)、[Sakutto MIT](bench/context8/planport/upstream/LICENSE)、[llama.cpp MIT](bench/context12/words/LLAMA-LICENSE.txt)
- 這是去識別的原始碼與證據存檔。沒有模型權重、安裝包、個人設定、憑證、第三方瀏覽器套件、原始系統日誌或暫存環境。完整實機測試需要另備環境及取得模型授權。路徑中的 LOCAL 是替代文字，研究磁碟名稱是環境標記。舊文件描述當時狀態，部分本機連結和修改前的雜湊僅供追溯，公開檔案請以本層 SHA256SUMS.txt 為準。
