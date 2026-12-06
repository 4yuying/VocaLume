# Third-party components in the reading tools

| Component | Version | License | Files |
| --- | --- | --- | --- |
| Sakutto OCR pipeline (jammaru/sakutto) | pinned commit, see banner | MIT | `ocr/sakutto-ocr.mjs`, `ocr/SAKUTTO-LICENSE.txt` |
| PaddleOCR PP-OCRv6 dictionary and models | models fetched at runtime, pinned by commit and SHA-256 in `../ocr-engine.mjs` | Apache-2.0 | `ocr/pp-ocrv6-chars.txt`, `ocr/PADDLEOCR-LICENSE.txt` |
| onnxruntime-web | 1.31.1 | MIT | `ort/` |
| pdf.js (pdfjs-dist) | 4.10.38 | Apache-2.0 | `pdfjs/` |

The OCR models are not bundled; they are downloaded once on first use into the browser's Cache Storage and checked against the pinned SHA-256 before use.

The subtitle sound-tag and entity cleanup in `reader/text-tools.js` (`cleanSubtitle`) is an original implementation of an idea from jammaru/sakutto `src/captions/text-cleanup.ts` (MIT); no code was copied.
