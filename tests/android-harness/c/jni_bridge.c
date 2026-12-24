#include <jni.h>
#include <stdint.h>
#include <stdlib.h>
#include <string.h>

#include "bsignalr_android_harness.h"

static jstring bytes_to_jstring(JNIEnv *env, const uint8_t *buf, int32_t len) {
    if (len < 0) {
        return (*env)->NewStringUTF(env, "BSignalR Android harness buffer error");
    }
    char *tmp = (char *)malloc((size_t)len + 1);
    if (!tmp) {
        return (*env)->NewStringUTF(env, "out of memory");
    }
    if (len > 0) {
        memcpy(tmp, buf, (size_t)len);
    }
    tmp[len] = '\0';
    jstring res = (*env)->NewStringUTF(env, tmp);
    free(tmp);
    return res;
}

JNIEXPORT jstring JNICALL
Java_dev_dxn_signalr_e2e_Harness_initialize(JNIEnv *env, jclass clazz, jobject context) {
    (void)clazz;
    (void)context;
    uint8_t out[256];
    int32_t n = bsignalr_android_initialize(out, sizeof(out));
    return bytes_to_jstring(env, out, n);
}

JNIEXPORT jstring JNICALL
Java_dev_dxn_signalr_e2e_Harness_runScenario(
    JNIEnv *env,
    jclass clazz,
    jstring jname,
    jstring jprotocol,
    jstring jenv_lines
) {
    (void)clazz;
    const char *name = jname ? (*env)->GetStringUTFChars(env, jname, NULL) : "";
    const char *proto = jprotocol ? (*env)->GetStringUTFChars(env, jprotocol, NULL) : "";
    const char *env_lines = jenv_lines ? (*env)->GetStringUTFChars(env, jenv_lines, NULL) : "";

    size_t out_cap = 4096;
    uint8_t *out = (uint8_t *)malloc(out_cap);
    jstring result = NULL;
    if (out) {
        int32_t n = bsignalr_android_run_scenario(
            (const uint8_t *)name, strlen(name),
            (const uint8_t *)proto, strlen(proto),
            (const uint8_t *)env_lines, strlen(env_lines),
            out, out_cap
        );
        if (n < -1) {
            size_t needed = (size_t)(-n);
            uint8_t *bigger = (uint8_t *)realloc(out, needed);
            if (bigger) {
                out = bigger;
                n = bsignalr_android_run_scenario(
                    (const uint8_t *)name, strlen(name),
                    (const uint8_t *)proto, strlen(proto),
                    (const uint8_t *)env_lines, strlen(env_lines),
                    out, needed
                );
            }
        }
        result = bytes_to_jstring(env, out, n);
        free(out);
    } else {
        result = (*env)->NewStringUTF(env, "out of memory");
    }

    if (jname) (*env)->ReleaseStringUTFChars(env, jname, name);
    if (jprotocol) (*env)->ReleaseStringUTFChars(env, jprotocol, proto);
    if (jenv_lines) (*env)->ReleaseStringUTFChars(env, jenv_lines, env_lines);
    return result;
}
