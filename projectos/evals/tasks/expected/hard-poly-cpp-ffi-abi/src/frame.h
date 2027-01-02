#ifndef FRAME_H
#define FRAME_H
#include <stdint.h>
#include <stddef.h>
#ifdef __cplusplus
extern "C" {
#endif
#pragma pack(push, 1)
typedef struct {
  uint16_t magic;
  uint8_t version;
  uint8_t flags;
  uint32_t length;
  uint32_t crc32;
} FrameHeader;
#pragma pack(pop)
int frame_header_encode(const FrameHeader *h, uint8_t out[12]);
int frame_header_decode(const uint8_t in[12], FrameHeader *h);
uint32_t frame_crc32(const uint8_t *data, size_t len);
#ifdef __cplusplus
}
#endif
#endif
