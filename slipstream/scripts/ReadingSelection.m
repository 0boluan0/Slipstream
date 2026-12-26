// AppKit invokes the service synchronously. Hand off only a copy of the text
// to the Electron main process. Never retain a pasteboard or wait for the UI.
#import <AppKit/AppKit.h>
#define NAPI_VERSION 8
#include <node_api.h>

@interface SlipstreamTextService : NSObject
@property(nonatomic, assign) napi_threadsafe_function handler;
@end

@implementation SlipstreamTextService

- (void)readSelection:(NSPasteboard *)board userData:(NSString *)data error:(NSString **)error {
  NSString *text = nil;
  if (self.handler && board && ![board.name isEqualToString:NSPasteboardNameGeneral]
      && board.pasteboardItems.count == 1) {
    text = [board stringForType:NSPasteboardTypeString];
  }
  if (!text.length || text.length > 10000 || !text.UTF8String
      || ![text stringByTrimmingCharactersInSet:NSCharacterSet.whitespaceAndNewlineCharacterSet].length) {
    if (error) *error = @"请选择一小段文字，再从「服务」打开。";
    return;
  }
  void *item = (__bridge_retained void *)[text copy];
  if (napi_call_threadsafe_function(self.handler, item, napi_tsfn_nonblocking) != napi_ok) {
    CFRelease(item);
    if (error) *error = @"同时打开的内容太多，请稍后再试。";
  }
}
@end

static void deliver(napi_env env, napi_value callback, void *context, void *data) {
  @autoreleasepool {
    // A process exit can release pending items with a null environment.
    NSString *text = (__bridge_transfer NSString *)data;
    if (!env || !callback) return;
    napi_value arg, receiver;
    size_t bytes = [text lengthOfBytesUsingEncoding:NSUTF8StringEncoding];
    if (napi_create_string_utf8(env, text.UTF8String, bytes, &arg) == napi_ok
        && napi_get_undefined(env, &receiver) == napi_ok) {
      napi_call_function(env, receiver, callback, 1, &arg, NULL);
    }
  }
}

static void stop(void *ptr) {
  @autoreleasepool {
    SlipstreamTextService *reader = (__bridge_transfer SlipstreamTextService *)ptr;
    if (NSApp.servicesProvider == reader) NSApp.servicesProvider = nil;
    napi_release_threadsafe_function(reader.handler, napi_tsfn_abort);
    reader.handler = NULL;
  }
}

static napi_value attach(napi_env env, napi_callback_info info) {
  @autoreleasepool {
    napi_value callback, name, result;
    napi_valuetype type;
    size_t count = 1;
    if (napi_get_cb_info(env, info, &count, &callback, NULL, NULL) != napi_ok || count != 1
        || napi_typeof(env, callback, &type) != napi_ok || type != napi_function) {
      napi_throw_type_error(env, NULL, "Expected a selection callback");
      return NULL;
    }
    napi_threadsafe_function handler;
    if (!NSThread.isMainThread || !NSApp || NSApp.servicesProvider
        || napi_create_string_utf8(env, "reader-service", NAPI_AUTO_LENGTH, &name) != napi_ok
        || napi_create_threadsafe_function(env, callback, NULL, name, 4, 1, NULL, NULL, NULL,
                                           deliver, &handler) != napi_ok) {
      napi_throw_error(env, NULL, "Cannot register a selection callback");
      return NULL;
    }
    SlipstreamTextService *reader = [SlipstreamTextService new];
    reader.handler = handler;
    void *ptr = (__bridge_retained void *)reader;
    if (napi_unref_threadsafe_function(env, handler) != napi_ok
        || napi_add_env_cleanup_hook(env, stop, ptr) != napi_ok) {
      stop(ptr);
      napi_throw_error(env, NULL, "Cannot set up selection cleanup");
      return NULL;
    }
    NSApp.servicesProvider = reader;
    napi_get_undefined(env, &result);
    return result;
  }
}

static napi_value init(napi_env env, napi_value exports) {
  napi_value registration;
  napi_create_function(env, "attach", NAPI_AUTO_LENGTH, attach, NULL, &registration);
  return registration;
}

NAPI_MODULE(reading_selection, init)
