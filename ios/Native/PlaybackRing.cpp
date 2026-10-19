#include "BandMixerAudio.h"
#include <array>
#include <atomic>
#include <algorithm>
#include <cmath>

namespace {
constexpr uint32_t capacity = 32768;
constexpr uint32_t historyCapacity = 65536;
struct PlaybackRing {
    std::array<float, capacity*8> samples{};
    std::array<int64_t, capacity> positions{};
    std::atomic<uint32_t> read{0}, write{0};
    std::array<std::atomic<float>, 4> gains{{1.f,1.f,1.f,1.f}};
    std::atomic<float> master{1};
    std::atomic<int64_t> position{0};
    std::array<std::atomic<int64_t>, historyCapacity> history{};
    std::atomic<uint64_t> rendered{0};
    std::atomic<int64_t> anchor{0};
    std::atomic<bool> looping{true}, atEnd{false};
};
PlaybackRing* ring(BandMixerPlayback p) { return static_cast<PlaybackRing*>(p); }
}
BandMixerPlayback BandMixerCreatePlayback() { return new PlaybackRing(); }
void BandMixerDestroyPlayback(BandMixerPlayback p) { delete ring(p); }
// Call only after stopping the audio engine and serial producer.
void BandMixerResetPlayback(BandMixerPlayback p, int64_t frame) {
    ring(p)->read = 0; ring(p)->write = 0; ring(p)->position = frame;
    ring(p)->rendered = 0; ring(p)->anchor = frame; ring(p)->atEnd = false;
}
int BandMixerPlaybackBuffered(BandMixerPlayback p) {
    auto* r = ring(p); return static_cast<int>(r->write.load(std::memory_order_acquire)-r->read.load(std::memory_order_acquire));
}
int BandMixerPlaybackWritable(BandMixerPlayback p) { return capacity-BandMixerPlaybackBuffered(p); }
bool BandMixerWritePlayback(BandMixerPlayback p, const float* stems, int count, int64_t start) {
    if (count < 0 || count > BandMixerPlaybackWritable(p)) return false;
    auto* r = ring(p); auto w = r->write.load(std::memory_order_relaxed);
    for (int i = 0; i < count; ++i) {
        const auto slot = (w+i)%capacity;
        std::copy_n(stems+i*8, 8, r->samples.data()+slot*8); r->positions[slot] = start+i+1;
    }
    r->write.store(w+count, std::memory_order_release); return true;
}
void BandMixerRenderPlayback(BandMixerPlayback p, int count, float* left, float* right) {
    auto* r = ring(p); const auto read = r->read.load(std::memory_order_relaxed);
    const int available = std::min(count, static_cast<int>(r->write.load(std::memory_order_acquire)-read));
    float gains[4]; for (int i=0; i<4; ++i) gains[i] = r->gains[i].load(std::memory_order_relaxed);
    const float master = r->master.load(std::memory_order_relaxed);
    const bool looping = r->looping.load(std::memory_order_relaxed);
    const auto rendered = r->rendered.load(std::memory_order_relaxed);
    auto position = r->position.load(std::memory_order_relaxed);
    int consumed = 0;
    for (int i=0; i<available; ++i) {
        const auto slot = (read+i)%capacity; const float* s = r->samples.data()+slot*8;
        // A whole-song wrap may already be buffered when repeat is switched off.
        // Hold it without consuming it so repeat can resume without an engine reset.
        if (!looping && r->positions[slot] < position) { r->atEnd.store(true); break; }
        float l=0, rr=0;
        for (int stem=0; stem<4; ++stem) { l+=s[stem*2]*gains[stem]; rr+=s[stem*2+1]*gains[stem]; }
        left[i] = std::clamp(l*master,-1.f,1.f); right[i] = std::clamp(rr*master,-1.f,1.f);
        position = r->positions[slot];
        r->history[(rendered+i)%historyCapacity].store(position,std::memory_order_relaxed);
        ++consumed;
    }
    std::fill(left+consumed,left+count,0.f); std::fill(right+consumed,right+count,0.f);
    for (int i=consumed; i<count; ++i) r->history[(rendered+i)%historyCapacity].store(position,std::memory_order_relaxed);
    if (consumed) r->position.store(position, std::memory_order_relaxed);
    r->rendered.store(rendered+count,std::memory_order_release);
    r->read.store(read+consumed,std::memory_order_release);
}
void BandMixerPlaybackGain(BandMixerPlayback p, int stem, float gain) {
    if (stem>=0 && stem<4 && std::isfinite(gain)) ring(p)->gains[stem] = std::clamp(gain,0.f,1.f);
}
void BandMixerPlaybackMaster(BandMixerPlayback p, float gain) { if (std::isfinite(gain)) ring(p)->master = std::clamp(gain,0.f,1.f); }
int64_t BandMixerPlaybackPosition(BandMixerPlayback p) { return ring(p)->position.load(); }
int64_t BandMixerPlaybackPresentedPosition(BandMixerPlayback p, int64_t delayFrames) {
    auto* r=ring(p); const auto rendered=r->rendered.load(std::memory_order_acquire);
    const auto delay=static_cast<uint64_t>(std::clamp<int64_t>(delayFrames,0,historyCapacity-1));
    if (rendered<=delay) return r->anchor.load();
    return r->history[(rendered-delay-1)%historyCapacity].load(std::memory_order_relaxed);
}
void BandMixerPlaybackLooping(BandMixerPlayback p, bool enabled) {
    ring(p)->looping.store(enabled); if (enabled) ring(p)->atEnd.store(false);
}
bool BandMixerPlaybackAtEnd(BandMixerPlayback p) { return ring(p)->atEnd.load(); }
