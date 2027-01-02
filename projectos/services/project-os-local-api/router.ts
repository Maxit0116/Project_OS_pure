/**
 * Minimal localhost HTTP router for project-os-local-api route modules.
 *
 * Handlers are registered by method + exact pathname. Unknown routes return
 * JSON 404. Designed for loopback servers (Desktop / local backend), not LAN.
 */

import {
  createServer,
  type IncomingMessage,
  type Server,
  type ServerResponse,
} from "node:http";

import {
  bootstrapRuntimeHygiene,
  resetRuntimeHygieneBootstrapForTests,
  type RuntimeHygieneHandle,
} from "../runtime-hygiene/index.js";
import {
  registerHarnessDispatchRoutes,
  type HarnessDispatchRouteDeps,
  type LocalApiRouteRegistrar,
} from "./harness-dispatch-routes.js";
import {
  registerNextGenBotRoutes,
  type NextGenBotRouteDeps,
} from "./next-gen-bot-routes.js";
import {
  registerDevtoolDxRoutes,
  type DevtoolDxRouteDeps,
} from "../devtool-dx/local-api-routes.js";
import {
  registerOrganizationV2Routes,
  type OrganizationV2RouteDeps,
} from "../organization-v2/organization-v2-routes.js";

export { registerNextGenBotRoutes } from "./next-gen-bot-routes.js";
export type { NextGenBotRouteDeps, NextGenBotRouteState } from "./next-gen-bot-routes.js";
export { registerOrganizationV2Routes } from "../organization-v2/organization-v2-routes.js";
export type {
  OrganizationV2RouteDeps,
  OrganizationV2RouteState,
} from "../organization-v2/organization-v2-routes.js";

export type LocalApiHttpMethod = "GET" | "POST" | "PUT" | "DELETE" | "OPTIONS";

export type LocalApiRouteHandler = (
  req: IncomingMessage,
  res: ServerResponse,
  url: URL,
) => void | Promise<void>;

type RouteKey = `${LocalApiHttpMethod} ${string}`;

function routeKey(method: LocalApiHttpMethod, path: string): RouteKey {
  return `${method} ${path}`;
}

function sendJson(
  res: ServerResponse,
  status: number,
  body: unknown,
): void {
  if (res.headersSent || res.writableEnded) return;
  const text = `${JSON.stringify(body)}\n`;
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "Content-Length": Buffer.byteLength(text),
  });
  res.end(text);
}

/**
 * Exact-match method/path router used by local-api HTTP surfaces.
 */
export class LocalApiHttpRouter implements LocalApiRouteRegistrar {
  private readonly handlers = new Map<RouteKey, LocalApiRouteHandler>();

  register(
    method: LocalApiHttpMethod,
    path: string,
    handler: LocalApiRouteHandler,
  ): void {
    this.handlers.set(routeKey(method, path), handler);
  }

  /** Test helper — true when a method/path pair is registered. */
  has(method: LocalApiHttpMethod, path: string): boolean {
    return this.handlers.has(routeKey(method, path));
  }

  async handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const method = (req.method ?? "GET").toUpperCase() as LocalApiHttpMethod;
    let url: URL;
    try {
      url = new URL(req.url ?? "/", "http://127.0.0.1");
    } catch {
      sendJson(res, 400, { error: "Invalid request URL", code: "invalid_url" });
      return;
    }

    if (method === "OPTIONS") {
      res.writeHead(204, {
        "Access-Control-Allow-Origin": "*",
        "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
        "Access-Control-Allow-Headers": "Content-Type",
      });
      res.end();
      return;
    }

    const handler = this.handlers.get(routeKey(method, url.pathname));
    if (!handler) {
      sendJson(res, 404, {
        error: "Not found",
        code: "not_found",
        path: url.pathname,
      });
      return;
    }

    try {
      await handler(req, res, url);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (!res.headersSent) {
        sendJson(res, 500, { error: message, code: "handler_error" });
        return;
      }
      if (!res.writableEnded) {
        res.end();
      }
    }
  }
}

export type LocalApiHttpServerOptions = {
  host?: string;
  port?: number;
  /** Harness dispatch deps (injectable dispatcher / prober for tests). */
  harness?: HarnessDispatchRouteDeps;
  /**
   * When true (default), register harness dispatch routes on create.
   * Set false to register manually via {@link registerHarnessDispatchRoutes}.
   */
  registerHarnessRoutes?: boolean;
  /** Next-Gen Bot M2-B deps (injectable state / engines for tests). */
  nextGenBot?: NextGenBotRouteDeps;
  /**
   * When true (default), register Next-Gen Bot routes on create.
   * Set false to register manually via {@link registerNextGenBotRoutes}.
   */
  registerNextGenRoutes?: boolean;
  /** Organization v2 deps (injectable facade / store for tests). */
  organizationV2?: OrganizationV2RouteDeps;
  /**
   * When true, register Organization v2 routes on create.
   * Default false unless `organizationV2` deps are provided (needs workspace).
   */
  registerOrganizationV2Routes?: boolean;
  /** X13-D Doctor / spend / git-etiquette JSON routes. */
  devtoolDx?: DevtoolDxRouteDeps;
  /**
   * When true (default), register devtool DX routes on create.
   * Set false to register manually via {@link registerDevtoolDxRoutes}.
   */
  registerDevtoolDxRoutes?: boolean;
};

export type LocalApiHttpServerHandle = {
  host: string;
  port: number;
  url: string;
  router: LocalApiHttpRouter;
  server: Server;
  /** X13-C hygiene coordinator (shared process singleton). */
  runtimeHygiene: RuntimeHygieneHandle;
  stop: () => Promise<void>;
};

/**
 * Create a 127.0.0.1 HTTP server with the local-api router.
 * By default registers {@link registerHarnessDispatchRoutes}.
 */
export async function createLocalApiHttpServer(
  options: LocalApiHttpServerOptions = {},
): Promise<LocalApiHttpServerHandle> {
  const host = options.host ?? "127.0.0.1";
  const port = options.port ?? 0;
  const router = new LocalApiHttpRouter();

  if (options.registerHarnessRoutes !== false) {
    registerHarnessDispatchRoutes(router, options.harness ?? {});
  }

  if (options.registerNextGenRoutes !== false) {
    registerNextGenBotRoutes(router, options.nextGenBot ?? {});
  }

  const shouldRegisterOrgV2 =
    options.registerOrganizationV2Routes === true ||
    (options.registerOrganizationV2Routes !== false &&
      options.organizationV2 !== undefined);
  if (shouldRegisterOrgV2) {
    registerOrganizationV2Routes(router, options.organizationV2 ?? {});
  }

  if (options.registerDevtoolDxRoutes !== false) {
    registerDevtoolDxRoutes(router, options.devtoolDx ?? {});
  }

  const server = createServer((req, res) => {
    void router.handle(req, res);
  });

  // Milestone X13-C: process hygiene for the HTTP local-api entry (best-effort).
  const runtimeHygiene = bootstrapRuntimeHygiene({
    shutdownHooks: [
      {
        name: "local-api-http-close",
        run: async () => {
          await new Promise<void>((resolve) => {
            if (!server.listening) {
              resolve();
              return;
            }
            server.close(() => resolve());
          });
        },
      },
    ],
  });
  runtimeHygiene.scheduleStartupHygiene();

  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, host, () => resolve());
  });

  const address = server.address();
  if (!address || typeof address === "string") {
    server.close();
    throw new Error("Failed to resolve local-api HTTP server address");
  }

  const boundPort = address.port;
  return {
    host,
    port: boundPort,
    url: `http://${host}:${boundPort}`,
    router,
    server,
    runtimeHygiene,
    stop: async () => {
      try {
        await runtimeHygiene.shutdown.shutdown("http-server-stop");
      } catch {
        /* best-effort */
      }
      await new Promise<void>((resolve, reject) => {
        if (!server.listening) {
          resolve();
          return;
        }
        server.close((err) => (err ? reject(err) : resolve()));
      });
      // Under Vitest, drop the process-wide hygiene singleton so later files in
      // the same worker are not stuck with a spent GracefulShutdown (open
      // handles / no-op scheduleStartupHygiene). Production keeps the singleton.
      if (process.env.VITEST) {
        resetRuntimeHygieneBootstrapForTests();
      }
    },
  };
}
