#pragma once
#ifdef SOUNDTOUCH_BUILD
#define ST_API extern "C" __declspec(dllexport)
#else
#define ST_API extern "C" __declspec(dllimport)
#endif
ST_API void* st_create();
ST_API void st_destroy(void*);
ST_API void st_channels(void*, unsigned int);
ST_API void st_rate(void*, unsigned int);
ST_API void st_tempo(void*, float);
ST_API void st_clear(void*);
ST_API void st_flush(void*);
ST_API void st_put(void*, const float*, unsigned int);
ST_API unsigned int st_receive(void*, float*, unsigned int);
#ifndef SOUNDTOUCH_BUILD
struct TempoStream {
    void* instance = st_create();
    ~TempoStream() { st_destroy(instance); }
    void setChannels(unsigned int n) { st_channels(instance, n); }
    void setSampleRate(unsigned int n) { st_rate(instance, n); }
    void setTempo(float n) { st_tempo(instance, n); }
    void clear() { st_clear(instance); }
    void flush() { st_flush(instance); }
    void putSamples(const float* samples, unsigned int n) { st_put(instance, samples, n); }
    unsigned int receiveSamples(float* samples, unsigned int n) { return st_receive(instance, samples, n); }
};
#endif
