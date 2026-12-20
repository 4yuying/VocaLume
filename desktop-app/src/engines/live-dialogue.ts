// Only local, supported channel/video pages use the guided live audio path.
// Parsing the URL centrally also keeps standby, capture and the engine in sync.
export function liveDialoguePage(value: string): boolean {
  try {
    const raw = value.trim()
    const url = new URL(/^https?:\/\//i.test(raw) ? raw : 'https://' + raw)
    if (url.port || url.username || url.password) return false
    const host = url.hostname
    if (/^(?:[a-z0-9-]+\.)*twitch\.tv$/.test(host)) return /^\/[a-zA-Z0-9_]+\/?$/.test(url.pathname)
    if (host === 'youtu.be') return /^\/[\w-]{11}\/?$/.test(url.pathname)
    if (!/^(?:(?:www|m)\.)?youtube\.com$/.test(host)) return false
    return (url.pathname === '/watch' && /^[\w-]{11}$/.test(url.searchParams.get('v') ?? '')) ||
      /^\/(?:live\/[\w-]{11}|@[^/]+\/live)\/?$/.test(url.pathname)
  } catch { return false }
}
