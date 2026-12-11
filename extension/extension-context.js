// Content scripts outlive their extension: after the extension reloads or
// updates, a page that is still open keeps running the old scripts, and every
// Chrome extension API then throws "Extension context invalidated", sometimes
// synchronously, before a returned Promise could be caught. These helpers make
// such calls fail quietly instead of filling chrome://extensions with errors.
(() => {
 const alive = () => {
  try { return Boolean(globalThis.chrome?.runtime?.id); } catch { return false; }
 };
 // Runs one extension API call; resolves fallback when the context is gone or the call fails.
 const call = (request, fallback) => {
  if (!alive()) return Promise.resolve(fallback);
  try { return Promise.resolve(request()).catch(() => fallback); } catch { return Promise.resolve(fallback); }
 };
 globalThis.VocaLumeExtension = {
  alive,
  call,
  /** chrome.storage.local.get; resolves {} when the extension is gone. */
  get: keys => call(() => chrome.storage.local.get(keys), {}),
  /** chrome.storage.local.set; resolves false when the extension is gone. */
  set: values => call(() => chrome.storage.local.set(values).then(() => true), false),
  /** chrome.runtime.getURL; undefined when the extension is gone. */
  url: path => {
   if (!alive()) return undefined;
   try { return chrome.runtime.getURL(path); } catch { return undefined; }
  }
 };
})();
