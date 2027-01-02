class CaptureProcessor extends AudioWorkletProcessor {
  constructor() { super(); this.buffer = new Float32Array(2048); this.offset = 0; this.finished = false;
    this.port.onmessage = ({data}) => {
      if(data?.type === 'reset' && !this.finished){
        // Silent input advances offset without writing. Clear the old prefix.
        this.buffer.fill(0,0,this.offset);this.offset=0;
        // The reset marker follows every previously posted block on this port.
        if(Number.isInteger(data.epoch))this.port.postMessage(data);
        return;
      }
      if(data?.type !== 'flush' || this.finished)return;
      this.finished = true;
      if(this.offset){const tail=this.buffer.slice(0,this.offset);this.port.postMessage(tail,[tail.buffer]);this.offset=0;}
      this.port.postMessage({type:'flushed'});
    };
  }
  emitBlock() {
    this.port.postMessage(this.buffer, [this.buffer.buffer]);
    this.buffer = new Float32Array(2048); this.offset=0;
  }
  process(inputs, outputs) {
    if(this.finished)return false;
    const channels = inputs[0];
    // Paused/ended media may have no input channels. Keep the sample clock
    // advancing with silence so VAD can finalize the utterance.
    const frames = channels?.[0]?.length || outputs?.[0]?.[0]?.length || 128;
    if (!channels?.length) {
      // Each block is freshly zeroed. Advance its unwritten tail without
      // touching earlier speech, even across a render quantum boundary.
      for (let left=frames; left>0;) {
        const count=Math.min(left,this.buffer.length-this.offset);
        this.offset+=count; left-=count;
        if (this.offset===this.buffer.length) this.emitBlock();
      }
      return true;
    }
    // Most render quanta fit in the current block. Keep the initial +0
    // of the channel sum: copying mono PCM directly would preserve -0.
    if (channels.length <= 2 && this.offset + frames <= this.buffer.length) {
      const out = this.buffer, start = this.offset, left = channels[0];
      if (channels.length === 1) {
        for (let i=0; i<frames; i++) out[start+i] = 0 + left[i];
      } else {
        const right = channels[1];
        for (let i=0; i<frames; i++) out[start+i] = (0 + left[i] + right[i])/2;
      }
      this.offset += frames;
      if (this.offset === out.length) this.emitBlock();
      return true;
    }
    for (let i=0; i<frames; i++) {
      let value=0;
      for (const channel of channels) value += channel[i];
      this.buffer[this.offset++] = value/channels.length;
      if (this.offset === this.buffer.length) this.emitBlock();
    }
    return true;
  }
}
registerProcessor('subtitle-capture', CaptureProcessor);
