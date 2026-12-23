# Third-party components in the reading tools

| Component | Version | License | Files |
| --- | --- | --- | --- |
| Sakutto OCR pipeline (jammaru/sakutto) | pinned commit, see banner | MIT | `ocr/sakutto-ocr.mjs`, `ocr/SAKUTTO-LICENSE.txt` |
| PaddleOCR PP-OCRv6 dictionary and models | models fetched at runtime, pinned by commit and SHA-256 in `../ocr-engine.mjs` | Apache-2.0 | `ocr/pp-ocrv6-chars.txt`, `ocr/PADDLEOCR-LICENSE.txt` |
| onnxruntime-web | 1.31.1 | MIT | `ort/` |
| pdf.js (pdfjs-dist) | 4.10.38 | Apache-2.0 | `pdfjs/` |

The OCR models are not bundled; they are downloaded once on first use into the browser's Cache Storage and checked against the pinned SHA-256 before use.

The subtitle sound-tag and entity cleanup in `reader/text-tools.js` (`cleanSubtitle`) is an original implementation of an idea from jammaru/sakutto `src/captions/text-cleanup.ts` (MIT); no code was copied.

## Website translation

Portions of page segmentation, batching, selection priority and icon placement
are adapted from [Sakutto 1.15.2](https://github.com/jammaru/sakutto/tree/v1.15.2)
at f7ee8bc6d0f6d61a779ec4033042a9d3ad2ea141, Copyright (c) 2026 jammaru.
See [MIT license](SAKUTTO-LICENSE.txt). The scheduler in reader/content.js
adapts src/dom/session.ts and the button geometry uses src/dom/overlay.ts.
Model weights are not bundled.
