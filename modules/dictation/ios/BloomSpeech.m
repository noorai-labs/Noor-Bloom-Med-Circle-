#import "BloomSpeech.h"

#include <errno.h>
#include <stdio.h>
#include <sys/sysctl.h>
#include <time.h>
#include <zlib.h>

#if BLOOM_TINYASR
#include "tinyasr.h"

static double seconds(void) {
  return (double)clock_gettime_nsec_np(CLOCK_UPTIME_RAW) / 1e9;
}

// tinyasr.h: one thread for each performance core.
static uint32_t fast_cores(void) {
  int32_t cores = 0;
  size_t size = sizeof cores;
  if (sysctlbyname("hw.perflevel0.physicalcpu", &cores, &size, NULL, 0) != 0 || cores < 1) return 1;
  return (uint32_t)cores;
}

static NSString *text(const char *json) {
  return json == NULL ? nil : [NSString stringWithUTF8String:json];
}
#endif

@implementation BloomSpeech {
#if BLOOM_TINYASR
  tinyasr_models *_models;
  tinyasr_session *_session;
#endif
}

+ (BOOL)isBuilt {
#if BLOOM_TINYASR
  return YES;
#else
  return NO;
#endif
}

+ (BloomUnpackResult)unpack:(NSString *)gzip to:(NSString *)path {
  gzFile from = gzopen(gzip.fileSystemRepresentation, "rb");
  if (from == NULL) return BloomUnpackResultDamaged;
  FILE *to = fopen(path.fileSystemRepresentation, "wb");
  if (to == NULL) {
    BOOL full = errno == ENOSPC;
    gzclose(from);
    return full ? BloomUnpackResultNoSpace : BloomUnpackResultDamaged;
  }
  static const unsigned size = 64 * 1024;
  NSMutableData *buffer = [NSMutableData dataWithLength:size];
  BloomUnpackResult result = BloomUnpackResultDone;
  int n;
  while ((n = gzread(from, buffer.mutableBytes, size)) > 0) {
    if (fwrite(buffer.bytes, 1, (size_t)n, to) != (size_t)n) {
      result = errno == ENOSPC ? BloomUnpackResultNoSpace : BloomUnpackResultDamaged;
      break;
    }
  }
  if (gzclose(from) != Z_OK && result == BloomUnpackResultDone) result = BloomUnpackResultDamaged;
  if (fclose(to) != 0 && result == BloomUnpackResultDone) {
    result = errno == ENOSPC ? BloomUnpackResultNoSpace : BloomUnpackResultDamaged;
  }
  return n < 0 ? BloomUnpackResultDamaged : result;
}

- (void)dealloc {
  [self unload];
}

#if BLOOM_TINYASR

- (BOOL)loadModel:(NSString *)model vad:(NSString *)vad {
  [self unload];
  _models = tinyasr_load_file(model.fileSystemRepresentation, vad.fileSystemRepresentation, NULL, 0);
  if (_models == NULL) return NO;
  tinyasr_set_threads(_models, fast_cores());
  return YES;
}

- (BOOL)openLanguage:(NSString *)language {
  [self closeSession];
  // Greedy search and low CPU, as on Android.
  _session = tinyasr_session_new(_models, language.UTF8String, seconds, 1, 1, NULL, 0);
  return _session != NULL;
}

- (NSString *)push:(const float *)pcm count:(NSInteger)count {
  return text(tinyasr_session_push(_session, pcm, (size_t)count));
}

- (NSString *)finish {
  return text(tinyasr_session_finish(_session));
}

- (void)closeSession {
  tinyasr_session_free(_session);
  _session = NULL;
}

- (void)unload {
  [self closeSession];
  tinyasr_free(_models);
  _models = NULL;
}

#else

- (BOOL)loadModel:(NSString *)model vad:(NSString *)vad {
  return NO;
}
- (BOOL)openLanguage:(NSString *)language {
  return NO;
}
- (NSString *)push:(const float *)pcm count:(NSInteger)count {
  return nil;
}
- (NSString *)finish {
  return nil;
}
- (void)closeSession {
}
- (void)unload {
}

#endif

@end
