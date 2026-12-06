const targetRate = 16000
const blockSize = 320                    // 20 ms
const preRollBlocks = 5
const minimumVoicedBlocks = 5
const pauseBlocks = 24                  // 480 ms
const maximumSamples = 4 * targetRate
const rmsThreshold = 0.0035
const rmsThresholdSquared = rmsThreshold * rmsThreshold

class VocaLumeMicrophone extends AudioWorkletProcessor {
  constructor() {
    super()
    this.ratio = sampleRate / targetRate
    this.remaining = this.ratio
    this.sum = 0
    this.block = new Float32Array(blockSize)
    this.blockLength = 0
    this.blockPower = 0
    this.preRoll = new Float32Array(preRollBlocks * blockSize)
    this.preRollLength = 0
    this.preRollOffset = 0
    this.window = new Float32Array(maximumSamples)
    this.windowLength = 0
    this.voicedBlocks = 0
    this.quietBlocks = 0
    this.meterBlocks = 0
    this.meterPower = 0
  }

  process(inputs) {
    const channels = inputs[0]
    if (!channels?.length) return true
    for (let index = 0; index < channels[0].length; index++) {
      let sample = 0
      for (const channel of channels) sample += channel[index]
      sample /= channels.length

      // Average source samples over each 16 kHz interval. Preserve the
      // fractional phase between audio callbacks at rates such as 44.1 kHz.
      let available = 1
      while (available > 1e-8) {
        const weight = Math.min(available, this.remaining)
        this.sum += sample * weight
        available -= weight
        this.remaining -= weight
        if (this.remaining <= 1e-8) {
          const audioTime = currentTime + (index + 1 - available) / sampleRate
          this.append(this.sum / this.ratio, audioTime)
          this.sum = 0
          this.remaining = this.ratio
        }
      }
    }
    return true
  }

  append(sample, audioTime) {
    this.block[this.blockLength++] = sample
    this.blockPower += sample * sample
    if (this.blockLength !== blockSize) return

    const power = this.blockPower / blockSize
    this.meterPower = Math.max(this.meterPower, power)
    if (++this.meterBlocks === 25) {
      this.port.postMessage({ rms: Math.sqrt(this.meterPower) })
      this.meterBlocks = 0
      this.meterPower = 0
    }
    const voiced = power >= rmsThresholdSquared
    if (voiced && !this.windowLength) this.beginWindow()

    if (this.windowLength || voiced) {
      this.window.set(this.block, this.windowLength)
      this.windowLength += blockSize
      if (voiced) {
        this.voicedBlocks++
        this.quietBlocks = 0
      } else {
        this.quietBlocks++
      }
      if (this.windowLength >= maximumSamples || this.quietBlocks >= pauseBlocks) {
        if (this.voicedBlocks >= minimumVoicedBlocks) {
          const pcm = this.window.slice(0, this.windowLength)
          this.port.postMessage({ pcm, audioTime }, [pcm.buffer])
        }
        this.windowLength = 0
        this.voicedBlocks = 0
        this.quietBlocks = 0
      }
    } else {
      this.preRoll.set(this.block, this.preRollOffset)
      this.preRollOffset = (this.preRollOffset + blockSize) % this.preRoll.length
      this.preRollLength = Math.min(this.preRollLength + blockSize, this.preRoll.length)
    }

    this.blockLength = 0
    this.blockPower = 0
  }

  beginWindow() {
    const start = (this.preRollOffset + this.preRoll.length - this.preRollLength) % this.preRoll.length
    const first = Math.min(this.preRollLength, this.preRoll.length - start)
    this.window.set(this.preRoll.subarray(start, start + first))
    this.window.set(this.preRoll.subarray(0, this.preRollLength - first), first)
    this.windowLength = this.preRollLength
    this.preRollLength = 0
  }
}

registerProcessor('vocalume-microphone', VocaLumeMicrophone)
