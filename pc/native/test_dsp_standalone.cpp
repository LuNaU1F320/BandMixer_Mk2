#include <iostream>
#include <fstream>
#include <vector>
#include <cmath>
#include <cassert>
#include <iomanip>
#include "demucs_dsp.h"

static std::vector<float> read_binary_floats(const std::string& path, size_t expected_count) {
    std::ifstream file(path, std::ios::binary);
    if (!file.is_open()) {
        std::cerr << "Failed to open file: " << path << std::endl;
        std::exit(1);
    }
    std::vector<float> data(expected_count);
    file.read(reinterpret_cast<char*>(data.data()), expected_count * sizeof(float));
    if (!file) {
        std::cerr << "Failed to read " << expected_count << " floats from " << path << std::endl;
        std::exit(1);
    }
    return data;
}

int main() {
    std::cout << "======================================================" << std::endl;
    std::cout << "DemucsDSP C++ Bit-Level & Boundary Verification Test" << std::endl;
    std::cout << "======================================================" << std::endl;

    bandmixer::DemucsDSP dsp;

    // Test A: Deliberately non-zero imaginary component at DC and Nyquist
    std::cout << "\n[Test A] Non-zero imaginary DC & Nyquist semantics..." << std::endl;
    std::vector<float> in_re(2049, 1.0f);
    std::vector<float> in_im(2049, 1.0f);
    // Deliberately set non-zero imaginary parts at DC and Nyquist
    in_im[0] = 999.0f;
    in_im[2048] = -888.0f;

    std::vector<float> out_with_im(4096);
    dsp.fft().irfft(in_re.data(), in_im.data(), out_with_im.data());

    // Compare with DC and Nyquist zeroed: must be identical
    in_im[0] = 0.0f;
    in_im[2048] = 0.0f;
    std::vector<float> out_zeroed(4096);
    dsp.fft().irfft(in_re.data(), in_im.data(), out_zeroed.data());

    float dc_nyq_diff = 0.0f;
    for (size_t i = 0; i < 4096; ++i) {
        float diff = std::abs(out_with_im[i] - out_zeroed[i]);
        if (diff > dc_nyq_diff) dc_nyq_diff = diff;
    }
    std::cout << "  irfft DC/Nyquist imaginary immunity max diff: " << dc_nyq_diff << std::endl;
    assert(dc_nyq_diff == 0.0f);

    // Load test vectors generated from PyTorch reference
    const std::string base_dir = "pc/artifacts/dsp_test/";
    auto in_l = read_binary_floats(base_dir + "in_l.bin", bandmixer::DemucsDSP::kSegmentSamples);
    auto in_r = read_binary_floats(base_dir + "in_r.bin", bandmixer::DemucsDSP::kSegmentSamples);
    auto py_spec_norm = read_binary_floats(base_dir + "py_spec_norm.bin", 4 * 2048 * 336);
    auto py_wave_norm = read_binary_floats(base_dir + "py_wave_norm.bin", 2 * 343980);
    auto spec_out = read_binary_floats(base_dir + "spec_out.bin", 4 * 4 * 2048 * 336);
    auto wave_out = read_binary_floats(base_dir + "wave_out.bin", 4 * 2 * 343980);
    auto py_recombined = read_binary_floats(base_dir + "py_recombined.bin", 4 * 2 * 343980);
    auto py_ispec = read_binary_floats(base_dir + "py_ispec.bin", 4 * 2 * 343980);

    // Test B: Forward DSP: C++ STFT & Normalization vs PyTorch
    std::cout << "\n[Test B] Testing C++ Forward DSP (STFT & Normalization)..." << std::endl;
    std::vector<float> cpp_spec_norm(4 * 2048 * 336);
    std::vector<float> cpp_wave_norm(2 * 343980);
    float spec_m = 0, spec_s = 0, wave_m = 0, wave_s = 0;

    dsp.process_chunk_forward(in_l.data(), in_r.data(),
                              cpp_spec_norm.data(), cpp_wave_norm.data(),
                              spec_m, spec_s, wave_m, wave_s);

    float max_spec_diff = 0.0f;
    double spec_sq_err = 0.0;
    for (size_t i = 0; i < cpp_spec_norm.size(); ++i) {
        float diff = std::abs(cpp_spec_norm[i] - py_spec_norm[i]);
        if (diff > max_spec_diff) max_spec_diff = diff;
        spec_sq_err += static_cast<double>(diff) * diff;
    }
    double spec_rmse = std::sqrt(spec_sq_err / cpp_spec_norm.size());

    float max_wave_diff = 0.0f;
    for (size_t i = 0; i < cpp_wave_norm.size(); ++i) {
        float diff = std::abs(cpp_wave_norm[i] - py_wave_norm[i]);
        if (diff > max_wave_diff) max_wave_diff = diff;
    }

    std::cout << "  Forward Spectrogram Max Error: " << std::scientific << std::setprecision(6) << max_spec_diff << " (RMSE: " << spec_rmse << ")" << std::endl;
    std::cout << "  Forward Waveform Max Error:    " << max_wave_diff << std::endl;
    assert(max_spec_diff < 5e-5f);
    assert(max_wave_diff < 1e-6f);

    // Test C: Backward DSP: C++ iSTFT & Branch Recombination vs PyTorch ht._ispec
    std::cout << "\n[Test C] Testing C++ Backward DSP (iSTFT & Full 340-Frame Envelope)..." << std::endl;
    std::vector<float> cpp_recombined(4 * 2 * 343980);

    dsp.process_chunk_backward(spec_out.data(), wave_out.data(),
                               spec_m, spec_s, wave_m, wave_s,
                               cpp_recombined.data());

    float max_recomb_diff = 0.0f;
    double recomb_sq_err = 0.0;
    for (size_t i = 0; i < cpp_recombined.size(); ++i) {
        float diff = std::abs(cpp_recombined[i] - py_recombined[i]);
        if (diff > max_recomb_diff) max_recomb_diff = diff;
        recomb_sq_err += static_cast<double>(diff) * diff;
    }
    double recomb_rmse = std::sqrt(recomb_sq_err / cpp_recombined.size());

    std::cout << "  Overall Recombined Max Error: " << std::scientific << max_recomb_diff << " (RMSE: " << recomb_rmse << ")" << std::endl;
    assert(max_recomb_diff < 5e-5f);

    // Test D: Boundary-specific verification: First 2048 and Last 2048 samples of chunk
    std::cout << "\n[Test D] Testing Boundary Envelopes (First 2048 and Last 2048 samples)..." << std::endl;
    for (size_t s = 0; s < 4; ++s) {
        for (size_t c = 0; c < 2; ++c) {
            size_t offset = (s * 2 + c) * bandmixer::DemucsDSP::kSegmentSamples;
            float first_2048_max = 0.0f;
            float last_2048_max = 0.0f;

            for (size_t i = 0; i < 2048; ++i) {
                float diff_first = std::abs(cpp_recombined[offset + i] - py_recombined[offset + i]);
                if (diff_first > first_2048_max) first_2048_max = diff_first;

                size_t last_idx = bandmixer::DemucsDSP::kSegmentSamples - 2048 + i;
                float diff_last = std::abs(cpp_recombined[offset + last_idx] - py_recombined[offset + last_idx]);
                if (diff_last > last_2048_max) last_2048_max = diff_last;
            }

            std::cout << "  Source " << s << " Ch " << c
                      << " -> First 2048 Max Error: " << first_2048_max
                      << " | Last 2048 Max Error: " << last_2048_max << std::endl;

            assert(first_2048_max < 5e-5f);
            assert(last_2048_max < 5e-5f);
        }
    }

    std::cout << "\n======================================================" << std::endl;
    std::cout << "ALL DEMUCS DSP C++ TESTS PASSED WITH EXACT BOUNDARIES!" << std::endl;
    std::cout << "======================================================" << std::endl;
    return 0;
}
