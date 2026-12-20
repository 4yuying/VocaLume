# Third-party runtime and design references

The existing bundled Transformers.js / ONNX Runtime code is preserved in whisper-runtime.js. ONNX Runtime Web is Copyright Microsoft Corporation, licensed under MIT. Transformers.js is licensed under Apache-2.0. Embedded notices remain in the bundle.

Korean browser speech recognition uses [sherpa_onnx_web 2.0.3](https://pub.dev/packages/sherpa_onnx_web/versions/2.0.3) (Apache-2.0). Its license is included in `extension/vendor/sherpa-onnx/`. The app verifies and downloads the [Korean Streaming Zipformer 174M weights](https://huggingface.co/kangkyu/icefall-asr-ko-streaming-zipformer-174m/tree/f0e73b1653c3ea75898c6d949dd71c690c9121da) (Apache-2.0) when needed.

Design references (no third-party source copied for the new orchestration):
- https://github.com/ufal/whisper_streaming — LocalAgreement inspired the consecutive hypothesis prefix comparison. This implementation compares Japanese characters, not word timestamps, and is not the upstream algorithm verbatim.
- https://github.com/Superactive-AI/inbrowser-ai — dedicated inference worker and speech segmentation.

Silero V5 model is distributed from the pinned npm package `@ricky0123/vad-web@0.0.29`, under `vendor/silero/`. See its bundled LICENSE for Silero MIT and ricky0123 ISC notices. SHA-256: `2623a2953f6ff3d2c1e61740c6cdb7168133479b267dfef114a4a3cc5bdd788f`. The recurrent ONNX input/output contract follows https://github.com/ricky0123/vad/blob/master/packages/web/src/models/v5.ts . The model is loaded locally; no microphone or cloud audio upload is used.

The local Taiwan Traditional Chinese converter uses the browser module from `opencc-js@1.4.2`. The MIT license and the Apache 2.0 notice for the dictionary data are included under `vendor/opencc/`.

Commercial product pages informed interaction design only. Their private implementation and advertised latency were not independently verified.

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


## Apple Silicon Japanese speech recognition

The Apple Silicon installer bundles [speech.cpp v0.10.1](https://github.com/nyosegawa/speech.cpp/releases/tag/v0.10.1) under the MIT License and Third Intelligence's [Haas-ja v1.0](https://huggingface.co/third-intelligence/Haas-ja-v1.0), in the [Q8_0 GGUF conversion](https://huggingface.co/sakasegawa/Haas-ja-v1.0-GGUF), under Apache-2.0. Both license texts are included in the app's Haas-ja resources.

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
