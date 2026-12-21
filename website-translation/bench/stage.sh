#!/bin/bash
set -eu
cd "$(dirname "$0")/.."
for name in background.js page-language.js translation-policy.mjs ui-messages.mjs ui-messages-ja.mjs ui-messages-ko.mjs ui-messages-zh-cn.mjs content.js native-client.mjs popup.html popup.js popup.css recording-queue.mjs social-content.js social-content.css x-content.js reader-background.mjs reader/content.js reader/content.css reader/text-tools.js reader/messages.js reader/pdf-reader.mjs reader/popup.mjs reader/ocr-frame.mjs; do
 cp "source/extension/$name" "release/extension/$name"
done
