CXX ?= g++
CC ?= gcc
CXXFLAGS ?= -std=c++17 -Wall -Wextra -Werror -O0 -g
CFLAGS ?= -std=c11 -Wall -Wextra -Werror -Wmisleading-indentation -O0 -g
.PHONY: check test clean
check:
	$(CXX) $(CXXFLAGS) -I src -fsyntax-only -c src/codec.cpp -o /tmp/x9c_codec.o
	rm -f /tmp/x9c_codec.o
	$(CC) $(CFLAGS) -I src -fsyntax-only -c src/bridge.c -o /tmp/x9c_bridge.o
	rm -f /tmp/x9c_bridge.o
	$(CC) $(CFLAGS) -I src -fsyntax-only -c src/test_abi.c -o /tmp/x9c_test.o
	rm -f /tmp/x9c_test.o
test: abi_test
	./abi_test
abi_test: src/codec.cpp src/bridge.c src/test_abi.c src/frame.h
	$(CXX) $(CXXFLAGS) -I src -c src/codec.cpp -o codec.o
	$(CC) $(CFLAGS) -I src -c src/bridge.c -o bridge.o
	$(CC) $(CFLAGS) -I src -c src/test_abi.c -o test_abi.o
	$(CXX) $(CXXFLAGS) -o $@ codec.o bridge.o test_abi.o
clean:
	rm -f *.o abi_test
