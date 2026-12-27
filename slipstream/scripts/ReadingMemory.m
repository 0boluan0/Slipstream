// macOS reports system pressure, never application contents or process lists.
// Both the dispatch source and its cleanup run on Electron's main thread.
#import <Foundation/Foundation.h>
#include <sys/sysctl.h>
#define NAPI_VERSION 8
#include <node_api.h>

static void deliver(napi_env env, napi_value callback, void *context, void *data) {
  if (!env || !callback) return;
  napi_value value, receiver;
  if (napi_get_boolean(env, data != NULL, &value) == napi_ok
      && napi_get_undefined(env, &receiver) == napi_ok) {
    napi_call_function(env, receiver, callback, 1, &value, NULL);
  }
}

static void stop(void *ptr) {
  dispatch_source_t source = (__bridge_transfer dispatch_source_t)ptr;
  dispatch_source_cancel(source);
  napi_release_threadsafe_function(dispatch_get_context(source), napi_tsfn_abort);
}

static napi_value monitor(napi_env env, napi_callback_info info) {
  napi_value callback, name, result;
  napi_valuetype type;
  size_t count = 1;
  if (napi_get_cb_info(env, info, &count, &callback, NULL, NULL) != napi_ok || count != 1
      || napi_typeof(env, callback, &type) != napi_ok || type != napi_function) {
    napi_throw_type_error(env, NULL, "Expected a memory pressure callback");
    return NULL;
  }
  napi_threadsafe_function handler;
  if (!NSThread.isMainThread
      || napi_create_string_utf8(env, "reader-memory", NAPI_AUTO_LENGTH, &name) != napi_ok
      || napi_create_threadsafe_function(env, callback, NULL, name, 0, 1, NULL, NULL, NULL,
                                         deliver, &handler) != napi_ok) {
    napi_throw_error(env, NULL, "Cannot register the memory pressure callback");
    return NULL;
  }
  const unsigned long high = DISPATCH_MEMORYPRESSURE_WARN | DISPATCH_MEMORYPRESSURE_CRITICAL;
  dispatch_source_t source = dispatch_source_create(DISPATCH_SOURCE_TYPE_MEMORYPRESSURE, 0,
      high | DISPATCH_MEMORYPRESSURE_NORMAL, dispatch_get_main_queue());
  if (!source) {
    napi_release_threadsafe_function(handler, napi_tsfn_abort);
    napi_throw_error(env, NULL, "Cannot observe memory pressure");
    return NULL;
  }
  dispatch_set_context(source, handler);
  __weak dispatch_source_t weakSource = source;
  dispatch_source_set_event_handler(source, ^{
    dispatch_source_t live = weakSource;
    if (!live || dispatch_source_testcancel(live)) return;
    static char active;
    void *event = (dispatch_source_get_data(live) & high) ? &active : NULL;
    napi_call_threadsafe_function(handler, event, napi_tsfn_nonblocking);
  });
  dispatch_activate(source);
  void *ptr = (__bridge_retained void *)source;
  if (napi_unref_threadsafe_function(env, handler) != napi_ok
      || napi_add_env_cleanup_hook(env, stop, ptr) != napi_ok) {
    stop(ptr);
    napi_throw_error(env, NULL, "Cannot set up memory pressure cleanup");
    return NULL;
  }
  napi_get_undefined(env, &result);
  return result;
}

// XNU converts this read-only value to a dispatch level. Availability is
// optional. Keep the notification path on systems without this query.
static napi_value level(napi_env env, napi_callback_info info) {
  uint32_t mask = 0;
  size_t size = sizeof(mask);
  napi_value result;
  if (sysctlbyname("kern.memorystatus_vm_pressure_level", &mask, &size, NULL, 0) == 0
      && size == sizeof(mask)) {
    const char *name = mask & DISPATCH_MEMORYPRESSURE_CRITICAL ? "critical" :
        mask & DISPATCH_MEMORYPRESSURE_WARN ? "warning" : "normal";
    if (napi_create_string_utf8(env, name, NAPI_AUTO_LENGTH, &result) == napi_ok) return result;
  }
  napi_get_undefined(env, &result);
  return result;
}

static napi_value init(napi_env env, napi_value exports) {
  napi_value registration;
  napi_create_function(env, "monitor", NAPI_AUTO_LENGTH, monitor, NULL, &registration);
  napi_value sample;
  if (napi_create_function(env, "level", NAPI_AUTO_LENGTH, level, NULL, &sample) == napi_ok) {
    napi_set_named_property(env, registration, "level", sample);
  }
  return registration;
}

NAPI_MODULE(reading_memory, init)
