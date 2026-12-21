import type { MediaFileCue, MediaFileResult } from '../../media-transcript'

// Electron's invoke reply can overtake the last webContents.send. Keep this
// job open until every cue and revision has reached the transcript, without
// buffering a second copy of the file or adding a delay to normal imports.
export async function receiveMediaCues(
  jobId: string,
  subscribe: (listener: (cue: MediaFileCue) => void) => () => void,
  processFile: () => Promise<MediaFileResult>,
  accept: (cue: MediaFileCue) => void
): Promise<MediaFileResult> {
  let received = 0
  let checkDelivery: (() => void) | undefined
  let timeout: ReturnType<typeof setTimeout> | undefined
  const unsubscribe = subscribe(cue => {
    if (cue.jobId !== jobId) return
    accept(cue)
    received++
    checkDelivery?.()
  })
  try {
    const result = await processFile()
    if (received < result.cueMessages) {
      await new Promise<void>((resolve, reject) => {
        checkDelivery = () => { if (received >= result.cueMessages) resolve() }
        timeout = setTimeout(() => reject(new Error('Timed out waiting for the remaining subtitles.')), 10_000)
      })
    }
    return result
  } finally {
    clearTimeout(timeout)
    unsubscribe()
  }
}
