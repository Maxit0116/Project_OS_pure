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
  uint8_t *tmp = (uint8_t *)malloc(4 + len);
  if (!tmp) {
    return -1;
  }
  tmp[0] = version;
  tmp[1] = flags;
  tmp[2] = (uint8_t)(len & 0xFF);
  tmp[3] = (uint8_t)((len >> 8) & 0xFF);
  if (payload && len) {
    memcpy(tmp + 4, payload, len);
  }
  h.crc32 = frame_crc32(tmp, 4 + len);
  free(tmp);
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
  if (frame_crc32(buf, 12 + h->length) != h->crc32) {
    return -2;
  }
  return 0;
}
