/**
 * Close process-wide handles that X13-C/D singletons can leave in a Vitest
 * worker after each file (ProxyAgent sockets, hygiene shutdown state, shared
 * debug log HTTP server). Graph CI has been observed to finish nearly every
 * test file then hang until cancelled when these stay open.
 */
import { afterAll } from "vitest";

afterAll(() => {
  try {
    // Sync import path via require-like dynamic import is async; use thenable
    // without blocking the afterAll microtask queue forever.
    void import("../services/runtime-hygiene/provider-proxy-dispatch.js")
      .then((mod) => {
        mod.resetProviderProxyDispatcherCacheForTests();
      })
      .catch(() => undefined);

    void import("../services/runtime-hygiene/process-bootstrap.js")
      .then((mod) => {
        mod.resetRuntimeHygieneBootstrapForTests();
      })
      .catch(() => undefined);

    void import("../services/debug-log-server.js")
      .then((mod) => mod.resetSharedDebugLogServerForTests())
      .catch(() => undefined);
  } catch {
    /* ignore */
  }
});
