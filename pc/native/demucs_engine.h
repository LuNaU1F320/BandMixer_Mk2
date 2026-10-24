#pragma once
#include <cstddef>
#include <cstdint>

#ifdef _WIN32
  #define DEMUCS_API __declspec(dllexport)
#else
  #define DEMUCS_API __attribute__((visibility("default")))
#endif

#ifdef __cplusplus
extern "C" {
#endif

typedef struct DemucsSeparationOptions {
    int32_t shifts;             // Default: 1
    float overlap;              // Default: 0.25f
    int32_t fixed_shift_offset; // -1 for random shift in [0, 22050], >= 0 for deterministic offset
    int32_t num_threads;        // Default: 4
} DemucsSeparationOptions;

typedef void (*DemucsProgressCallback)(float progress, const char* stage_detail, void* user_data);
typedef int (*DemucsCancelCallback)(void* user_data);

// Separates 44.1kHz stereo PCM float32 into 4 stems: bass, drums, other, vocals.
// All buffers must have num_frames elements.
// Returns:
//   0: Success
//  -1: Error (details in err_buf)
//  -2: Cancelled
DEMUCS_API int demucs_separate_planar_f32(
    const wchar_t* model_path,
    const float* in_l,
    const float* in_r,
    size_t num_frames,
    float* out_bass_l,   float* out_bass_r,
    float* out_drums_l,  float* out_drums_r,
    float* out_other_l,  float* out_other_r,
    float* out_vocals_l, float* out_vocals_r,
    const DemucsSeparationOptions* options,
    DemucsProgressCallback progress_cb,
    void* progress_user_data,
    DemucsCancelCallback cancel_cb,
    void* cancel_user_data,
    char* err_buf,
    size_t err_buf_size
);

// Output pairs: bass, drums, other, vocals, guitar, piano (last two only for six).
DEMUCS_API int demucs_separate_sources_f32(
    const wchar_t* model_path, const float* in_l, const float* in_r, size_t num_frames,
    float* const* out_parts, size_t source_count,
    const DemucsSeparationOptions* options, DemucsProgressCallback progress_cb,
    void* progress_user_data, DemucsCancelCallback cancel_cb, void* cancel_user_data,
    char* err_buf, size_t err_buf_size);
#ifdef __cplusplus
}
#endif
