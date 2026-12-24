/** Shared eligibility check only. The main process still validates the URL and the resolved stream. */
export function isTwitchChannel(input: unknown): boolean {
  return typeof input === 'string' && input.length <= 2048 &&
    /^(?:https?:\/\/)?(?:[a-z0-9-]+\.)*twitch\.tv\/[a-z0-9_]+\/?(?:[?#].*)?$/i.test(input.trim())
}
