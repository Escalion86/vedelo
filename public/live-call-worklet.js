// Web Audio микширует источники в один монофонический вход.
// Выход остаётся нулевым, чтобы микрофон не звучал в динамиках.
class LiveCallProcessor extends AudioWorkletProcessor {
  process(inputs) {
    const samples = inputs[0][0]
    if (samples) this.port.postMessage(samples)
    return true
  }
}

registerProcessor('live-call', LiveCallProcessor)
