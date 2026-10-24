#define NOMINMAX
#define MINIAUDIO_IMPLEMENTATION
#include "vendor/miniaudio.h"
#include "playback.h"
#include "soundtouch_api.h"
#include <algorithm>
#include <array>
#include <atomic>
#include <chrono>
#include <cmath>
#include <condition_variable>
#include <cstring>
#include <mutex>
#include <string>
#include <thread>

namespace {
constexpr uint32_t rate = 44100, block = 1024, ring_frames = 4096;
constexpr uint64_t unlimited = UINT64_MAX;
int64_t clock_ns() {
    return std::chrono::duration_cast<std::chrono::nanoseconds>(std::chrono::steady_clock::now().time_since_epoch()).count();
}
ma_result open_decoder(const char* path, ma_decoder_config* config, ma_decoder* decoder) {
#ifdef _WIN32
    int length = MultiByteToWideChar(CP_UTF8, MB_ERR_INVALID_CHARS, path, -1, nullptr, 0);
    if (!length) return MA_INVALID_ARGS;
    std::wstring wide(length, 0);
    MultiByteToWideChar(CP_UTF8, MB_ERR_INVALID_CHARS, path, -1, wide.data(), length);
    return ma_decoder_init_file_w(wide.c_str(), config, decoder);
#else
    return ma_decoder_init_file(path, config, decoder);
#endif
}
}

struct bm_engine {
    std::mutex mutex;
    std::condition_variable wake;
    ma_device device{};
    ma_pcm_rb ring{};
    std::array<ma_decoder, 6> decoders{};
    std::array<bool, 6> loaded{};
    std::array<float, 6> gains{1, 1, 1, 1, 1, 1};
    std::atomic<float> master_volume{1};
    TempoStream stretch;
    std::array<float, block * 2> mix{}, part{}, produced{};
    std::thread producer;
    std::atomic<bool> closing{false}, playing{false}, source_done{false}, looping{false};
    std::atomic<uint64_t> delivered{0}, count_remaining{0};
    uint64_t length = 0, source_cursor = 0, count_total = 0;
    uint64_t rendered = 0, first_cycle = 0, cycle_frames = 1;
    std::atomic<uint64_t> output_limit{unlimited};
    struct OutputStamp {
        std::atomic<uint64_t> sequence{0}, start{0}, count{0};
        std::atomic<int64_t> time{0};
    };
    std::array<OutputStamp, 256> history{};
    std::atomic<uint64_t> history_count{0};
    int64_t output_latency_ns = 0;
    std::atomic<double> paused_position{0};
    uint64_t audible_frames() const {
        if (offline) return delivered.load();
        const int64_t target = clock_ns() - output_latency_ns;
        const uint64_t end = history_count.load();
        for (uint64_t i = 0; i < std::min<uint64_t>(end, history.size()); ++i) {
            const auto& stamp = history[(end - 1 - i) % history.size()];
            const auto sequence = stamp.sequence.load();
            if (sequence != (end - i) * 2) continue;
            const auto time = stamp.time.load();
            const auto start = stamp.start.load(), count = stamp.count.load();
            if (stamp.sequence.load() != sequence || time > target) continue;
            return start + std::min<uint64_t>(count, uint64_t((target - time) * rate / 1000000000));
        }
        return 0;
    }
    void record_output(uint64_t start, uint32_t count, uint32_t leading_silence) {
        const auto index = history_count.load();
        auto& stamp = history[index % history.size()];
        stamp.sequence = index * 2 + 1;
        stamp.time = clock_ns() + int64_t(leading_silence) * 1000000000 / rate;
        stamp.start = start; stamp.count = count;
        stamp.sequence = (index + 1) * 2;
        history_count = index + 1;
    }
    uint64_t beat_frames = 0;
    double base_seconds = 0;
    std::atomic<float> speed{1};
    bool offline, device_ready = false, flushed = false, eof_pending = false;
    std::string error;

    explicit bm_engine(bool offline_) : offline(offline_) {
        stretch.setChannels(2);
        stretch.setSampleRate(rate);
        ma_pcm_rb_init(ma_format_f32, 2, ring_frames, nullptr, nullptr, &ring);
        if (!offline) {
            auto config = ma_device_config_init(ma_device_type_playback);
            config.playback.format = ma_format_f32;
            config.playback.channels = 2;
            config.sampleRate = rate;
            config.dataCallback = callback;
            config.pUserData = this;
            device_ready = ma_device_init(nullptr, &config, &device) == MA_SUCCESS;
            if (device_ready) {
                // Backend-reported buffering is an estimate; Bluetooth/external hardware may add delay.
                output_latency_ns = int64_t(device.playback.internalPeriodSizeInFrames) * device.playback.internalPeriods * 1000000000 / device.playback.internalSampleRate;
            }
            if (!device_ready) error = "오디오 출력 장치를 초기화하지 못했습니다.";
            producer = std::thread([this] { produce(); });
        }
    }
    ~bm_engine() {
        closing = true;
        wake.notify_all();
        if (device_ready) ma_device_stop(&device);
        if (producer.joinable()) producer.join();
        if (device_ready) ma_device_uninit(&device);
        for (int i = 0; i < 6; ++i) if (loaded[i]) ma_decoder_uninit(&decoders[i]);
        ma_pcm_rb_uninit(&ring);
    }
    double position() const {
        if (!offline && !playing) return paused_position.load();
        const uint64_t frames = audible_frames(), limit = output_limit.load();
        const double duration = double(length) / rate;
        if (limit != unlimited && frames >= limit) return duration;
        const double value = base_seconds + double(frames) * speed.load() / rate;
        return duration > 0 ? std::fmod(value, duration) : 0;
    }
    void reset_at(double seconds) {
        base_seconds = std::clamp(seconds, 0.0, double(length) / rate);
        source_cursor = uint64_t(base_seconds * rate);
        delivered = 0;
        rendered = 0;
        first_cycle = uint64_t(std::llround((double(length) - source_cursor) / speed.load()));
        cycle_frames = std::max<uint64_t>(1, uint64_t(std::llround(double(length) / speed.load())));
        output_limit = looping ? unlimited : first_cycle;
        history_count = 0;
        paused_position = base_seconds;
        count_remaining = 0;
        flushed = false;
        source_done = false;
        eof_pending = false;
        stretch.clear();
        ma_pcm_rb_reset(&ring);
        for (int i = 0; i < 6; ++i) if (loaded[i]) ma_decoder_seek_to_pcm_frame(&decoders[i], source_cursor);
    }
    uint32_t render(float* output, uint32_t requested) {
        uint32_t filled = 0;
        // Decode and stretch only on the producer (or offline verification) thread.
        while (filled < requested) {
            const auto limit = output_limit.load();
            if (rendered >= limit) { eof_pending = true; break; }
            const uint32_t wanted = uint32_t(std::min<uint64_t>(requested - filled, limit - rendered));
            auto got = stretch.receiveSamples(output + filled * 2, wanted);
            filled += got;
            rendered += got;
            if (filled == requested) break;
            if (source_cursor >= length) {
                if (!flushed) { stretch.flush(); flushed = true; continue; }
                if (looping && length > 0) {
                    stretch.clear();
                    for (int i = 0; i < 6; ++i) if (loaded[i]) ma_decoder_seek_to_pcm_frame(&decoders[i], 0);
                    source_cursor = 0;
                    flushed = false;
                    continue;
                }
                eof_pending = true;
                break;
            }
            uint32_t n = uint32_t(std::min<uint64_t>(block, length - source_cursor));
            std::fill(mix.begin(), mix.end(), 0);
            for (int i = 0; i < 6; ++i) if (loaded[i]) {
                ma_uint64 read = 0;
                std::fill(part.begin(), part.end(), 0);
                ma_result result = ma_decoder_read_pcm_frames(&decoders[i], part.data(), n, &read);
                if (result != MA_SUCCESS && result != MA_AT_END) {
                    error = "음원 스트리밍 중 읽기에 실패했습니다.";
                    eof_pending = true;
                    return filled;
                }
                for (uint32_t j = 0; j < n * 2; ++j) mix[j] += part[j] * gains[i];
            }
            source_cursor += n;
            stretch.putSamples(mix.data(), n);
        }
        return filled;
    }
    void produce() {
        while (!closing) {
            std::unique_lock lock(mutex);
            wake.wait(lock, [this] { return closing || (playing && !source_done); });
            if (!closing && playing && !source_done && ma_pcm_rb_available_write(&ring) < block) {
                wake.wait_for(lock, std::chrono::milliseconds(2), [this] { return closing || !playing || ma_pcm_rb_available_write(&ring) >= block; });
            }
            if (closing) break;
            if (!playing || source_done || ma_pcm_rb_available_write(&ring) < block) continue;
            uint32_t n = render(produced.data(), block), written = 0;
            // SPSC ring: the callback never waits for decoding, locks, allocation or disk I/O.
            while (written < n) {
                ma_uint32 count = n - written;
                void* buffer = nullptr;
                ma_pcm_rb_acquire_write(&ring, &count, &buffer);
                if (!count) break;
                std::memcpy(buffer, produced.data() + written * 2, count * 2 * sizeof(float));
                ma_pcm_rb_commit_write(&ring, count);
                written += count;
            }
            if (eof_pending) source_done = true;
        }
    }
    static void callback(ma_device* device, void* out, const void*, ma_uint32 frames) {
        auto* self = static_cast<bm_engine*>(device->pUserData);
        auto* output = static_cast<float*>(out);
        std::fill(output, output + frames * 2, 0);
        if (!self->playing) return;
        uint32_t filled = 0;
        float master = self->master_volume.load();
        auto remaining = self->count_remaining.load();
        while (remaining && filled < frames) {
            uint64_t elapsed = self->count_total - remaining;
            uint64_t phase = elapsed % self->beat_frames;
            float tick = phase < rate / 25 ? float(std::sin(6.283185307 * 880 * phase / rate) * .18 * (1.0 - double(phase) / (rate / 25))) : 0;
            output[filled * 2] = output[filled * 2 + 1] = tick * master;
            ++filled; --remaining;
        }
        self->count_remaining = remaining;
        const uint32_t leading_silence = filled;
        const uint64_t start = self->delivered.load();
        uint32_t delivered = 0;
        while (filled < frames) {
            const auto limit = self->output_limit.load();
            if (start + delivered >= limit) break;
            ma_uint32 count = ma_uint32(std::min<uint64_t>(frames - filled, limit - start - delivered));
            void* buffer = nullptr;
            ma_pcm_rb_acquire_read(&self->ring, &count, &buffer);
            if (!count) break;
            auto* samples = static_cast<float*>(buffer);
            for (uint32_t j = 0; j < count * 2; ++j) output[filled * 2 + j] = std::clamp(samples[j] * master, -1.f, 1.f);
            ma_pcm_rb_commit_read(&self->ring, count);
            filled += count;
            delivered += count;
        }
        self->record_output(start, delivered, leading_silence);
        self->delivered.fetch_add(delivered);
        // Keep delivering silence until the final samples have passed the estimated output delay.
        if ((self->delivered >= self->output_limit || (self->source_done && ma_pcm_rb_available_read(&self->ring) == 0)) &&
            self->audible_frames() >= self->delivered) {
            self->paused_position = double(self->length) / rate;
            self->playing = false;
        }
    }
};

extern "C" {
bm_engine* bm_create(int offline) { try { return new bm_engine(offline != 0); } catch (...) { return nullptr; } }
void bm_destroy(bm_engine* engine) { delete engine; }
const char* bm_error(bm_engine* engine) {
    thread_local std::string snapshot;
    std::lock_guard lock(engine->mutex);
    snapshot = engine->error;
    return snapshot.c_str();
}
int bm_probe(const char* path, uint64_t* frames, uint32_t* sample_rate, uint32_t* channels) {
    ma_decoder decoder{};
    auto config = ma_decoder_config_init(ma_format_f32, 0, 0);
    if (open_decoder(path, &config, &decoder) != MA_SUCCESS) return 0;
    ma_uint64 n = 0;
    auto result = ma_decoder_get_length_in_pcm_frames(&decoder, &n);
    *frames = n; *sample_rate = decoder.outputSampleRate; *channels = decoder.outputChannels;
    ma_decoder_uninit(&decoder);
    return result == MA_SUCCESS && n > 0;
}
int bm_load(bm_engine* engine, const char* const paths[4]) { return bm_load_parts(engine, paths, 4); }
int bm_load_parts(bm_engine* engine, const char* const* paths, uint32_t count) {
    if (!paths || (count != 4 && count != 6)) return 0;
    bm_pause(engine);
    std::lock_guard lock(engine->mutex);
    for (int i = 0; i < 6; ++i) {
        if (engine->loaded[i]) ma_decoder_uninit(&engine->decoders[i]);
        engine->loaded[i] = false;
        engine->gains[i] = 1.f;
    }
    engine->length = 0;
    engine->error.clear();
    for (int i = 0; i < int(count); ++i) if (paths[i] && paths[i][0]) {
        auto config = ma_decoder_config_init(ma_format_f32, 2, rate);
        if (open_decoder(paths[i], &config, &engine->decoders[i]) != MA_SUCCESS) {
            engine->length = 0; engine->error = "파트 파일을 열지 못했습니다."; return 0;
        }
        engine->loaded[i] = true;
        ma_uint64 length = 0;
        ma_decoder_get_length_in_pcm_frames(&engine->decoders[i], &length);
        if (!length || (engine->length && engine->length != length)) {
            engine->length = 0; engine->error = "파트 길이가 다릅니다. 동일 길이로 변환하여 가져오세요."; return 0;
        }
        engine->length = length;
    }
    if (!engine->length) { engine->error = "재생할 파트가 없습니다."; return 0; }
    engine->reset_at(0);
    return 1;
}
int bm_play(bm_engine* engine, int bpm) {
    std::lock_guard lock(engine->mutex);
    if (!engine->length || (!engine->offline && !engine->device_ready)) {
        engine->error = "음원 또는 출력 장치가 준비되지 않았습니다."; return 0;
    }
    if (engine->playing) return 1;
    if ((engine->source_done && ma_pcm_rb_available_read(&engine->ring) == 0) || engine->position() >= double(engine->length) / rate) engine->reset_at(0);
    if (engine->position() == 0 && bpm >= 20 && bpm <= 300) {
        engine->beat_frames = uint64_t(std::llround(60.0 * rate / bpm));
        engine->count_total = engine->beat_frames * 4;
        engine->count_remaining = engine->count_total;
    }
    // Prebuffer before starting the device, so decoder startup cannot delay the first beat.
    if (!engine->offline && ma_pcm_rb_available_read(&engine->ring) == 0 && !engine->source_done) {
        uint32_t n = engine->render(engine->produced.data(), block);
        ma_uint32 count = n; void* data = nullptr;
        ma_pcm_rb_acquire_write(&engine->ring, &count, &data);
        std::memcpy(data, engine->produced.data(), count * 2 * sizeof(float));
        ma_pcm_rb_commit_write(&engine->ring, count);
        if (engine->eof_pending) engine->source_done = true;
    }
    engine->playing = true;
    if (!engine->offline && ma_device_start(&engine->device) != MA_SUCCESS) {
        engine->playing = false; engine->error = "오디오 출력 시작에 실패했습니다."; return 0;
    }
    engine->wake.notify_all();
    return 1;
}
void bm_pause(bm_engine* engine) {
    if (engine->device_ready) ma_device_stop(&engine->device);
    std::lock_guard lock(engine->mutex);
    bool counting = engine->count_remaining != 0;
    if (engine->playing) engine->paused_position = engine->position();
    engine->playing = false;
    engine->count_remaining = 0;
    if (counting) engine->reset_at(0);
    else if (!engine->offline) engine->reset_at(engine->paused_position);
}
void bm_seek(bm_engine* engine, double seconds) {
    bool was_playing = engine->playing;
    bm_pause(engine);
    { std::lock_guard lock(engine->mutex); engine->reset_at(seconds); }
    if (was_playing) bm_play(engine, 0);
}
void bm_speed(bm_engine* engine, float speed) {
    bool was_playing = engine->playing;
    auto count_remaining = engine->count_remaining.load();
    bm_pause(engine);
    {
        std::lock_guard lock(engine->mutex);
        double position = engine->position();
        engine->speed = std::round(std::clamp(speed, .5f, 2.f) * 20) / 20;
        engine->stretch.setTempo(engine->speed);
        engine->reset_at(position);
        engine->count_remaining = count_remaining;
    }
    if (was_playing) bm_play(engine, 0);
}
void bm_gain(bm_engine* engine, int stem, float gain) {
    if (stem < 0 || stem >= 6) return;
    std::lock_guard lock(engine->mutex); engine->gains[stem] = std::clamp(gain, 0.f, 1.f);
}
void bm_master_volume(bm_engine* engine, float gain) { engine->master_volume = std::clamp(gain, 0.f, 1.f); }
void bm_loop(bm_engine* engine, int looping) {
    std::lock_guard lock(engine->mutex);
    const bool enabled = looping != 0;
    if (engine->looping == enabled) return;
    engine->looping = enabled;
    if (enabled) {
        engine->output_limit = unlimited;
        engine->source_done = false;
        engine->eof_pending = false;
    } else {
        const auto consumed = engine->delivered.load();
        engine->output_limit = consumed < engine->first_cycle ? engine->first_cycle :
            engine->first_cycle + ((consumed - engine->first_cycle) / engine->cycle_frames + 1) * engine->cycle_frames;
    }
    engine->wake.notify_all();
}
bm_snapshot bm_state(bm_engine* engine) {
    std::lock_guard lock(engine->mutex);
    return {engine->position(), double(engine->length) / rate, engine->speed, int(engine->playing.load()), int(engine->looping.load()), int(engine->count_remaining.load() != 0)};
}
uint32_t bm_render_offline(bm_engine* engine, float* output, uint32_t frames) {
    if (!engine->offline) return 0;
    std::lock_guard lock(engine->mutex);
    uint32_t n = engine->render(output, frames);
    engine->delivered.fetch_add(n);
    return n;
}
}
