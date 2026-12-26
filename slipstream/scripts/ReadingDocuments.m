// Metadata only. macOS can suspend a read of a dataless document for minutes.
// Only a separate user action may request its contents from the file provider.
#import <Foundation/Foundation.h>
#include <sys/stat.h>
#include <sys/param.h>
#include <string.h>
#define NAPI_VERSION 8
#include <node_api.h>

typedef struct {
    char path[MAXPATHLEN];
    const char *state;
} Entry;

typedef struct {
    napi_async_work work;
    napi_deferred result;
    bool download;
    uint32_t count;
    Entry entries[];
} Batch;

static const char *inspect(const char *path, bool download) {
    struct stat info;
    if (lstat(path, &info) || !S_ISREG(info.st_mode)) return "unavailable";
    if (!(info.st_flags & SF_DATALESS)) return "local";
    if (download) {
        NSURL *url = [NSURL fileURLWithFileSystemRepresentation:path isDirectory:NO relativeToURL:nil];
        if (url && [[NSFileManager defaultManager] startDownloadingUbiquitousItemAtURL:url error:nil]) {
            return "requested";
        }
    }
    return "deferred";
}

static void run(napi_env env, void *data) {
    Batch *batch = data;
    @autoreleasepool {
        for (uint32_t i = 0; i < batch->count; ++i) {
            Entry *entry = &batch->entries[i];
            entry->state = inspect(entry->path, batch->download);
        }
    }
}

static bool results(napi_env env, Batch *batch, napi_value *array) {
    if (napi_create_array_with_length(env, batch->count, array) != napi_ok) return false;
    for (uint32_t i = 0; i < batch->count; ++i) {
        napi_value value;
        if (napi_create_string_utf8(env, batch->entries[i].state, NAPI_AUTO_LENGTH, &value) != napi_ok
            || napi_set_element(env, *array, i, value) != napi_ok) return false;
    }
    return true;
}

static void complete(napi_env env, napi_status status, void *data) {
    Batch *batch = data;
    napi_value value;
    if (status == napi_ok && results(env, batch, &value)) {
        napi_resolve_deferred(env, batch->result, value);
    } else if (napi_create_string_utf8(env, "document-status-unavailable", NAPI_AUTO_LENGTH, &value) == napi_ok) {
        napi_reject_deferred(env, batch->result, value);
    }
    napi_delete_async_work(env, batch->work);
    free(batch);
}

static bool readPath(napi_env env, napi_value array, uint32_t index, char *path) {
    napi_value item;
    size_t length = 0, copied = 0;
    return napi_get_element(env, array, index, &item) == napi_ok
        && napi_get_value_string_utf8(env, item, NULL, 0, &length) == napi_ok
        && length > 1 && length < MAXPATHLEN
        && napi_get_value_string_utf8(env, item, path, MAXPATHLEN, &copied) == napi_ok
        && path[0] == '/' && length == copied && length == strlen(path);
}

static napi_value start(napi_env env, napi_callback_info info) {
    napi_value args[2], promise, label;
    size_t argc = 2;
    uint32_t count;
    bool download;
    if (napi_get_cb_info(env, info, &argc, args, NULL, NULL) != napi_ok || argc != 2
        || napi_get_value_bool(env, args[1], &download) != napi_ok
        || napi_get_array_length(env, args[0], &count) != napi_ok || !count || count > 128) {
        napi_throw_type_error(env, NULL, "Invalid document inspection");
        return NULL;
    }
    Batch *batch = calloc(1, sizeof(Batch) + count * sizeof(Entry));
    if (!batch) {
        napi_throw_error(env, NULL, "document-status-unavailable");
        return NULL;
    }
    batch->count = count;
    batch->download = download;
    for (uint32_t i = 0; i < count; ++i) {
        if (!readPath(env, args[0], i, batch->entries[i].path)) {
            free(batch);
            napi_throw_type_error(env, NULL, "Invalid document path");
            return NULL;
        }
    }
    if (napi_create_string_utf8(env, "DocumentAvailability", NAPI_AUTO_LENGTH, &label) != napi_ok
        || napi_create_promise(env, &batch->result, &promise) != napi_ok
        || napi_create_async_work(env, NULL, label, run, complete, batch, &batch->work) != napi_ok
        || napi_queue_async_work(env, batch->work) != napi_ok) {
        if (batch->work) napi_delete_async_work(env, batch->work);
        free(batch);
        napi_throw_error(env, NULL, "document-status-unavailable");
        return NULL;
    }
    return promise;
}

static napi_value init(napi_env env, napi_value exports) {
    napi_value fn;
    if (napi_create_function(env, "inspectDocuments", NAPI_AUTO_LENGTH, start, NULL, &fn) != napi_ok) return NULL;
    return fn;
}

NAPI_MODULE(reading_documents, init)
