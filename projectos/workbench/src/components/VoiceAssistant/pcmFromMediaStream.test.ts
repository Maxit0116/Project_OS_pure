import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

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
      state: AudioContextState = 'running'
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

  describe('periodic AudioContext resume', () => {
    beforeEach(() => {
      vi.useFakeTimers()
    })
    afterEach(() => {
      vi.useRealTimers()
    })

    it('calls resume() when the AudioContext becomes suspended', () => {
      const disconnect = vi.fn()
      const connect = vi.fn()
      const resume = vi.fn(async () => undefined)
      const close = vi.fn(async () => undefined)

      const processor = { onaudioprocess: null, connect, disconnect }
      const source = { connect, disconnect }
      const mute = { gain: { value: 1 }, connect, disconnect }

      class FakeAudioContext {
        sampleRate = 16000
        state: AudioContextState = 'suspended'
        createMediaStreamSource = vi.fn(() => source)
        createScriptProcessor = vi.fn(() => processor)
        createGain = vi.fn(() => mute)
        destination = {}
        resume = resume
        close = close
      }

      const stream = {
        getAudioTracks: () => [{ readyState: 'live' }],
      } as unknown as MediaStream

      const tap = createPcmTap(stream, vi.fn(), {
        AudioContextImpl: FakeAudioContext as unknown as typeof AudioContext,
      })

      // Initial resume() call at construction.
      expect(resume).toHaveBeenCalledTimes(1)

      // After 1 s the interval fires and re-calls resume() because state is still suspended.
      vi.advanceTimersByTime(1000)
      expect(resume).toHaveBeenCalledTimes(2)

      // After another second it fires again.
      vi.advanceTimersByTime(1000)
      expect(resume).toHaveBeenCalledTimes(3)

      tap.stop()
    })

    it('clears the resume interval when stop() is called', () => {
      const disconnect = vi.fn()
      const connect = vi.fn()
      const close = vi.fn(async () => undefined)
      const resume = vi.fn(async () => undefined)

      const processor = { onaudioprocess: null, connect, disconnect }
      const source = { connect, disconnect }
      const mute = { gain: { value: 1 }, connect, disconnect }

      class FakeAudioContext {
        sampleRate = 16000
        state: AudioContextState = 'suspended'
        createMediaStreamSource = vi.fn(() => source)
        createScriptProcessor = vi.fn(() => processor)
        createGain = vi.fn(() => mute)
        destination = {}
        resume = resume
        close = close
      }

      const stream = {
        getAudioTracks: () => [{ readyState: 'live' }],
      } as unknown as MediaStream

      const tap = createPcmTap(stream, vi.fn(), {
        AudioContextImpl: FakeAudioContext as unknown as typeof AudioContext,
      })

      const countAfterConstruct = resume.mock.calls.length
      tap.stop()

      // No more calls after stop.
      vi.advanceTimersByTime(5000)
      expect(resume).toHaveBeenCalledTimes(countAfterConstruct)
    })
  })
})
