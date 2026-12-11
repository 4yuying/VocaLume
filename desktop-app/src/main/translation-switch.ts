import type { AppContext } from './app-context'
import { ExtensionSystemCapture } from './extension-system-capture'
import { appCapturing, syncFloatingWindow } from './floating-window'

/**
 * The master "subtitle translation" switch, shared by the extension's toolbar
 * button and the floating window's close button. On: the App captures system
 * audio as its own session (no browser tab capture) and captions show in the
 * floating window unless a browser displays them. Off: capture stops and
 * neither shows. Resolves to whether the App is capturing afterwards.
 */
export function createTranslationSwitch(
  ctx: AppContext, capture = new ExtensionSystemCapture(ctx)
): (on: boolean) => Promise<boolean> {
  let pending = Promise.resolve(false)
  const apply = async (on: boolean): Promise<boolean> => {
    // A media file being transcribed is not live capture: the switch leaves it alone.
    if (ctx.pipelineInputOwner === 'file') return appCapturing(ctx)
    if (on && !appCapturing(ctx)) {
      await capture.start()
      capture.handBack()
    } else if (!on && appCapturing(ctx)) {
      await capture.stopApp()
    }
    syncFloatingWindow(ctx)
    return appCapturing(ctx)
  }
  // Clicks in quick succession apply in order.
  return on => (pending = pending.catch(() => false).then(() => apply(on)))
}
