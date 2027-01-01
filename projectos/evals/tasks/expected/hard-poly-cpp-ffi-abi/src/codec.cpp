#include "frame.h"
static uint32_t crc_table[256];
static bool crc_ready = false;
static void crc_init() {
  for (uint32_t i = 0; i < 256; i++) {
    uint32_t c = i;
    for (int k = 0; k < 8; k++) c = (c & 1) ? (0xEDB88320u ^ (c >> 1)) : (c >> 1);
    crc_table[i] = c;
  }
  crc_ready = true;
}
extern "C" uint32_t frame_crc32(const uint8_t *data, size_t len) {
  if (!crc_ready) crc_init();
  uint32_t c = 0xFFFFFFFFu;
  for (size_t i = 0; i < len; i++) c = crc_table[(c ^ data[i]) & 0xFFu] ^ (c >> 8);
  return c ^ 0xFFFFFFFFu;
}
extern "C" int frame_header_encode(const FrameHeader *h, uint8_t out[12]) {
  if (!h || !out) return -1;
  out[0] = (uint8_t)(h->magic & 0xFF); out[1] = (uint8_t)((h->magic >> 8) & 0xFF);
  out[2] = h->version; out[3] = h->flags;
  out[4] = (uint8_t)(h->length & 0xFF); out[5] = (uint8_t)((h->length >> 8) & 0xFF);
  out[6] = (uint8_t)((h->length >> 16) & 0xFF); out[7] = (uint8_t)((h->length >> 24) & 0xFF);
  out[8] = (uint8_t)(h->crc32 & 0xFF); out[9] = (uint8_t)((h->crc32 >> 8) & 0xFF);
  out[10] = (uint8_t)((h->crc32 >> 16) & 0xFF); out[11] = (uint8_t)((h->crc32 >> 24) & 0xFF);
  return 0;
}
extern "C" int frame_header_decode(const uint8_t in[12], FrameHeader *h) {
  if (!in || !h) return -1;
  h->magic = (uint16_t)(in[0] | (in[1] << 8)); h->version = in[2]; h->flags = in[3];
  h->length = (uint32_t)in[4] | ((uint32_t)in[5] << 8) | ((uint32_t)in[6] << 16) | ((uint32_t)in[7] << 24);
  h->crc32 = (uint32_t)in[8] | ((uint32_t)in[9] << 8) | ((uint32_t)in[10] << 16) | ((uint32_t)in[11] << 24);
  return 0;
}
