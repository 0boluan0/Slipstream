// Test sender only. The installed application never creates a pasteboard.
#import <AppKit/AppKit.h>
#define NAPI_VERSION 8
#include <node_api.h>

@protocol TextRecipient
- (void)readSelection:(NSPasteboard *)board userData:(NSString *)data error:(NSString **)error;
@end

static napi_value sendFixture(napi_env env, napi_callback_info info) {
  @autoreleasepool {
    id<TextRecipient> reader = NSApp.servicesProvider;
    if (!reader) {
      napi_throw_error(env, NULL, "No service provider");
      return NULL;
    }
    NSString *longText = [@"x" stringByPaddingToLength:10001 withString:@"z" startingAtIndex:0];
    NSInteger rejected = 0;
    for (NSString *text in @[ @"Compare the two readings of Δx.\nΔx = 2λ. 🏁", @"  ", longText, @"" ]) {
      NSPasteboard *board = [NSPasteboard pasteboardWithUniqueName];
      [board clearContents];
      if (text.length) [board setString:text forType:NSPasteboardTypeString];
      NSString *error = nil;
      [reader readSelection:board userData:nil error:&error];
      if (error != nil) rejected++;
      [board releaseGlobally];
    }
    napi_value count;
    napi_create_int32(env, (int)rejected, &count);
    return count;
  }
}

static napi_value init(napi_env env, napi_value exports) {
  napi_value send;
  napi_create_function(env, "sendFixture", NAPI_AUTO_LENGTH, sendFixture, NULL, &send);
  return send;
}

NAPI_MODULE(send_selection, init)
