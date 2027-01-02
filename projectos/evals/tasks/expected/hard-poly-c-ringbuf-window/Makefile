CC ?= gcc
CFLAGS ?= -std=c11 -Wall -Wextra -Werror -Wmisleading-indentation -O0 -g
SRC = src/ringbuf.c
HDR = src/ringbuf.h
TEST = src/test_ringbuf.c

.PHONY: check test clean

check:
	$(CC) $(CFLAGS) -fsyntax-only $(SRC) $(TEST)

test: ringbuf_test
	./ringbuf_test

ringbuf_test: $(SRC) $(HDR) $(TEST)
	$(CC) $(CFLAGS) -o $@ $(SRC) $(TEST)

clean:
	rm -f ringbuf_test
