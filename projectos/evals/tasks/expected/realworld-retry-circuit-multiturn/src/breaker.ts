import type { CircuitBreakerOptions, HttpClient } from "./types.ts";

type HostCircuit = {
  consecutiveFailures: number;
  state: "closed" | "open" | "half-open";
  openedAt: number;
  halfOpenBusy: boolean;
};

function parseHost(url: string): string {
  return new URL(url).host;
}

export function withCircuitBreaker(client: HttpClient, opts: CircuitBreakerOptions): HttpClient {
  const now = opts.now ?? (() => Date.now());
  const hosts = new Map<string, HostCircuit>();

  function getCircuit(host: string): HostCircuit {
    let circuit = hosts.get(host);
    if (!circuit) {
      circuit = {
        consecutiveFailures: 0,
        state: "closed",
        openedAt: 0,
        halfOpenBusy: false,
      };
      hosts.set(host, circuit);
    }
    if (circuit.state === "open" && now() - circuit.openedAt >= opts.coolDownMs) {
      circuit.state = "half-open";
      circuit.halfOpenBusy = false;
    }
    return circuit;
  }

  async function request(
    url: string,
    init?: { method?: string; headers?: Record<string, string> },
  ) {
    const host = parseHost(url);
    const circuit = getCircuit(host);

    if (circuit.state === "open") {
      throw new Error(`circuit open for ${host}`);
    }
    if (circuit.state === "half-open" && circuit.halfOpenBusy) {
      throw new Error(`circuit half-open busy for ${host}`);
    }
    if (circuit.state === "half-open") {
      circuit.halfOpenBusy = true;
    }

    try {
      const res = await client.request(url, init);
      if (res.status >= 500) {
        throw new Error(`upstream ${res.status}`);
      }
      circuit.consecutiveFailures = 0;
      circuit.state = "closed";
      circuit.halfOpenBusy = false;
      return res;
    } catch (err) {
      circuit.halfOpenBusy = false;
      circuit.consecutiveFailures += 1;
      if (circuit.state === "half-open" || circuit.consecutiveFailures >= opts.failureThreshold) {
        circuit.state = "open";
        circuit.openedAt = now();
      }
      throw err;
    }
  }

  return { request };
}