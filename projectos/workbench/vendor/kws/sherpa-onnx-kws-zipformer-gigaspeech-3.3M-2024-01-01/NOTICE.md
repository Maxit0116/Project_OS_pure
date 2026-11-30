# Third-party notice

This directory vendors the **int8** ONNX weights and tokens from:

**sherpa-onnx-kws-zipformer-gigaspeech-3.3M-2024-01-01**

- Upstream: https://github.com/k2-fsa/sherpa-onnx (Apache License 2.0)
- Release assets: https://github.com/k2-fsa/sherpa-onnx/releases/tag/kws-models
- Training reference: https://github.com/k2-fsa/icefall/pull/1428

The runtime that loads these weights is `@sherpaw/kws` (Apache License 2.0),
which embeds a sherpa-onnx WASM keyword-spotting build.

No proprietary or paid wake-word SDK is included.
