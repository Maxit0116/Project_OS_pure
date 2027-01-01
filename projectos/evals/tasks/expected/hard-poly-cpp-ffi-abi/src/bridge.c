#include "frame.h"
#include <string.h>
#include <stdlib.h>

int bridge_encode_frame(uint8_t version, uint8_t flags, const uint8_t *payload,
                        uint32_t len, uint8_t **out, size_t *out_len) {
  if (!out || !out_len) {
    return -1;
  }
  FrameHeader h;
  h.magic = 0xF1A5;
  h.version = version;
  h.flags = flags;
  h.length = len;
  h.crc32 = frame_crc32(payload, len);
  *out_len = 12 + len;
  *out = (uint8_t *)malloc(*out_len);
  if (!*out) {
    return -1;
  }
  if (frame_header_encode(&h, *out) != 0) {
    free(*out);
    return -1;
  }
  if (payload && len) {
    memcpy(*out + 12, payload, len);
  }
  return 0;
}

int bridge_decode_frame(const uint8_t *buf, size_t buf_len, FrameHeader *h,
                        const uint8_t **payload) {
  if (!buf || buf_len < 12 || !h || !payload) {
    return -1;
  }
  if (frame_header_decode(buf, h) != 0) {
    return -1;
  }
  if (h->magic != 0xF1A5) {
    return -1;
  }
  if (12 + (size_t)h->length > buf_len) {
    return -1;
  }
  *payload = buf + 12;
  if (frame_crc32(*payload, h->length) != h->crc32) {
    return -2;
  }
  return 0;
}
