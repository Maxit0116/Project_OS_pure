import type { CommitReplayFixtureDefinition } from "../../types.js";

/**
 * Multi-file Rust bug: checksum folds bytes with the wrong endianness and
 * incorrectly includes the length prefix twice.
 */
const parentFiles: Record<string, string> = {
  "Cargo.toml": `[package]
name = "frame_checksum"
version = "0.1.0"
edition = "2021"

[lib]
path = "src/lib.rs"
`,
  "src/lib.rs": `mod checksum;
mod frame;

pub use checksum::fold_bytes;
pub use frame::{decode_frame, encode_frame, Frame};
`,
  "src/checksum.rs": `/// Fold bytes into a 32-bit checksum.
pub fn fold_bytes(data: &[u8]) -> u32 {
    let mut acc: u32 = 0x811c_9dc5;
    for chunk in data.chunks(2) {
        // BUG: treats pairs as little-endian and xors length-derived padding.
        let word = if chunk.len() == 2 {
            u16::from_le_bytes([chunk[0], chunk[1]]) as u32
        } else {
            chunk[0] as u32
        };
        acc ^= word;
        acc = acc.wrapping_mul(0x0100_0193);
    }
    // BUG: mix in length twice.
    acc ^= data.len() as u32;
    acc ^= data.len() as u32;
    acc
}
`,
  "src/frame.rs": `use crate::checksum::fold_bytes;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Frame {
    pub payload: Vec<u8>,
    pub checksum: u32,
}

pub fn encode_frame(payload: &[u8]) -> Frame {
    // BUG: checksum includes an extra length prefix byte-string.
    let mut material = Vec::with_capacity(payload.len() + 4);
    material.extend_from_slice(&(payload.len() as u32).to_be_bytes());
    material.extend_from_slice(&(payload.len() as u32).to_be_bytes());
    material.extend_from_slice(payload);
    let checksum = fold_bytes(&material);
    Frame {
        payload: payload.to_vec(),
        checksum,
    }
}

pub fn decode_frame(frame: &Frame) -> bool {
    let mut material = Vec::with_capacity(frame.payload.len() + 4);
    material.extend_from_slice(&(frame.payload.len() as u32).to_be_bytes());
    material.extend_from_slice(&frame.payload);
    fold_bytes(&material) == frame.checksum
}
`,
};

const fixFiles: Record<string, string> = {
  ...parentFiles,
  "src/checksum.rs": `/// Fold bytes into a 32-bit checksum.
pub fn fold_bytes(data: &[u8]) -> u32 {
    let mut acc: u32 = 0x811c_9dc5;
    for chunk in data.chunks(2) {
        let word = if chunk.len() == 2 {
            u16::from_be_bytes([chunk[0], chunk[1]]) as u32
        } else {
            (chunk[0] as u32) << 8
        };
        acc ^= word;
        acc = acc.wrapping_mul(0x0100_0193);
    }
    acc ^= data.len() as u32;
    acc
}
`,
  "src/frame.rs": `use crate::checksum::fold_bytes;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Frame {
    pub payload: Vec<u8>,
    pub checksum: u32,
}

pub fn encode_frame(payload: &[u8]) -> Frame {
    let mut material = Vec::with_capacity(payload.len() + 4);
    material.extend_from_slice(&(payload.len() as u32).to_be_bytes());
    material.extend_from_slice(payload);
    let checksum = fold_bytes(&material);
    Frame {
        payload: payload.to_vec(),
        checksum,
    }
}

pub fn decode_frame(frame: &Frame) -> bool {
    let mut material = Vec::with_capacity(frame.payload.len() + 4);
    material.extend_from_slice(&(frame.payload.len() as u32).to_be_bytes());
    material.extend_from_slice(&frame.payload);
    fold_bytes(&material) == frame.checksum
}
`,
  "tests/verify.rs": `use frame_checksum::{decode_frame, encode_frame, fold_bytes};

#[test]
fn fold_is_endian_stable_for_known_vector() {
    let digest = fold_bytes(&[0x01, 0x02, 0x03]);
    // big-endian pairs: 0x0102, then 0x0300; length mixed once.
    let mut acc: u32 = 0x811c_9dc5;
    acc ^= 0x0102;
    acc = acc.wrapping_mul(0x0100_0193);
    acc ^= 0x0300;
    acc = acc.wrapping_mul(0x0100_0193);
    acc ^= 3;
    assert_eq!(digest, acc);
}

#[test]
fn encode_decode_roundtrip() {
    let frame = encode_frame(b"hello-frame");
    assert!(decode_frame(&frame));
    let mut broken = frame.clone();
    broken.checksum ^= 1;
    assert!(!decode_frame(&broken));
}
`,
};

export const rustChecksumFixture: CommitReplayFixtureDefinition = {
  id: "rust-checksum",
  name: "Rust frame checksum endianness",
  language: "rust",
  prompt:
    "Frame checksums fail round-trip verification. The fold should use big-endian 16-bit words, mix length once, and encode frames with a single length prefix. Fix the checksum path so verification passes.",
  requiredBinaries: ["cargo"],
  verify: {
    command: "cargo",
    args: ["test", "--tests", "--", "--nocapture"],
    timeoutMs: 120_000,
  },
  testPathGlobs: ["tests/**"],
  parentFiles,
  fixFiles,
};
