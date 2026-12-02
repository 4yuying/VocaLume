#ifndef VOCALUME_PLAMO_NATIVE_H
#define VOCALUME_PLAMO_NATIVE_H

#include <stdint.h>

#ifdef __cplusplus
extern "C" {
#endif

typedef struct vocalume_plamo vocalume_plamo;
typedef enum vocalume_plamo_status {
    VOCALUME_PLAMO_OK = 0,
    VOCALUME_PLAMO_INVALID_INPUT = 1,
    VOCALUME_PLAMO_INPUT_TOO_LONG = 2,
    VOCALUME_PLAMO_GENERATION_FAILED = 3,
    VOCALUME_PLAMO_OUTPUT_TOO_LONG = 4
} vocalume_plamo_status;

/// Opens a local PLaMo 3 GGUF. Use a single caller per instance.
vocalume_plamo *vocalume_plamo_open(const char *model_path, int32_t threads);
void vocalume_plamo_close(vocalume_plamo *model);

/// On success, writes an owned UTF-8 translation. Release it with vocalume_plamo_free_text.
vocalume_plamo_status vocalume_plamo_translate(vocalume_plamo *model, const char *text,
                                              const char *source, const char *target, char **translation);
void vocalume_plamo_free_text(char *text);

#ifdef __cplusplus
}
#endif

#endif
