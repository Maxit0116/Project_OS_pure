public class BufferTest {
  static int failures = 0;
  static void expect(boolean c, String m) {
    if (!c) { System.err.println("FAIL: " + m); failures++; }
  }

  static void testCapacityStrict() throws Exception {
    BoundedBuffer<Integer> b = new BoundedBuffer<>(2);
    b.put(1); b.put(2);
    expect(b.size() == 2, "size==2");
    // Attempt third put on another thread — must block, not overfill
    final boolean[] started = {false};
    final boolean[] finished = {false};
    Thread t = new Thread(() -> {
      try {
        started[0] = true;
        b.put(3);
        finished[0] = true;
      } catch (Exception ignored) {}
    });
    t.start();
    Thread.sleep(120);
    expect(started[0], "put started");
    expect(!finished[0], "third put must block when full");
    expect(b.size() == 2, "no overfill while blocked");
    expect(b.take() == 1, "take1");
    t.join(1000);
    expect(finished[0], "put completed after space");
    expect(b.size() <= 2, "capacity held");
    expect(b.take() == 2, "take2");
    expect(b.take() == 3, "take3");
  }

  static void testCloseUnblocks() throws Exception {
    BoundedBuffer<Integer> b = new BoundedBuffer<>(1);
    Thread t = new Thread(() -> {
      try {
        Integer v = b.take();
        expect(v == null, "closed take returns null");
      } catch (Exception e) { failures++; }
    });
    t.start();
    Thread.sleep(80);
    b.close();
    t.join(1000);
    expect(!t.isAlive(), "waiter unblocked by close");
  }

  static void testSignalAll() throws Exception {
    WaitQueue q = new WaitQueue();
    int[] woke = {0};
    Thread[] threads = new Thread[4];
    for (int i = 0; i < 4; i++) {
      threads[i] = new Thread(() -> {
        Object token = new Object();
        try { q.park(token); synchronized (woke) { woke[0]++; } }
        catch (InterruptedException e) { Thread.currentThread().interrupt(); }
      });
      threads[i].start();
    }
    Thread.sleep(100);
    q.signalAll();
    for (Thread th : threads) th.join(1000);
    expect(woke[0] == 4, "signalAll wakes everyone");
  }

  public static void main(String[] args) throws Exception {
    testCapacityStrict();
    testCloseUnblocks();
    testSignalAll();
    if (failures > 0) { System.err.println(failures + " failure(s)"); System.exit(1); }
    System.out.println("ok");
  }
}
