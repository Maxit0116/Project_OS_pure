#include <node_api.h>

#import <AppKit/AppKit.h>

#include <stdlib.h>

typedef struct {
  int phase;
  int momentumPhase;
  double scrollingDeltaX;
  double scrollingDeltaY;
} TrackpadContactEvent;

static napi_threadsafe_function g_tsfn = NULL;
static id g_monitor = nil;

static void CallJs(napi_env env, napi_value js_cb, void* context, void* data) {
  TrackpadContactEvent* event = (TrackpadContactEvent*)data;
  if (env != NULL && js_cb != NULL && event != NULL) {
    napi_value payload;
    napi_value value;
    napi_create_object(env, &payload);

    napi_create_int32(env, event->phase, &value);
    napi_set_named_property(env, payload, "phase", value);
    napi_create_int32(env, event->momentumPhase, &value);
    napi_set_named_property(env, payload, "momentumPhase", value);
    napi_create_double(env, event->scrollingDeltaX, &value);
    napi_set_named_property(env, payload, "scrollingDeltaX", value);
    napi_create_double(env, event->scrollingDeltaY, &value);
    napi_set_named_property(env, payload, "scrollingDeltaY", value);

    napi_value undefined;
    napi_get_undefined(env, &undefined);
    napi_call_function(env, undefined, js_cb, 1, &payload, NULL);
  }
  free(event);
}

static napi_value Start(napi_env env, napi_callback_info info) {
  size_t argc = 1;
  napi_value argv[1];
  napi_get_cb_info(env, info, &argc, argv, NULL, NULL);
  if (argc < 1) {
    napi_throw_type_error(env, NULL, "trackpad contact start expects a callback");
    return NULL;
  }

  napi_valuetype type;
  napi_typeof(env, argv[0], &type);
  if (type != napi_function) {
    napi_throw_type_error(env, NULL, "trackpad contact start expects a callback");
    return NULL;
  }

  if (g_tsfn != NULL) {
    napi_release_threadsafe_function(g_tsfn, napi_tsfn_release);
    g_tsfn = NULL;
  }

  napi_value name;
  napi_create_string_utf8(env, "trackpad-contact", NAPI_AUTO_LENGTH, &name);
  napi_create_threadsafe_function(
      env, argv[0], NULL, name, 0, 1, NULL, NULL, NULL, CallJs, &g_tsfn);

  if (g_monitor == nil) {
    g_monitor = [NSEvent addLocalMonitorForEventsMatchingMask:NSEventMaskScrollWheel
                                                     handler:^NSEvent*(NSEvent* event) {
      if (g_tsfn == NULL) return event;
      TrackpadContactEvent* payload = (TrackpadContactEvent*)malloc(sizeof(TrackpadContactEvent));
      if (payload == NULL) return event;
      payload->phase = (int)event.phase;
      payload->momentumPhase = (int)event.momentumPhase;
      payload->scrollingDeltaX = event.scrollingDeltaX;
      payload->scrollingDeltaY = event.scrollingDeltaY;
      napi_call_threadsafe_function(g_tsfn, payload, napi_tsfn_nonblocking);
      return event;
    }];
  }

  napi_value undefined;
  napi_get_undefined(env, &undefined);
  return undefined;
}

static napi_value Stop(napi_env env, napi_callback_info info) {
  if (g_monitor != nil) {
    [NSEvent removeMonitor:g_monitor];
    g_monitor = nil;
  }
  if (g_tsfn != NULL) {
    napi_release_threadsafe_function(g_tsfn, napi_tsfn_release);
    g_tsfn = NULL;
  }
  napi_value undefined;
  napi_get_undefined(env, &undefined);
  return undefined;
}

static napi_value Init(napi_env env, napi_value exports) {
  napi_value startFn;
  napi_value stopFn;
  napi_create_function(env, "start", NAPI_AUTO_LENGTH, Start, NULL, &startFn);
  napi_create_function(env, "stop", NAPI_AUTO_LENGTH, Stop, NULL, &stopFn);
  napi_set_named_property(env, exports, "start", startFn);
  napi_set_named_property(env, exports, "stop", stopFn);
  return exports;
}

NAPI_MODULE(NODE_GYP_MODULE_NAME, Init)
