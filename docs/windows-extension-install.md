# VocaLume browser extension for Windows

1. Download the [Windows x64 installer](https://github.com/4yuying/VocaLume/releases/download/5.0.0/VocaLume.Setup.5.0.0.exe) and the [Windows extension](https://github.com/4yuying/VocaLume/releases/download/5.0.0/vocalume-extension-windows.zip) from the [5.0.0 release](https://github.com/4yuying/VocaLume/releases/tag/5.0.0). Match the version in `manifest.json`. Verify the installer against `SHA256SUMS.txt`, install it and open the App first.

   During setup or in **Models**, set the spoken language. Click **Download** for a recognizer, wait for **Downloaded**, then click **Use** if available. The Windows x64 5.0.0 installer includes a speech engine for Haas-ja (Japanese) and Qwen3-ASR (Mandarin, Cantonese, English, Japanese and Korean). Model files download separately. To reuse Qwen3-ASR, switch to another spoken language and click **Use** on the same model. You can also choose Kotoba Whisper v2 or SenseVoice for Japanese. For local translation, also download and select a translator such as PLaMo 3. Choose **Save and continue** during setup. Only allow audio access for the source you use.

2. Extract `vocalume-extension-windows.zip` to a permanent folder. Open `chrome://extensions` in Chrome, `edge://extensions` in Edge or `opera://extensions` in Opera GX. Enable **Developer mode**, select **Load unpacked**, and choose the folder containing `manifest.json`.
3. Copy the 32-character extension ID shown by your browser. Open PowerShell in the extracted extension folder and replace `YOUR_EXTENSION_ID` with the copied ID.

   ```powershell
   & ./desktop/install-windows.ps1 -ExtensionId YOUR_EXTENSION_ID
   ```

   If you installed the App outside the default location, pass its executable path.

   ```powershell
   & ./desktop/install-windows.ps1 -ExtensionId YOUR_EXTENSION_ID -App 'C:\path\VocaLume.exe'
   ```

4. Reload the extension and your video tab. In VocaLume’s speech panel, select the desktop engine for local subtitles.

The installer uses the App’s bundled runtime. You can also use the browser engine with a compatible WebGPU adapter and network text translation.

For an in-place update, stop capture and keep your settings, models, extension folder and ID. Update the App and extension together. Reload the extension and refresh open video tabs. Run the connection command again when upgrading from an older companion or if the App path or extension ID changes.

[繁體中文使用手冊](https://github.com/4yuying/VocaLume/blob/main/docs/user-guide.md) · [Windows 設定與疑難排解](https://github.com/4yuying/VocaLume/blob/main/docs/windows-repair.md)
