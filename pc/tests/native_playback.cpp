#include "../native/playback.h"
#include <algorithm>
#include <array>
#include <cassert>
#include <cmath>
#include <filesystem>
#include <fstream>
#include <iostream>
#include <string>
#include <vector>

int main(int argc, char** argv) {
    assert(argc == 2 || argc == 3);
    auto directory = std::filesystem::path(argv[1]);
    const std::string extension = argc == 3 ? argv[2] : ".wav";
    std::array<std::string, 4> strings;
    std::array<const char*, 4> paths;
    uint64_t frames = 0;
    for (int i = 0; i < 4; ++i) {
        strings[i] = (directory / ("part" + std::to_string(i) + extension)).u8string(); paths[i] = strings[i].c_str();
        uint64_t count; uint32_t rate, channels;
        assert(bm_probe(paths[i], &count, &rate, &channels));
        assert(count == 176437 && rate == 44100 && channels == 2);
        frames = count;
    }
    const double duration = double(frames) / 44100;
    bm_engine* engine = bm_create(1); assert(engine);
    assert(bm_load(engine, paths.data()));
    std::array<float, 2048> samples;
    for (float speed : {1.f, .75f, .5f}) {
        bm_seek(engine, 0); bm_speed(engine, speed);
        std::ofstream file(directory / ("speed" + std::to_string(int(speed * 100)) + ".f32"), std::ios::binary);
        uint64_t total = 0;
        while (auto n = bm_render_offline(engine, samples.data(), 1024)) {
            file.write(reinterpret_cast<char*>(samples.data()), n * 2 * sizeof(float));
            total += n; assert(total < 1000000);
        }
        std::cout << "speed=" << speed << " frames=" << total << " cursor=" << bm_state(engine).position << '\n';
        assert(std::abs(double(total) - double(frames) / speed) < 4410);
    }
    // The opposite-phase pair must cancel at every transport position, not drift independently.
    bm_speed(engine, 1); bm_gain(engine, 2, 0); bm_gain(engine, 3, 0);
    for (double position : {0.0, .37, 2.63}) {
        bm_seek(engine, position); auto n = bm_render_offline(engine, samples.data(), 1024); assert(n == 1024);
        for (size_t i = 0; i < n * 2; ++i) assert(std::abs(samples[i]) < 0.00001);
    }
    bm_loop(engine, 1); bm_seek(engine, 3.99);
    for (int j = 0; j < 80; ++j) {
        assert(bm_render_offline(engine, samples.data(), 1024) == 1024);
        for (float s : samples) assert(std::abs(s) < .00001);
    }
    double loop_position = bm_state(engine).position;
    bm_loop(engine, 0);
    uint64_t remainder = 0;
    while (auto n = bm_render_offline(engine, samples.data(), 1024)) remainder += n;
    assert(std::abs(double(remainder) - (duration - loop_position) * 44100) < 2);
    bm_seek(engine, 1.25);
    auto before = bm_state(engine).position; bm_pause(engine); assert(bm_state(engine).position == before);
    bm_destroy(engine);
    std::cout << "native transport, synchronization, mute and loop checks passed\n";
}
