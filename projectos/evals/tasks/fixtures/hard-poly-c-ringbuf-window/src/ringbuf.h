#ifndef RINGBUF_H
#define RINGBUF_H
#include <stddef.h>
#include <stdint.h>
#include <stdbool.h>
typedef struct {
  uint8_t *data;
  size_t capacity;
  size_t head;
  size_t tail;
  size_t used;
} RingBuf;
int ringbuf_init(RingBuf *rb, uint8_t *storage, size_t capacity);
void ringbuf_reset(RingBuf *rb);
size_t ringbuf_used(const RingBuf *rb);
size_t ringbuf_free(const RingBuf *rb);
size_t ringbuf_write(RingBuf *rb, const uint8_t *src, size_t n);
size_t ringbuf_read(RingBuf *rb, uint8_t *dst, size_t n);
size_t ringbuf_window(const RingBuf *rb, size_t offset, uint8_t *dst, size_t n);
bool ringbuf_advance(RingBuf *rb, size_t n);
#endif
