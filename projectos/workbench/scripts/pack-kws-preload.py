#!/usr/bin/env python3
"""Rebuild the vendored sherpa-onnx GigaSpeech int8 preload pack for @sherpaw/kws."""

from __future__ import annotations

import argparse
import json
import shutil
from pathlib import Path


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--model-dir",
        type=Path,
        required=True,
        help="Extracted sherpa-onnx-kws-zipformer-gigaspeech-3.3M-2024-01-01 directory",
    )
    parser.add_argument(
        "--out-dir",
        type=Path,
        required=True,
        help="Destination vendor directory",
    )
    args = parser.parse_args()

    model_dir: Path = args.model_dir
    out_dir: Path = args.out_dir
    out_dir.mkdir(parents=True, exist_ok=True)

    files = [
        (
            "/encoder.onnx",
            model_dir / "encoder-epoch-12-avg-2-chunk-16-left-64.int8.onnx",
        ),
        (
            "/decoder.onnx",
            model_dir / "decoder-epoch-12-avg-2-chunk-16-left-64.int8.onnx",
        ),
        (
            "/joiner.onnx",
            model_dir / "joiner-epoch-12-avg-2-chunk-16-left-64.int8.onnx",
        ),
        ("/tokens.txt", model_dir / "tokens.txt"),
    ]

    chunks: list[bytes] = []
    meta_files: list[dict[str, int | str]] = []
    offset = 0
    for virtual_name, path in files:
        if not path.is_file():
            raise SystemExit(f"missing model file: {path}")
        data = path.read_bytes()
        chunks.append(data)
        meta_files.append(
            {"filename": virtual_name, "start": offset, "end": offset + len(data)}
        )
        offset += len(data)
        print(f"{virtual_name}: {len(data)} bytes from {path.name}")

    (out_dir / "preload.data").write_bytes(b"".join(chunks))
    (out_dir / "preload.js.metadata").write_text(
        json.dumps({"files": meta_files, "remote_package_size": offset}),
        encoding="utf-8",
    )
    shutil.copyfile(model_dir / "tokens.txt", out_dir / "tokens.txt")
    print(f"wrote {offset} bytes to {out_dir / 'preload.data'}")


if __name__ == "__main__":
    main()
