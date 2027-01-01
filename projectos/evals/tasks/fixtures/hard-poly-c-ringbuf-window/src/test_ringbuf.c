#include "ringbuf.h"
#include <stdio.h>
#include <string.h>
static int failures = 0;
#define EXPECT(cond, msg) do { if (!(cond)) { fprintf(stderr, "FAIL: %s\n", msg); failures++; } } while (0)
static void test_full_capacity_write(void) {
  uint8_t storage[8]; RingBuf rb; ringbuf_init(&rb, storage, 8);
  uint8_t src[8] = {1,2,3,4,5,6,7,8};
  EXPECT(ringbuf_write(&rb, src, 8) == 8, "full capacity write");
  EXPECT(ringbuf_used(&rb) == 8, "used");
  EXPECT(ringbuf_free(&rb) == 0, "free");
  uint8_t dst[8] = {0};
  EXPECT(ringbuf_read(&rb, dst, 8) == 8, "read");
  EXPECT(memcmp(src, dst, 8) == 0, "bytes");
}
static void test_wrap_and_window(void) {
  uint8_t storage[5]; RingBuf rb; ringbuf_init(&rb, storage, 5);
  uint8_t a[3] = {10,11,12}; uint8_t b[3] = {20,21,22}; uint8_t tmp[3];
  EXPECT(ringbuf_write(&rb, a, 3) == 3, "a");
  EXPECT(ringbuf_read(&rb, tmp, 2) == 2, "r2");
  EXPECT(ringbuf_write(&rb, b, 3) == 3, "b wrap");
  EXPECT(ringbuf_used(&rb) == 4, "used4");
  uint8_t win[4] = {0};
  EXPECT(ringbuf_window(&rb, 0, win, 4) == 4, "win4");
  EXPECT(win[0]==12 && win[1]==20 && win[2]==21 && win[3]==22, "order");
  uint8_t over[2] = {0xFF, 0xFF};
  EXPECT(ringbuf_window(&rb, 4, over, 1) == 0, "at used");
  EXPECT(ringbuf_window(&rb, 3, over, 2) == 1, "clamp");
  EXPECT(over[0] == 22, "last");
  EXPECT(ringbuf_advance(&rb, 4), "adv");
  EXPECT(ringbuf_used(&rb) == 0, "empty");
  EXPECT(!ringbuf_advance(&rb, 1), "past");
}
static void test_free_accounting(void) {
  uint8_t storage[4]; RingBuf rb; ringbuf_init(&rb, storage, 4);
  EXPECT(ringbuf_free(&rb) == 4, "init free");
  uint8_t x[2] = {1,2}; ringbuf_write(&rb, x, 2);
  EXPECT(ringbuf_free(&rb) == 2, "partial");
  ringbuf_write(&rb, x, 2);
  EXPECT(ringbuf_free(&rb) == 0, "full");
  EXPECT(ringbuf_write(&rb, x, 1) == 0, "reject");
}
int main(void) {
  test_full_capacity_write(); test_wrap_and_window(); test_free_accounting();
  if (failures) { fprintf(stderr, "%d failure(s)\n", failures); return 1; }
  puts("ok"); return 0;
}
