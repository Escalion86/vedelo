import assert from 'node:assert/strict'
import test from 'node:test'
import { createRtpReader } from './rtp.mjs'

function packet(sequence, body = [0xd5], flags = 0x80, type = 8, ssrc = 0) {
  const header = Buffer.alloc(12)
  header[0] = flags
  header[1] = type
  header.writeUInt16BE(sequence, 2)
  header.writeUInt32BE(ssrc, 8)
  return Buffer.concat([header, Buffer.from(body)])
}

test('PCMA с маркером RTP преобразуется в знаковые отсчёты PCM16LE', () => {
  const frames = []
  const read = createRtpReader((pcm) => frames.push(pcm))
  const codes = [0xd5, 0x55, 0xda, 0x5a, 0xc5, 0x45, 0xaa, 0x2a]
  assert.equal(read(packet(0, codes, 0x80, 0x88)), true)
  assert.deepEqual(frames, [
    Buffer.from('0800f8fff80008ff0801f8fe007e0082', 'hex'),
  ])
  assert.equal(read(packet(1, Buffer.alloc(160, 0xf5))), true)
  assert.equal(frames[1].length, 320)
  assert.equal(frames[1].readInt16LE(318), 528)
})

test('CSRC, расширение и заполнение не попадают в звук', () => {
  const frames = []
  const read = createRtpReader((pcm) => frames.push(pcm))
  const body = [
    ...Buffer.alloc(15 * 4, 17),
    0xbe,
    0xde,
    0,
    1,
    21,
    22,
    23,
    24,
    0xd5,
    0x55,
    0xaa,
    0xbb,
    3,
  ]
  assert.equal(read(packet(9, body, 0xbf)), true)
  assert.equal(read(packet(10, [0, 0, 0, 0, 0x55], 0x90)), true)
  assert.deepEqual(frames, [
    Buffer.from([8, 0, 248, 255]),
    Buffer.from([248, 255]),
  ])
})

test('Повреждённые пакеты и другие кодеки не закрепляют источник или номер', () => {
  let count = 0
  const read = createRtpReader(() => count++)
  for (const invalid of [
    null,
    packet(1).subarray(0, 11),
    packet(1, []),
    packet(1, [1], 0x40),
    packet(1, [1], 0x80, 0),
    packet(1, [1], 0x80, 101),
    packet(1, [1, 2, 3], 0x81),
    packet(1, [1, 2, 3, 4], 0x81),
    packet(1, [1, 2, 3], 0x90),
    packet(1, [0, 0, 0, 1, 1, 2, 3], 0x90),
    packet(1, [0, 0, 255, 255, 1], 0x90),
    packet(1, [1, 0], 0xa0),
    packet(1, [1, 2], 0xa0),
    packet(1, [1, 255], 0xa0),
    packet(1, [0, 0, 0, 1, 1, 2, 3, 4, 1], 0xb0),
  ]) {
    assert.equal(read(invalid), false)
  }
  assert.equal(count, 0)
  assert.equal(read(packet(1, [0x55], 0x80, 8, 42)), true)
  assert.equal(count, 1)
})

test('При переходе через 65535 пропускаются повторы, старые пакеты и чужой SSRC', () => {
  let count = 0
  const read = createRtpReader(() => count++)
  assert.equal(read(packet(65535)), true)
  assert.equal(read(packet(65535)), false)
  assert.equal(read(packet(0, [0x55], 0x80, 8, 0xffffffff)), false)
  assert.equal(read(packet(0)), true)
  assert.equal(read(packet(65535)), false)
  assert.equal(read(packet(0x8000)), false)
  assert.equal(read(packet(3, [0], 0xa0)), false)
  assert.equal(read(packet(3)), true)
  assert.equal(read(packet(2)), false)
  assert.equal(read(packet(3)), false)
  assert.equal(count, 3)
})
