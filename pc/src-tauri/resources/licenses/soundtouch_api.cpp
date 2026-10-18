#define SOUNDTOUCH_BUILD
#include "soundtouch_api.h"
#include <SoundTouch.h>
using soundtouch::SoundTouch;
void* st_create() { return new SoundTouch(); }
void st_destroy(void* p) { delete static_cast<SoundTouch*>(p); }
void st_channels(void* p, unsigned int n) { static_cast<SoundTouch*>(p)->setChannels(n); }
void st_rate(void* p, unsigned int n) { static_cast<SoundTouch*>(p)->setSampleRate(n); }
void st_tempo(void* p, float n) { static_cast<SoundTouch*>(p)->setTempo(n); }
void st_clear(void* p) { static_cast<SoundTouch*>(p)->clear(); }
void st_flush(void* p) { static_cast<SoundTouch*>(p)->flush(); }
void st_put(void* p, const float* s, unsigned int n) { static_cast<SoundTouch*>(p)->putSamples(s,n); }
unsigned int st_receive(void* p, float* s, unsigned int n) { return static_cast<SoundTouch*>(p)->receiveSamples(s,n); }
