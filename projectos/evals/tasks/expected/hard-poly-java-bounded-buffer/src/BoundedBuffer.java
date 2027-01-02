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
    this.slots = new Object[capacity];
  }

  public synchronized int size() { return size; }
  public synchronized int capacity() { return capacity; }
  public synchronized boolean isClosed() { return closed; }

  public void put(T item) throws InterruptedException {
    Object token = new Object();
    while (true) {
      synchronized (this) {
        if (closed) throw new IllegalStateException("closed");
        if (size < capacity) {
          slots[tail] = item;
          tail = (tail + 1) % capacity;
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
          head = (head + 1) % capacity;
          size--;
          notFull.signalOne();
          return item;
        }
        if (closed) return null;
      }
      notEmpty.park(token);
    }
  }

  public void close() {
    synchronized (this) {
      closed = true;
    }
    notEmpty.signalAll();
    notFull.signalAll();
  }
}
