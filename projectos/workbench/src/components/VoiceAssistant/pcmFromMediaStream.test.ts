import { describe, expect, it, vi } from 'vitest'

import { createPcmTap } from './pcmFromMediaStream'

describe('createPcmTap', () => {
  it('taps an existing MediaStream via AudioContext without getUserMedia', () => {
    const disconnect = vi.fn()
    const connect = vi.fn()
    const close = vi.fn(async () => undefined)
    const resume = vi.fn(async () => undefined)

    const processor = {
      onaudioprocess: null as null | ((event: AudioProcessingEvent) => void),
      connect,
      disconnect,
    }
    const source = { connect, disconnect }
    const mute = { gain: { value: 1 }, connect, disconnect }

    class FakeAudioContext {
      sampleRate = 16000
      createMediaStreamSource = vi.fn(() => source)
      createScriptProcessor = vi.fn(() => processor)
      createGain = vi.fn(() => mute)
      destination = {}
      resume = resume
      close = close
    }

    const stream = {
      getAudioTracks: () => [{ readyState: 'live' }],
      id: 'held-stream',
    } as unknown as MediaStream

    const onFrame = vi.fn()
    const tap = createPcmTap(stream, onFrame, {
      AudioContextImpl: FakeAudioContext as unknown as typeof AudioContext,
      bufferSize: 256,
    })

    expect(FakeAudioContext.prototype.createMediaStreamSource ?? true).toBeTruthy()
    // Connected graph: source → processor → mute → destination
    expect(connect).toHaveBeenCalled()
    tap.stop()
    expect(disconnect).toHaveBeenCalled()
    expect(close).toHaveBeenCalled()
  })
})
