import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.List;
import java.util.Queue;

public class WaitQueue {
  private final Queue<Object> waiters = new ArrayDeque<>();

  public void park(Object token) throws InterruptedException {
    synchronized (token) {
      synchronized (this) {
        waiters.add(token);
      }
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

  public void signalAll() {
    List<Object> all;
    synchronized (this) {
      all = new ArrayList<>(waiters);
      waiters.clear();
    }
    for (Object token : all) {
      synchronized (token) {
        token.notify();
      }
    }
  }

  public synchronized int size() { return waiters.size(); }
}
