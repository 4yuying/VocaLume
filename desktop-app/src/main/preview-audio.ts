import { createHash } from 'crypto'

/** Optional native transport for a growing guided preview. Never persist a
 * recording, digest or pending request here. Current belongs to one socket. */
export type PreviewAudioFields = {
  audioWindow?: unknown
  audioRef?: unknown
  audioProof?: unknown
  audioTail?: unknown
  audioRetry?: unknown
}
export type PreviewAnchor = {
  id?: number
  segment?: string
  grant?: { id: number; until: number; retryEnd?: number }
}
type Bounds = { guided?: unknown; captureStartSample?: unknown; captureEndSample?: unknown }
type Packet = PreviewAudioFields & Bounds & {
  id?: number; op?: string; segment?: string; audio?: string; final?: boolean
  translationEnabled?: boolean; speechSeconds?: unknown; speechEndSample?: unknown
}
type ValidPacket = Packet & { id: number; captureStartSample: number; captureEndSample: number }
function validPCM(text: unknown, bytes: number): text is string {
  return typeof text === 'string' && text.length === 4 * Math.ceil(bytes / 3) &&
    text.indexOf('=') === (bytes % 3 ? text.length - (3 - bytes % 3) : -1) && /^[A-Za-z0-9+/]+={0,2}$/u.test(text)
}
function preview(m: Packet): m is ValidPacket {
  const start = m.captureStartSample, end = m.captureEndSample
  return m.op === 'decode' && m.audioWindow === 1 && m.guided === true && m.final === false &&
    m.translationEnabled !== false && typeof m.id === 'number' && Number.isSafeInteger(m.id) && m.id > 0 &&
    typeof m.segment === 'string' && m.segment.length > 0 && m.segment.length <= 200 &&
    typeof start === 'number' && Number.isSafeInteger(start) && start >= 0 &&
    typeof end === 'number' && Number.isSafeInteger(end) && end > start && end - start <= 320000 &&
    typeof m.speechEndSample === 'number' && Number.isSafeInteger(m.speechEndSample) &&
    m.speechEndSample > 0 && m.speechEndSample <= end - start &&
    typeof m.speechSeconds === 'number' && m.speechSeconds > 0 && m.speechSeconds <= (end - start) / 16000 + 1e-6
}

/** Carry a scheduling hint only with a valid preview on a negotiated connection.
 * A suffix must already have been admitted and verified against the live anchor. */
export function canFinishPage(m: Packet & { finishPage?: unknown; glance?: unknown }, admitted?: Buffer): boolean {
  if (m.finishPage !== true || m.glance || !preview(m)) return false
  const bytes = (m.captureEndSample - m.captureStartSample) * 4
  return admitted ? admitted.byteLength === bytes : validPCM(m.audio, bytes)
}

/** Called only after the current preview succeeded and was not refused. */
export function acknowledgePreview(current: PreviewAnchor, m: Packet, pcm: Float32Array | null, evidence?: Bounds) {
  if (!preview(m) || current.id !== m.id || current.segment !== m.segment || !pcm ||
      evidence?.guided !== true || evidence.captureStartSample !== m.captureStartSample ||
      evidence.captureEndSample !== m.captureEndSample || pcm.length !== m.captureEndSample - m.captureStartSample) return
  current.grant = { id: m.id, until: performance.now() + 2000 }
  return m.id
}

type Admission = 'stale' | 'unavailable' | { miss: { id: number; base: number } } | { anchor: PreviewAnchor; bytes?: Buffer } | undefined

/** Consume the grant before admission. The sole retry is an explicit miss
 * before queueing. The next whole request must return its single-use ID. */
export function admitPreview(current: PreviewAnchor, m: Packet, pcm: Float32Array | null,
  evidence: Bounds | undefined, enabled: boolean): Admission {
  const suffix = m.audioTail !== undefined || m.audioRef !== undefined || m.audioProof !== undefined
  const retry = m.audioRetry !== undefined
  if (!suffix && !retry) {
    if (m.op === 'decode' || m.op === 'init') current.grant = undefined
    return
  }
  const grant = current.grant
  if (!enabled || suffix === retry || !grant || performance.now() > grant.until || !preview(m) ||
      m.id <= grant.id || m.segment !== current.segment || !pcm || evidence?.guided !== true ||
      evidence.captureStartSample !== m.captureStartSample ||
      evidence.captureEndSample !== m.captureStartSample + pcm.length ||
      m.captureEndSample <= m.captureStartSample + pcm.length) return 'stale'
  if (retry) {
    if (m.audioRetry !== grant.id || grant.retryEnd !== m.captureEndSample ||
        !validPCM(m.audio, (m.captureEndSample - m.captureStartSample) * 4)) return 'stale'
    current.grant = undefined
    return { anchor: current }
  }
  const size = (m.captureEndSample - m.captureStartSample) * 4
  const tailBytes = size - pcm.byteLength
  if (m.audio !== undefined || grant.retryEnd !== undefined || m.audioRef !== grant.id || grant.id !== current.id ||
      typeof m.audioProof !== 'string' || !/^[A-Za-z0-9+/]{43}=$/u.test(m.audioProof) ||
      !validPCM(m.audioTail, tailBytes)) return 'stale'
  current.grant = undefined
  // Decode once directly into the one complete request. Do not retain the
  // base64 suffix or a detached copy of the preceding audio in the queue.
  try {
    const bytes = Buffer.allocUnsafe(size)
    bytes.set(new Uint8Array(pcm.buffer, pcm.byteOffset, pcm.byteLength))
    if (bytes.write(m.audioTail, pcm.byteLength, 'base64') !== tailBytes) return 'stale'
    if (createHash('sha256').update(bytes).digest('base64') !== m.audioProof) {
      current.grant = { id: m.id, until: performance.now() + 1000, retryEnd: m.captureEndSample }
      return { miss: { id: m.id, base: grant.id } }
    }
    return { anchor: current, bytes }
  } catch {
    // A temporary allocation or digest failure must not escape the socket
    // handler, disclose the payload, or trigger a larger retry under pressure.
    return 'unavailable'
  }
}
