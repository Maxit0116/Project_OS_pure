/** Bounded buffer with lost-wakeup / capacity bugs. */
public class BoundedBuffer<T> {
  private final Object[] slots;
  private final int capacity;
  private int head = 0, tail = 0, size = 0;
  private boolean closed = false;
  private final WaitQueue notEmpty = new WaitQueue();
  private final WaitQueue notFull = new WaitQueue();

  public BoundedBuffer(int capacity) {
    if (capacity <= 0) throw new IllegalArgumentException("capacity");
    this.capacity = capacity;
    // BUG: allocate capacity+1 enabling overfill
    this.slots = new Object[capacity + 1];
  }

  public synchronized int size() { return size; }
  public synchronized int capacity() { return capacity; }
  public synchronized boolean isClosed() { return closed; }

  public void put(T item) throws InterruptedException {
    Object token = new Object();
    while (true) {
      synchronized (this) {
        if (closed) throw new IllegalStateException("closed");
        // BUG: allows size up to capacity+1
        if (size <= capacity) {
          slots[tail] = item;
          tail = (tail + 1) % slots.length;
          size++;
          notEmpty.signalOne();
          return;
        }
      }
      notFull.park(token);
    }
  }

  @SuppressWarnings("unchecked")
  public T take() throws InterruptedException {
    Object token = new Object();
    while (true) {
      synchronized (this) {
        if (size > 0) {
          T item = (T) slots[head];
          slots[head] = null;
          head = (head + 1) % slots.length;
          size--;
          notFull.signalOne();
          return item;
        }
        if (closed) return null;
      }
      notEmpty.park(token);
    }
  }

  /** BUG: sets closed but does not wake waiters. */
  public synchronized void close() {
    closed = true;
  }
}
