// JNI bridge to tinyasr.h. Every call comes from the one speech thread of DictationModule.
#define _GNU_SOURCE
#include <jni.h>
#include <sched.h>
#include <stdio.h>
#include <string.h>
#include <time.h>

#include "tinyasr.h"

#define JNI(name) Java_expo_modules_dictation_Speech_##name

static double seconds(void) {
  struct timespec t;
  clock_gettime(CLOCK_MONOTONIC, &t);
  return (double)t.tv_sec + (double)t.tv_nsec / 1e9;
}

// From tinyasr.h: keep the calling thread on the fastest cores, and count them.
static int pin_to_big_cores(void) {
  int cap[CPU_SETSIZE], n = 0, max = 0, big = 0;
  for (; n < CPU_SETSIZE; n++) {
    char path[64];
    snprintf(path, sizeof path, "/sys/devices/system/cpu/cpu%d/cpu_capacity", n);
    FILE *f = fopen(path, "r");
    if (f == NULL) break;
    if (fscanf(f, "%d", &cap[n]) != 1) cap[n] = 0;
    fclose(f);
    if (cap[n] > max) max = cap[n];
  }
  cpu_set_t set;
  CPU_ZERO(&set);
  for (int i = 0; i < n; i++) {
    if (max > 0 && cap[i] * 10 >= max * 9) {
      CPU_SET(i, &set);
      big++;
    }
  }
  if (big > 0) sched_setaffinity(0, sizeof set, &set);
  return big;
}

// Bytes, because NewStringUTF does not accept every UTF-8 text.
static jbyteArray bytes(JNIEnv *env, const char *json) {
  if (json == NULL) return NULL;
  jsize n = (jsize)strlen(json);
  jbyteArray out = (*env)->NewByteArray(env, n);
  if (out != NULL) (*env)->SetByteArrayRegion(env, out, 0, n, (const jbyte *)json);
  return out;
}

JNIEXPORT jlong JNICALL JNI(load)(JNIEnv *env, jobject self, jstring model, jstring vad) {
  const char *m = (*env)->GetStringUTFChars(env, model, NULL);
  const char *v = (*env)->GetStringUTFChars(env, vad, NULL);
  tinyasr_models *models = m && v ? tinyasr_load_file(m, v, NULL, 0) : NULL;
  if (m) (*env)->ReleaseStringUTFChars(env, model, m);
  if (v) (*env)->ReleaseStringUTFChars(env, vad, v);
  if (models != NULL) {
    int big = pin_to_big_cores();
    tinyasr_set_threads(models, big > 0 ? (uint32_t)big : 1);
  }
  return (jlong)(intptr_t)models;
}

JNIEXPORT jlong JNICALL JNI(open)(JNIEnv *env, jobject self, jlong models, jstring language) {
  const char *lang = (*env)->GetStringUTFChars(env, language, NULL);
  if (lang == NULL) return 0;
  // Greedy search and low CPU, so that ordinary phones keep up with speech.
  tinyasr_session *s =
      tinyasr_session_new((const tinyasr_models *)(intptr_t)models, lang, seconds, 1, 1, NULL, 0);
  (*env)->ReleaseStringUTFChars(env, language, lang);
  return (jlong)(intptr_t)s;
}

JNIEXPORT jbyteArray JNICALL JNI(push)(JNIEnv *env, jobject self, jlong session, jfloatArray pcm, jint n) {
  jfloat *samples = (*env)->GetFloatArrayElements(env, pcm, NULL);
  if (samples == NULL) return NULL;
  const char *json = tinyasr_session_push((tinyasr_session *)(intptr_t)session, samples, (size_t)n);
  (*env)->ReleaseFloatArrayElements(env, pcm, samples, JNI_ABORT);
  return bytes(env, json);
}

JNIEXPORT jbyteArray JNICALL JNI(finish)(JNIEnv *env, jobject self, jlong session) {
  return bytes(env, tinyasr_session_finish((tinyasr_session *)(intptr_t)session));
}

JNIEXPORT void JNICALL JNI(close)(JNIEnv *env, jobject self, jlong session) {
  tinyasr_session_free((tinyasr_session *)(intptr_t)session);
}

JNIEXPORT void JNICALL JNI(unload)(JNIEnv *env, jobject self, jlong models) {
  tinyasr_free((tinyasr_models *)(intptr_t)models);
}
