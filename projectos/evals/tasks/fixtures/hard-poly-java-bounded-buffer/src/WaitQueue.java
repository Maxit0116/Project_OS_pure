import java.util.ArrayDeque;
import java.util.Queue;

/** Simple waiter registry — BUG: signalAll clears without waking all parked. */
public class WaitQueue {
  private final Queue<Object> waiters = new ArrayDeque<>();

  public void park(Object token) throws InterruptedException {
    synchronized (token) {
      waiters.add(token);
      token.wait();
    }
  }

  public void signalOne() {
    Object token;
    synchronized (this) {
      token = waiters.poll();
    }
    if (token != null) {
      synchronized (token) {
        token.notify();
      }
    }
  }

  /** BUG: only notifies the first waiter then clears the rest silently. */
  public void signalAll() {
    Object first;
    synchronized (this) {
      first = waiters.poll();
      waiters.clear();
    }
    if (first != null) {
      synchronized (first) {
        first.notify();
      }
    }
  }

  public synchronized int size() { return waiters.size(); }
}
