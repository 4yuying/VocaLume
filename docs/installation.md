# Install and use VocaLume

[Public releases](https://github.com/4yuying/VocaLume/releases) · [Home](../README.md) · [完整中文手冊](user-guide.md)

[Chinese installation video (~2 minutes)](https://github.com/4yuying/VocaLume/releases/download/beta-v4.6.2/VocaLume-Chrome-Setup-Guide-Final-ZH.mp4). The video uses the 4.6.0 interface. Follow the written steps below for the current App connection, model download and first capture.

## Controls in 5.0.0

Update the app and extension together. Pick separate fonts for the original and translated captions. You can also enter an installed font name. In the extension, set the caption hold time to 1–6 seconds for single or four-group mode. Choose the color of translated YouTube and Twitch live chat under Text translation.

Page translation prioritizes visible text and selections. In bilingual view, when you scroll back, repeated short paragraphs can now finish translating even if the page removed the first copy. To use local acceleration on supported Macs, choose PLaMo 3 in the app and desktop translation in the extension. Turn on translation in both. The first model load may take longer.

**Desktop and extension controls.** Select speech and translation models in one place. Preview captions on the live screen and collapse the settings panel. Adjust playback volume or stop capture from the bottom of the extension panel.

**Transcription only.** The app and extension have separate translation switches. Turning one off cancels pending translations and keeps the original text, history and preferences. Turning it back on handles new content only. Changing the desktop switch stops desktop capture. Start capture again to continue. Enable both switches for browser captions translated by the desktop engine. Update both components together.

**Video sound only.** On a YouTube video in a supported Chromium browser, choose this caption source before starting capture. It isolates player sound from other tab audio. When YouTube replaces the player, capture drops late audio from the old one. If you move the YouTube volume slider during capture, stopping keeps your last manual setting. Use the extension for near-silent playback. Muting the player itself may interrupt captions. Restart capture after reloading. Protected videos are unsupported.

**Floating captions.** More sites now show a single draggable caption window that follows full-screen changes where supported. Firefox still lacks tab capture.

**Desktop shortcuts.** The eight default global shortcuts no longer activate automatically. Saved custom bindings are preserved. Use the app controls, including Voice reply, if you have no shortcut.

## Desktop App

Choose the App and extension from the same [5.0.0 release](https://github.com/4yuying/VocaLume/releases/tag/5.0.0). Compare the version with the extension’s `manifest.json`. For a Mac, choose a DMG or ZIP with `-arm64` for Apple Silicon or without it for Intel. Use the EXE for Windows x64 or the AppImage for Linux x64. Mac builds are ad hoc signed and not notarized. The Windows installer is unsigned. Verify each file against `SHA256SUMS.txt`. On Linux, allow the verified AppImage to run as your user.

**Before upgrading on Apple Silicon**, keep a separate copy of the older VocaLume.app if it contains Haas-ja models you want to reuse. Quit the old version before opening the new one. See [Updating](#updating).

### First local captions

1. Open the desktop App first. Choose the spoken and target languages. If the welcome screen is missing, open **Models**. Stop capture before changing models.
2. Under **Offline models**, choose a recognizer for your spoken language. Check the size and license, then click **Download** while online. When it says **Downloaded**, click **Use** if available. This saves the recognizer for that language. Auto-detect skips language-specific choices.
3. For local translation, also download and select a translator such as PLaMo 3. If you only need transcription, turn translation off. Choose **Save and continue** during setup. **Set up later** keeps downloads and recognition choices but discards language and translator edits.
4. In **Live translation**, select the audio source and press **Start**. Allow microphone or system audio access only for the source you use. If a download fails, check connectivity and disk space, then use **Retry**.

**Model choices by platform.** The 5.0.0 builds for Apple Silicon and Windows x64 include the speech engine for Haas-ja and Qwen3-ASR. Download only the weights you want in **Models**. Qwen3-ASR uses one file for Mandarin, Cantonese, English, Japanese and Korean. Select **Use** for each spoken language separately. Haas-ja offers two Japanese models. Choose either Q5 or Q8.

Kotoba Whisper v2 and SenseVoice are also available for Japanese, including on Intel Mac and Linux x64. Zipformer KO is available on Windows and Linux. MLX requires Apple Silicon. The standalone Linux App does not require browser registration.

### Optional local Hy-MT3 translation (4.7.2 or later)

1. Stop capture. In **Models → Translation Engine**, select **Hy-MT3 1.8B (Offline)** and click **Save settings**. Turn off cloud realtime interpretation for local captions.
2. Translate a full sentence in the desktop **Text translation** panel first. Allow about 1.35 GB for the initial download. The spoken Cantonese option uses the same model. Wait for the translation to finish before starting browser captions.
3. On a connected Mac or Windows PC, select the desktop engine and automatic provider in the extension. Restart browser captions after changing models. Browser-only mode and explicitly selected online services can still send text over the network.

To switch back, stop capture, select **PLaMo 3 Translate 0.8B (Offline)** and save. PLaMo 3 remains the offline default. Spoken Cantonese captions still use Hy-MT3.

### OBS caption output (4.7.2 or later)

In **Subtitles & OBS → OBS live captions**, select **Original only**, **Translation only** or **Original and translation**. Under **Clear OBS captions after**, choose 3, 5 or 10 seconds to clear the last line during a pause. The default keeps it until the next caption or the end of capture. The browser source, text file and direct push use the same setting. Clearing the display leaves the transcript intact.

## Browser extension

For Firefox 140+, see the [Firefox guide](firefox-extension-install.md). The following steps apply to Chromium browsers.

1. Extract `vocalume-extension.zip` or the Windows-specific `vocalume-extension-windows.zip` to a separate, permanent folder. Disable any earlier extension while testing. Do not overwrite an earlier unpacked extension.
2. Open `chrome://extensions` in Chrome, `edge://extensions` in Edge or `opera://extensions` in Opera GX.
3. Enable **Developer mode**, click **Load unpacked**, and select the folder containing `manifest.json`.
4. Pin VocaLume to the toolbar and refresh the video or website.

Keep the extracted folder: it is the installed extension. Do not delete it after loading. If you cloned the source repository instead of downloading the extension ZIP, load the repository's **extension/** folder.

## Connect the Mac App

Local browser captions require a one-time registration. Use the matching Mac App and universal extension ZIP.

1. Open the matching App from a stable location. Adjust the executable path below if it is in a separate folder.
2. Copy VocaLume's 32-character ID from Chrome, Edge or Opera GX's extension page.
3. Open Terminal in the extracted extension folder and replace `YOUR_EXTENSION_ID` with the copied ID.

   ```sh
   ELECTRON_RUN_AS_NODE=1 '/Applications/VocaLume.app/Contents/MacOS/VocaLume' desktop/install-mac.cjs YOUR_EXTENSION_ID
   ```

4. Reload the extension and the video page. Select the desktop engine in the speech tab. Keep the App open and open its Text translation panel before translating to let the installed model load. An enabled desktop popup also requests a short warm-up if the App is running. The first request may still have to wait. There is no separate ready badge. If the host is missing, check the extension ID, App path and registration, then reload the extension and page. With desktop mode and automatic provider selection, an unavailable model reports a failure. Browser mode and manually selected providers can send text over the network.

The connection uses the App's bundled runtime. If your earlier download only contains `desktop/install.py`, use Python 3 with `python3 desktop/install.py --extension-id YOUR_EXTENSION_ID --app '/Applications/VocaLume.app/Contents/MacOS/VocaLume'` for that matching older App and extension. Run the new installer once when updating an older Python connection. Registration sends no audio.

## Connect the Windows App

Use the matching Windows x64 App and extension ZIP from the release.

1. Install and open VocaLume.
2. Copy VocaLume's 32-character ID from the browser's extension page.
3. Open PowerShell in the extracted extension folder. Replace `YOUR_EXTENSION_ID` with the copied ID and run:

   ```powershell
   & ./desktop/install-windows.ps1 -ExtensionId YOUR_EXTENSION_ID
   ```

4. Reload the extension and your video tab. In VocaLume's speech tab, select the desktop engine and start captions.

The script uses the App's bundled runtime. If the App is installed in a different location, pass its executable path with `-App`. See the [Windows setup guide](windows-repair.md#在-windows-連接-extension-與本機-app) for the full command and verified browser coverage.

## Linux

On Linux, use the standalone App or browser-only mode. Browser recognition requires an initial model download. With Korean selected, the browser can recognize speech on the CPU with Zipformer. Other browser recognition languages and the Whisper fallback use WebGPU. Text translation in browser-only mode uses the network.

## Translate an area

Connect the desktop app on a supported Mac or Windows PC. Enable local translation and choose desktop mode with the automatic provider in the extension. In the text tab, choose **Translate an area**. Drag over the text or use the arrow keys and Enter to select two corners. Avoid form fields and private content. Click the translation to see the original. Press Escape to cancel selection.

## First captions and replies

Play a video, open the extension's **語音字幕** (Speech captions) tab, choose languages and single-pair or four-entry captions, then start. Source text appears before its translation. The Stop button remains visible while capture is active.

For posts and chats, open **文字翻譯** (Text translation) and enable website translation when needed. It starts disabled. Allow the current site if prompted by the extension. For replies, type your message, use the translation button, review the result, and send it yourself. The extension never submits messages automatically.

Discord and Twitch keep their own editor state. VocaLume updates that state through the editor's input flow; if a site rejects insertion, a selectable translated draft remains below the controls. Copy that draft and paste it into the original composer. Finish any IME character selection before translating. Failed page/chat translations have a **↻ 再試一次** (Retry) button.

Subtitle appearance is under **字幕與設定** (Captions & settings). Desktop appearance is configured separately in the App’s **Subtitles & OBS** tab. The text outline and caption background are separate controls.

## Optional Gemini and other APIs

Open Captions & settings → network translation service, choose a provider, and enter a model ID your API account can use and its API key. Save and allow the chosen connection. A chat subscription does not necessarily include API access.

Gemini's official `generateContent` request and response format is implemented and locally checked. No real Gemini key was called for this release; account access, model availability and quota remain unverified. The optional connection-test button sends one fixed sample sentence and may use API credit.

An explicitly selected API applies to website text, reply drafts and browser-mode caption translation. Desktop speech uses the engine selected in the App. See [detailed settings](extension-guide.md#使用自己的-api). Never publish keys in issues or screenshots.

## Updating

Stop capture and quit the App. Keep your settings and downloaded models. If a saved choice is missing, open **Models**, install it again, select another supported model or choose **Use automatic selection**. On Apple Silicon, choose **Import** beside the matching Haas-ja Q5 or Q8 entry and select your saved older VocaLume.app or the matching `.gguf`. Check each version you need separately. On a supported Windows installation, import accepts the matching `.gguf` only.

For an in-place extension update, keep the permanent folder and extension ID. Reload the extension and refresh open pages. Run the matching connection command again when updating an older native companion or if the App path or extension ID changes.

Unsigned preview updates open the GitHub download page rather than silently replacing the App. For rollback, install an older App and matching extension from Releases; see [rollback instructions](releases/README.md#roll-back).

## Troubleshooting

| Problem | Check first |
| --- | --- |
| Stuck on “Translating…” | Stop capture, check that the model or API is ready, refresh the page, then restart once. |
| Native host exited / forbidden | Check App location and extension ID, then repeat registration for your platform. |
| Source text but no translation | Check the translation engine and error status. Failed captions can be retried from the transcript. |
| No sound or captions | Check the playing tab, selected audio source and required permissions. |
| Excess heat or growing delay | Use a smaller model and avoid running two inference sessions or a demanding game at once. |
| Unwanted page translation | Turn off website translation or revoke the site's opt-in in VocaLume. |

Report the App/extension versions, computer, browser, languages and reproduction steps in [Issues](https://github.com/4yuying/VocaLume/issues/new/choose). Exclude keys, private conversations and personal recordings.

## Verify downloads

Compare your file's SHA-256 with `SHA256SUMS.txt` from the release. Use `shasum -a 256 <file>` on macOS, `sha256sum <file>` on Linux or `Get-FileHash <file> -Algorithm SHA256` in Windows PowerShell. The `release-manifest.json` identifies the source commit and build. Checksums do not replace developer signing.
