#include "frame.h"
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
extern int bridge_encode_frame(uint8_t, uint8_t, const uint8_t *, uint32_t, uint8_t **, size_t *);
extern int bridge_decode_frame(const uint8_t *, size_t, FrameHeader *, const uint8_t **);
static int failures = 0;
#define EXPECT(c, m) do { if (!(c)) { fprintf(stderr, "FAIL: %s\n", m); failures++; } } while (0)
static void test_header_size(void) { EXPECT(sizeof(FrameHeader) == 12, "packed 12"); }
static void test_endian_roundtrip(void) {
  FrameHeader h = { .magic = 0xF1A5, .version = 2, .flags = 0x0A, .length = 0x01020304u, .crc32 = 0xA0B0C0D0u };
  uint8_t wire[12]; EXPECT(frame_header_encode(&h, wire) == 0, "enc");
  EXPECT(wire[0] == 0xA5 && wire[1] == 0xF1, "magic LE");
  EXPECT(wire[4] == 0x04 && wire[5] == 0x03 && wire[6] == 0x02 && wire[7] == 0x01, "len LE");
  FrameHeader back; EXPECT(frame_header_decode(wire, &back) == 0, "dec");
  EXPECT(back.magic == h.magic && back.length == h.length && back.crc32 == h.crc32, "fields");
}
static void test_bridge(void) {
  const uint8_t payload[] = {1,2,3,4,5}; uint8_t *frame = NULL; size_t flen = 0;
  EXPECT(bridge_encode_frame(1, 0, payload, 5, &frame, &flen) == 0, "encf");
  EXPECT(flen == 17, "size");
  FrameHeader h; const uint8_t *p = NULL;
  EXPECT(bridge_decode_frame(frame, flen, &h, &p) == 0, "decf");
  EXPECT(h.length == 5 && memcmp(p, payload, 5) == 0, "pay");
  EXPECT(h.crc32 == frame_crc32(payload, 5), "crc");
  free(frame);
}
int main(void) {
  test_header_size(); test_endian_roundtrip(); test_bridge();
  if (failures) { fprintf(stderr, "%d failure(s)\n", failures); return 1; }
  puts("ok"); return 0;
}
