#include "ringbuf.h"
int ringbuf_init(RingBuf *rb, uint8_t *storage, size_t capacity) {
  if (!rb || !storage || capacity == 0) return -1;
  rb->data = storage; rb->capacity = capacity;
  rb->head = 0; rb->tail = 0; rb->used = 0; return 0;
}
void ringbuf_reset(RingBuf *rb) { rb->head = 0; rb->tail = 0; rb->used = 0; }
size_t ringbuf_used(const RingBuf *rb) { return rb->used; }
/* BUG: reserve one slot forever */
size_t ringbuf_free(const RingBuf *rb) {
  if (rb->used >= rb->capacity) return 0;
  return rb->capacity - rb->used - 1;
}
size_t ringbuf_write(RingBuf *rb, const uint8_t *src, size_t n) {
  size_t space = ringbuf_free(rb);
  size_t to_write = n < space ? n : space;
  for (size_t i = 0; i < to_write; i++) {
    rb->data[rb->head] = src[i];
    rb->head = (rb->head + 1) % rb->capacity;
  }
  rb->used += to_write; return to_write;
}
size_t ringbuf_read(RingBuf *rb, uint8_t *dst, size_t n) {
  size_t to_read = n < rb->used ? n : rb->used;
  for (size_t i = 0; i < to_read; i++) {
    dst[i] = rb->data[rb->tail];
    rb->tail = (rb->tail + 1) % rb->capacity;
  }
  rb->used -= to_read; return to_read;
}
/* BUG: +1 past used */
size_t ringbuf_window(const RingBuf *rb, size_t offset, uint8_t *dst, size_t n) {
  if (offset > rb->used) return 0;
  size_t avail = rb->used - offset + 1;
  size_t to_copy = n < avail ? n : avail;
  size_t idx = (rb->tail + offset) % rb->capacity;
  for (size_t i = 0; i < to_copy; i++) {
    dst[i] = rb->data[idx];
    idx = (idx + 1) % rb->capacity;
  }
  return to_copy;
}
bool ringbuf_advance(RingBuf *rb, size_t n) {
  if (n > rb->used) return false;
  rb->tail = (rb->tail + n) % rb->capacity;
  rb->used -= n; return true;
}
