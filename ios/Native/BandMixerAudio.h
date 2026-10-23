#pragma once
#include <stdint.h>
#include <stdbool.h>
#ifdef __cplusplus
extern "C" {
#endif
typedef void* BandMixerCancellation;
BandMixerCancellation BandMixerCreateCancellation(void);
void BandMixerCancel(BandMixerCancellation token);
bool BandMixerIsCancelled(BandMixerCancellation token);
uint64_t BandMixerMemoryFootprint(void);
bool BandMixerUsesMemoryProtection(uint64_t physicalMemoryBytes);
void BandMixerDestroyCancellation(BandMixerCancellation token);
typedef void (*BandMixerProgress)(void* context, double fraction, const char* stage);
bool BandMixerSeparate(const char* model, const char* pcm, const char* directory,
                       const char* checkpointDirectory, uint64_t physicalMemoryBytes,
                       BandMixerCancellation token, BandMixerProgress progress, void* context,
                       char* error, int errorCapacity);
// Finish inference/checkpoint PCM only; Swift owns the final AAC export.
bool BandMixerSeparatePcm(const char* model, const char* pcm, const char* directory,
                          const char* checkpointDirectory, uint64_t physicalMemoryBytes,
                          BandMixerCancellation token, BandMixerProgress progress, void* context,
                          char* error, int errorCapacity);
bool BandMixerEncodeFlac(const char* pcm, const char* target, BandMixerCancellation token, char* error, int capacity);
bool BandMixerDecodeFlac(const char* source, const char* pcm, BandMixerCancellation token, char* error, int capacity);
typedef void* BandMixerPlayback;
BandMixerPlayback BandMixerCreatePlayback(void);
void BandMixerDestroyPlayback(BandMixerPlayback playback);
void BandMixerResetPlayback(BandMixerPlayback playback, int64_t frame);
int BandMixerPlaybackWritable(BandMixerPlayback playback);
bool BandMixerWritePlayback(BandMixerPlayback playback, const float* stems, int count, int64_t start);
void BandMixerRenderPlayback(BandMixerPlayback playback, int count, float* left, float* right);
void BandMixerPlaybackGain(BandMixerPlayback playback, int stem, float gain);
void BandMixerPlaybackMaster(BandMixerPlayback playback, float gain);
int64_t BandMixerPlaybackPosition(BandMixerPlayback playback);
int64_t BandMixerPlaybackPresentedPosition(BandMixerPlayback playback, int64_t delayFrames);
void BandMixerPlaybackLooping(BandMixerPlayback playback, bool enabled);
bool BandMixerPlaybackAtEnd(BandMixerPlayback playback);
int BandMixerPlaybackBuffered(BandMixerPlayback playback);
#ifdef __cplusplus
}
#endif
