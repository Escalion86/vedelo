// G.711 A-law (8 kHz, mono). Undo the alternating bit inversion and expand
// each code to a signed 16-bit sample once, outside the audio receive loop.
const alaw = new Int16Array(256)
for (let code = 0; code < alaw.length; code++) {
  const value = code ^ 0x55
  const segment = (value >> 4) & 7
  const base = ((value & 15) << 4) + 8
  const magnitude = segment === 0 ? base : (base + 256) << (segment - 1)
  alaw[code] = value & 0x80 ? magnitude : -magnitude
}

// One reader per call. The UDP listener verifies the sender before dispatch.
export function createRtpReader(onPcm) {
  let source
  let lastSequence
  return (packet) => {
    if (!Buffer.isBuffer(packet) || packet.length < 13) return false
    const flags = packet[0]
    if (flags >> 6 !== 2 || (packet[1] & 0x7f) !== 8) return false

    let start = 12 + 4 * (flags & 15) // Fixed header and CSRC list
    let end = packet.length
    if (flags & 0x20) {
      const padding = packet[end - 1]
      if (!padding) return false
      end -= padding
    }
    if (flags & 0x10) {
      if (start + 4 > end) return false
      // Extension length counts 32-bit words after its four-byte header.
      start += 4 + 4 * packet.readUInt16BE(start + 2)
    }
    if (start >= end) return false

    const ssrc = packet.readUInt32BE(8)
    const sequence = packet.readUInt16BE(2)
    if (source !== undefined) {
      if (source !== ssrc) return false
      // Accept forward progress across 65535 -> 0, including packet loss.
      const delta = (sequence - lastSequence) & 0xffff
      if (delta === 0 || delta >= 0x8000) return false
    }
    source = ssrc
    lastSequence = sequence

    const pcm = Buffer.alloc((end - start) * 2)
    for (let i = start; i < end; i++) {
      pcm.writeInt16LE(alaw[packet[i]], (i - start) * 2)
    }
    onPcm(pcm)
    return true
  }
}
