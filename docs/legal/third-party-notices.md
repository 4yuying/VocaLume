# Third-party runtime and design references

## PLaMo 3 Translate 0.8B

**Built with PLaMo** · Preferred Networks, Inc. (PFN)

VocaLume 是免費提供的非商業專案。4.7.1 的本機翻譯可選用 PFN 的 [PLaMo 3 Translate 0.8B GGUF](https://huggingface.co/pfnet/plamo-3-translate-0.8b-GGUF/tree/7de4409f84a9d70e3a5e87b81e84883d49f77b58)。程式另行下載 `plamo-3-translate-0.8b-Q4_K_M.gguf`。模型權重適用 **PLaMo Community License**。VocaLume 的原創程式碼另依 [VocaLume Noncommercial License 1.0](https://github.com/4yuying/VocaLume/blob/main/LICENSE) 授權。

- **個人與非商業用途**　個人學習、興趣及非商業學術用途可免費使用模型，無須事先向 PFN 登記。使用模型仍須遵守授權條款。
- **公開字幕與譯文**　第 5 條對純翻譯等轉換模型的輸出設有署名例外。若譯文構成書籍、論文或類似獨立長篇出版品的全部或實質部分，須依條款標示。提供訓練資料、使用輸出訓練模型時另有規定。請另確認原內容的使用權。
- **提供模型給他人**　第 4 條涵蓋隨產品提供模型、提供下載或透過網路提供模型等情況。一般情形須提供協議副本、保留指定署名並確保接收者遵守條款。僅限終端使用者的特定提供方式另有條件。若要重新散布或整合模型，請先閱讀完整條款。
- **其他用途**　PFN 對商業用途的定義包括組織內部業務使用。依第 3 條，使用者及其各關係企業最近一個會計年度的營收或銷售額均未超過 10 億日圓時，須先完成 [PFN 商用登記](https://forms.gle/mTL8tBLrMYXKNZD56) 才能依該條款免費商用。超過門檻請[聯絡 PFN](https://translate.preferredai.jp/llm/contact/) 洽談獨立授權。這些條件只涉及模型。商用 VocaLume 原創部分仍須事先取得作者書面許可。

VocaLume is a free, noncommercial project. The optional PFN model is downloaded separately. Personal and noncommercial use, including academic use, is free without prior registration. Review Articles 3–5 for business use, model distribution, attribution and publication of translations. PFN registration does not grant commercial rights to VocaLume.

以上為使用說明，請以 PFN 官方條款為準。[English agreement](https://plamo.preferredai.jp/info/plamo-community-license-en) · [日本語利用許諾契約](https://plamo.preferredai.jp/info/plamo-community-license-ja) · [Model card and licensing guidance](https://huggingface.co/pfnet/plamo-3-translate-0.8b-GGUF#license)

## Browser runtime and design references

The existing bundled Transformers.js / ONNX Runtime code is preserved in whisper-runtime.js. ONNX Runtime Web is Copyright Microsoft Corporation, licensed under MIT. Transformers.js is licensed under Apache-2.0. Embedded notices remain in the bundle.

Korean browser speech recognition uses [sherpa_onnx_web 2.0.3](https://pub.dev/packages/sherpa_onnx_web/versions/2.0.3) (Apache-2.0). Its license is included in `extension/vendor/sherpa-onnx/`. The app verifies and downloads the [Korean Streaming Zipformer 174M weights](https://huggingface.co/kangkyu/icefall-asr-ko-streaming-zipformer-174m/tree/f0e73b1653c3ea75898c6d949dd71c690c9121da) (Apache-2.0) when needed.

Design references (no third-party source copied for the new orchestration):
- https://github.com/ufal/whisper_streaming — LocalAgreement inspired the consecutive hypothesis prefix comparison. This implementation compares Japanese characters, not word timestamps, and is not the upstream algorithm verbatim.
- https://github.com/Superactive-AI/inbrowser-ai — dedicated inference worker and speech segmentation.

Silero V5 model is distributed from the pinned npm package `@ricky0123/vad-web@0.0.29`, under `vendor/silero/`. See its bundled LICENSE for Silero MIT and ricky0123 ISC notices. SHA-256: `2623a2953f6ff3d2c1e61740c6cdb7168133479b267dfef114a4a3cc5bdd788f`. The recurrent ONNX input/output contract follows https://github.com/ricky0123/vad/blob/master/packages/web/src/models/v5.ts . The model is loaded locally; no microphone or cloud audio upload is used.

The local Taiwan Traditional Chinese converter uses the browser module from `opencc-js@1.4.2`. The MIT license and the Apache 2.0 notice for the dictionary data are included under `vendor/opencc/`.

Commercial product pages informed interaction design only. Their private implementation and advertised latency were not independently verified.

## Optional Hy-MT3 translation and design references (4.7.2)

[Tencent Hy-MT3](https://github.com/Tencent-Hunyuan/Hy-MT3) provides the optional
[1.8B GGUF weights](https://huggingface.co/tencent/Hy-MT3-1.8B-GGUF) under the
[Apache License 2.0](https://www.apache.org/licenses/LICENSE-2.0). The desktop app downloads
[Q4_K_M at a pinned revision](https://huggingface.co/tencent/Hy-MT3-1.8B-GGUF/tree/02969629feae5b30a9c084179517a5de188f8862)
separately and checks its SHA-256. The desktop and extension packages omit these weights.

[Yisheng](https://github.com/kayson-39/yisheng-releases),
[stream-translator-gpt-floatwindow-ui](https://github.com/SakurajimaMai-1202/stream-translator-gpt-floatwindow-ui),
[stream-translator-gpt](https://github.com/ionic-bond/stream-translator-gpt),
[OBS LocalVocal](https://github.com/royshil/obs-localvocal),
[Nonoka Sub X](https://github.com/Ricori/nonoka-sub-x) and
[NowSub](https://nowsub.magiconch.com/updates/) informed the design of 4.7.2.
The changes use original code and include no assets from those projects.

## Optional model evaluation and downloads (3.8)

Hy-MT2 7B is downloaded separately from
[Tencent's model repository](https://huggingface.co/tencent/Hy-MT2-7B-GGUF), pinned
to revision `ab8472660ac61fac25f1af43fac2599d52a8a775`. Model weights are not included
in this Git repository or the application archive; consult the model repository
for its applicable license and usage terms.

The recognition evaluation also used
[mlx-qwen3-asr](https://github.com/moona3k/mlx-qwen3-asr) 0.4.0 and
[Qwen3-ASR-0.6B](https://huggingface.co/Qwen/Qwen3-ASR-0.6B) in an isolated local
Python environment. These are evaluation dependencies, not a bundled or enabled
production recognition path. See the 3.8 test report for the rejected results.


## Speech recognition on Apple Silicon and Windows x64

The VocaLume 5.0 installers for Apple Silicon and Windows x64 include
[speech.cpp v0.10.1](https://github.com/nyosegawa/speech.cpp/releases/tag/v0.10.1)
under the MIT License. The app's `haas-ja` resource folder contains
`speech.cpp-LICENSE.txt` and `Haas-ja-LICENSE.txt`.

Model weights are separate downloads in **Models**. For Japanese, choose a
[Q5_K or Q8_0 GGUF conversion](https://huggingface.co/sakasegawa/Haas-ja-v1.0-GGUF)
of Third Intelligence's [Haas-ja v1.0](https://huggingface.co/third-intelligence/Haas-ja-v1.0)
under Apache-2.0. The same engine also supports
[Qwen3-ASR 0.6B Q8_0](https://huggingface.co/sakasegawa/Qwen3-ASR-0.6B-GGUF).
One Qwen3-ASR download covers Mandarin, Cantonese, English, Japanese and Korean.

## Optional Windows acoustic models

Explicit Korean speech on Windows and Linux can download the Apache-2.0
[Korean streaming Zipformer 174M](https://huggingface.co/kangkyu/icefall-asr-ko-streaming-zipformer-174m)
from pinned revision `f0e73b1653c3ea75898c6d949dd71c690c9121da`. Only the chunk-32 int8
encoder, decoder, joiner, and token table are downloaded. Every file is checked
against the publisher's SHA-256 list before use; the model is not bundled in the
application archive.

Maintainers can exercise the exact native recognizer configuration on Windows
or Linux with `npm run smoke:korean-zipformer -- /path/to/chunk32-model`. The
smoke verifies all four pinned files, constructs the sherpa-onnx recognizer,
and completes a decode without downloading or publishing anything.

Speaker labels use the [3D-Speaker CAM++ checkpoint](https://www.modelscope.cn/models/iic/speech_campplus_sv_zh-cn_16k-common) (Apache-2.0) in [Sherpa ONNX's model format](https://github.com/k2-fsa/sherpa-onnx/releases/tag/speaker-recongition-models). Laughter detection uses the [Xiaomi CED-Mini checkpoint](https://huggingface.co/mispeech/ced-mini) (Apache-2.0) from the [Sherpa ONNX int8 conversion](https://huggingface.co/k2-fsa/sherpa-onnx-ced-mini-audio-tagging-2024-04-19/tree/4da6df50dc47b25f91074b5ef7df4c1cc0dd7d4d), with class names from [Google AudioSet](https://research.google.com/audioset/). These assets are downloaded only when the corresponding setting is enabled. The app verifies the SHA-256 digest of each download.

## yt-dlp for livestream links

When the user presses the download button, the desktop app fetches [yt-dlp](https://github.com/yt-dlp/yt-dlp) from the project's official GitHub release, checks it against the release's published SHA-256 list and keeps it in the app's user data. It is not included in this repository or in the installers. yt-dlp's own code is released under the Unlicense. The release builds also contain third-party components, including GPL-3.0-or-later ones; their license texts are in the `THIRD_PARTY_LICENSES.txt` that comes with the download.

## VocaLume original material

Clark-owned VocaLume contributions are covered by the root [VocaLume Noncommercial License](../../LICENSE). The MIT file in `desktop-app/LICENSE` is a retained upstream notice, not a license replacement for all VocaLume contributions. All third-party permissions below remain unchanged. Prior grants are not revoked.

## Rolling YouTube captions

The sliding-window overlap logic in `extension/cue-cursor.mjs` adapts
[asr-stream.ts from Sakutto](https://github.com/jammaru/sakutto/blob/f7ee8bc6d0f6d61a779ec4033042a9d3ad2ea141/src/captions/asr-stream.ts),
Copyright (c) 2026 jammaru, under the MIT license. The full notice is bundled
in `reader/vendor/ocr/SAKUTTO-LICENSE.txt` in the extension. VocaLume retains
pending text through a window shift and translates it at a sentence boundary.

## Optional speech separation on Apple Silicon

The Apple Silicon package includes the unmodified ConvTasNet Libri2Mix
16 kHz noisy-speech separation model by JorisCos (Asteroid), exported to
ONNX by iamdgarcia. The weights are licensed separately under
[CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/).
See the [model notice](../../desktop-app/resources/overlap/NOTICE.txt) for
the source revision and checksum.

## Sakutto 1.15.2

Parts of the website translation planner, selection geometry, PFML3 prompt
builder, input cleanup and output checks are adapted from
[jammaru/sakutto](https://github.com/jammaru/sakutto/tree/v1.15.2).
The browser and desktop app retain the following license.

MIT License

Copyright (c) 2026 jammaru

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
