// Exercise the real callback and queued samples without opening an output device.
#include "../native/playback.cpp"
#include <cassert>
#include <filesystem>
#include <iostream>

int main(int argc, char** argv) {
    assert(argc == 2);
    auto directory = std::filesystem::path(argv[1]);
    std::array<std::string, 4> names;
    std::array<const char*, 4> paths;
    for (int i = 0; i < 4; ++i) {
        names[i] = (directory / ("part" + std::to_string(i) + ".flac")).u8string();
        paths[i] = names[i].c_str();
    }
    bm_engine* engine = bm_create(1);
    assert(bm_load(engine, paths.data()));
    std::array<float, 2048> output;
    for (float speed : {1.f, .75f, .5f}) {
        bm_speed(engine, speed);
        bm_loop(engine, 1);
        bm_seek(engine, double(engine->length - 300) / rate);
        assert(bm_play(engine, 0));
        const auto position = bm_state(engine).position;
        const auto count = engine->render(output.data(), 1024);
        ma_uint32 queued = count; void* buffer = nullptr;
        ma_pcm_rb_acquire_write(&engine->ring, &queued, &buffer);
        std::memcpy(buffer, output.data(), queued * 2 * sizeof(float));
        ma_pcm_rb_commit_write(&engine->ring, queued);
        const auto cursor = engine->source_cursor;
        bm_loop(engine, 0);
        assert(engine->source_cursor == cursor); // No reset, decoding or seek on policy changes.
        assert(ma_pcm_rb_available_read(&engine->ring) == queued);
        assert(bm_state(engine).position == position);
        engine->device.pUserData = engine;
        bm_engine::callback(&engine->device, output.data(), nullptr, 1024);
        assert(engine->delivered <= engine->first_cycle);
        if (engine->first_cycle <= 1024) {
            assert(engine->delivered == engine->first_cycle);
            for (size_t i = size_t(engine->first_cycle) * 2; i < output.size(); ++i) assert(output[i] == 0);
        }
        bm_loop(engine, 1);
        assert(engine->output_limit == unlimited && !engine->source_done);
    }
    bm_loop(engine, 0); bm_seek(engine, .4);
    assert(bm_play(engine, 120));
    engine->count_remaining = 200;
    bm_loop(engine, 1); bm_loop(engine, 0);
    assert(engine->count_remaining == 200);
    // Feed a known output history with a synthetic backend delay.
    engine->offline = false;
    engine->output_latency_ns = 200000000;
    engine->history_count = 1;
    auto& stamp = engine->history[0];
    stamp.start = 100; stamp.count = 4410;
    stamp.time = clock_ns() - 250000000; stamp.sequence = 2;
    auto audible = engine->audible_frames();
    assert(audible >= 2305 && audible < 2800);
    stamp.time = clock_ns() + 100000000;
    assert(engine->audible_frames() == 0);
    engine->offline = true;
    bm_destroy(engine);
    std::cout << "buffered repeat boundaries, countdown and output history passed\n";
}
