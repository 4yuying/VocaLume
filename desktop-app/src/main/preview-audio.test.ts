import { createHash } from 'crypto'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { acknowledgePreview, admitPreview, type PreviewAnchor } from './preview-audio'

// Only the admission functions run here. The companion negotiates the
// transport and owns the previous audio for one connection.
type Packet = Parameters<typeof admitPreview>[1]
beforeEach(() => { vi.useFakeTimers({ toFake: ['performance'] }) })
afterEach(() => { vi.useRealTimers() })

function sampleWindow(prefix = 5, extra = 4) {
  const count = prefix + extra
  const wire = Buffer.alloc(count * 4)
  // Specify wire bits independently of host byte order. Include negative
  // zero, the smallest positive subnormal and non-symmetric byte patterns.
  for (let i = 0; i < count; i++) wire.writeUInt32LE(i === 0 ? 0x80000000 : i === 1 ? 1 : 0x3e000000 + i, i * 4)
  const previous = new Float32Array(prefix + 5).subarray(3, prefix + 3)
  const saved = Buffer.from(previous.buffer, previous.byteOffset, previous.byteLength)
  wire.copy(saved)
  const current: PreviewAnchor = { id: 2, segment: 'capture:1:3' }
  const packet = (id: number, n: number) => ({
    id, op: 'decode', audioWindow: 1, segment: current.segment, guided: true, final: false,
    captureStartSample: 17, captureEndSample: 17 + n, speechEndSample: n, speechSeconds: n / 16000
  })
  const first = packet(2, prefix)
  const tail = {
    ...packet(3, count), audioRef: 2, audioProof: createHash('sha256').update(wire).digest('base64'),
    audioTail: wire.subarray(saved.length).toString('base64')
  }
  const retry = () => ({ ...packet(4, count), audioRetry: 3, audio: wire.toString('base64') })
  expect(acknowledgePreview(current, first, previous, first)).toBe(2)
  const accept = (m: Packet = tail, enabled = true) => admitPreview(current, m, previous, first, enabled)
  return { current, first, previous, saved, wire, tail, retry, accept }
}

it.each([[3, 1], [4, 2], [5, 3], [1, 515], [319999, 1]])(
  'reconstructs %i + %i samples bit for bit, including the size limit and all padding lengths',
  (prefix, extra) => {
    const x = sampleWindow(prefix, extra)
    const result = x.accept()
    if (!result || typeof result !== 'object' || !('anchor' in result)) throw new Error('Preview refused')
    expect(result.anchor).toBe(x.current)
    expect(result.bytes?.equals(x.wire)).toBe(true)
    expect(x.current.grant).toBeUndefined()
    expect(x.accept()).toBe('stale')
  }
)

it('rejects a validly encoded window one sample over the limit', () => {
  expect(sampleWindow(319999, 2).accept()).toBe('stale')
})

it('keeps the whole little-endian packet when suffixes are disabled, as on a big-endian receiver', () => {
  const x = sampleWindow()
  expect(x.accept(x.tail, false)).toBe('stale')
  const full = { op: 'decode', audio: x.wire.toString('base64') }
  expect(x.accept(full, false)).toBeUndefined()
  expect(Buffer.from(full.audio, 'base64').equals(x.wire)).toBe(true)
  expect(x.accept()).toBe('stale')
})

it.each(['sign bit', 'byte order', 'tail'])('requires a single whole retry after a changed %s', change => {
  const x = sampleWindow()
  if (change === 'sign bit') x.saved.writeUInt32LE(0, 0)
  if (change === 'byte order') x.saved.swap32()
  if (change === 'tail') x.tail.audioTail = 'Q' + x.tail.audioTail.slice(1)
  expect(x.accept()).toEqual({ miss: { base: 2, id: 3 } })
  expect(x.accept()).toBe('stale')
  const retry = x.retry()
  for (const invalid of [
    { audioRetry: 2 }, { id: 3 }, { segment: 'capture:2:3' },
    { captureEndSample: retry.captureEndSample + 1, audio: Buffer.concat([x.wire, Buffer.alloc(4)]).toString('base64') },
    { audio: 'AAAA' }, { audioRef: 2 }, { final: true }
  ]) expect(x.accept({ ...retry, ...invalid })).toBe('stale')
  expect(x.accept(retry)).toEqual({ anchor: x.current })
  expect(x.accept(retry)).toBe('stale')
})

it('expires both the original grant and the shorter retry without a wall-clock dependency', () => {
  const x = sampleWindow()
  vi.advanceTimersByTime(2001)
  expect(x.accept()).toBe('stale')
  const y = sampleWindow()
  y.saved.writeUInt32LE(0, 0)
  expect(y.accept()).toEqual({ miss: { base: 2, id: 3 } })
  vi.advanceTimersByTime(1001)
  expect(y.accept(y.retry())).toBe('stale')
})

it('does not reuse an old grant on another connection, after a seek or without the same audio evidence', () => {
  const { current, first, previous, tail } = sampleWindow()
  expect(admitPreview({ id: 2, segment: first.segment }, tail, previous, first, true)).toBe('stale')
  expect(admitPreview(current, tail, null, first, true)).toBe('stale')
  expect(admitPreview(current, tail, previous.subarray(1), first, true)).toBe('stale')
  expect(admitPreview(current, tail, previous, undefined, true)).toBe('stale')
  expect(admitPreview(current, tail, previous, { ...first, captureStartSample: 0 }, true)).toBe('stale')
  expect(admitPreview(current, tail, previous, { ...first, guided: false }, true)).toBe('stale')
})

it('requires a matching guided preview before granting or accepting a suffix', () => {
  const { first, previous } = sampleWindow()
  for (const invalid of [
    { op: 'init' }, { id: 1 }, { segment: 'capture:2:3' }, { audioWindow: 0 }, { final: true },
    { guided: false }, { translationEnabled: false }, { speechSeconds: 0 }, { speechEndSample: 0 },
    { captureStartSample: -1 }, { captureEndSample: 17 }
  ]) {
    const fresh: PreviewAnchor = { id: 2, segment: first.segment }
    expect(acknowledgePreview(fresh, { ...first, ...invalid }, previous, first)).toBeUndefined()
    expect(fresh.grant).toBeUndefined()
    const x = sampleWindow()
    expect(x.accept({ ...x.tail, ...invalid })).toBe('stale')
  }
})

it('rejects replayed IDs, conflicting fields, malformed proofs and invalid base64 before a retry', () => {
  for (const invalid of [
    { id: 2 }, { id: 2 ** 53 }, { audioRef: 1 }, { audioRef: '2' }, { audioRetry: 3 },
    { audio: 'AAAA' }, { audioProof: undefined }, { audioProof: 'bad' }, { audioTail: undefined },
    { audioTail: 'AAAA' }, { audioTail: '!'.repeat(22) + '==' }, { audioTail: 'A'.repeat(24) }
  ]) {
    const x = sampleWindow()
    expect(x.accept({ ...x.tail, ...invalid })).toBe('stale')
  }
})

it('clears grants on reinitialization, legacy packets and whole finals', () => {
  for (const packet of [{ op: 'init' }, { op: 'decode', audio: 'AAAAAA==' }, { op: 'decode', final: true }]) {
    const x = sampleWindow()
    expect(x.accept(packet)).toBeUndefined()
    expect(x.current.grant).toBeUndefined()
    expect(x.accept()).toBe('stale')
  }
})

it('consumes the grant without requesting a larger retry on allocation failure', () => {
  const x = sampleWindow()
  const allocate = vi.spyOn(Buffer, 'allocUnsafe').mockImplementationOnce(() => { throw new Error('No space') })
  let result: ReturnType<typeof admitPreview>
  try { result = x.accept() } finally { allocate.mockRestore() }
  expect(result).toBe('unavailable')
  expect(x.current.grant).toBeUndefined()
  expect(x.accept()).toBe('stale')
  expect(x.accept(x.retry())).toBe('stale')
})
