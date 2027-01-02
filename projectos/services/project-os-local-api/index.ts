/**
 * project-os-local-api HTTP route modules (V29+).
 *
 * Additive surface alongside the IPC {@link ../project-os-local-api.js}
 * ProjectOSLocalApi class. Route modules stay in this directory so parallel
 * milestones can own files without editing the large LocalApi class.
 */

export {
  HARNESS_DISPATCH_PATH,
  HARNESS_ENGINES_PATH,
  HarnessDispatchBodySchema,
  handleGetHarnessEngines,
  handlePostHarnessDispatch,
  registerHarnessDispatchRoutes,
  validateWorkspaceRoot,
} from "./harness-dispatch-routes.js";
export type {
  HarnessDispatchBody,
  HarnessDispatchJsonResponse,
  HarnessDispatchRouteDeps,
  HarnessEnginesResponse,
  LocalApiRouteRegistrar,
  WorkspaceRootValidation,
} from "./harness-dispatch-routes.js";

export {
  LocalApiHttpRouter,
  createLocalApiHttpServer,
  registerOrganizationV2Routes,
} from "./router.js";
export type {
  LocalApiHttpMethod,
  LocalApiHttpServerHandle,
  LocalApiHttpServerOptions,
  LocalApiRouteHandler,
  OrganizationV2RouteDeps,
  OrganizationV2RouteState,
} from "./router.js";
