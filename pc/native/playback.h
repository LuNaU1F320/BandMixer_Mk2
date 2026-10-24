#pragma once
#include <stdint.h>
#ifdef __cplusplus
extern "C" {
#endif
typedef struct bm_engine bm_engine;
typedef struct { double position; double duration; float speed; int playing; int looping; int counting; } bm_snapshot;
bm_engine* bm_create(int offline);
void bm_destroy(bm_engine*);
const char* bm_error(bm_engine*);
int bm_load(bm_engine*, const char* const paths[4]);
int bm_load_parts(bm_engine*, const char* const* paths, uint32_t count);
int bm_play(bm_engine*, int bpm);
void bm_pause(bm_engine*);
void bm_seek(bm_engine*, double seconds);
void bm_speed(bm_engine*, float speed);
void bm_gain(bm_engine*, int stem, float gain);
void bm_master_volume(bm_engine*, float gain);
void bm_loop(bm_engine*, int looping);
bm_snapshot bm_state(bm_engine*);
int bm_probe(const char* path, uint64_t* frames, uint32_t* rate, uint32_t* channels);
uint32_t bm_render_offline(bm_engine*, float* output, uint32_t frames);
#ifdef __cplusplus
}
#endif
