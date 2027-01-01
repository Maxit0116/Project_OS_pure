JAVAC ?= javac
JAVA ?= java
SRC = src/WaitQueue.java src/BoundedBuffer.java src/BufferTest.java
.PHONY: check test clean
check:
	$(JAVAC) -d build $(SRC)
test: check
	$(JAVA) -cp build BufferTest
clean:
	rm -rf build
