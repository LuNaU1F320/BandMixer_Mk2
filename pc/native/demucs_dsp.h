#pragma once
#include <cmath>
#include <vector>
#include <algorithm>
#include <cstdint>
#include <cstddef>
#include "demucs_fft.h"

namespace bandmixer {

class DemucsDSP {
public:
    static constexpr size_t kNfft = 4096;
    static constexpr size_t kHopLength = 1024;
    static constexpr size_t kSegmentSamples = 343980; // 7.8s * 44100
    static constexpr size_t kOverlapStride = 257985;  // 0.75 * 343980
    static constexpr size_t kMaxShift = 22050;        // 0.5s * 44100
    static constexpr size_t kFqBins = 2048;           // Dropped Nyquist
    static constexpr size_t kTimeFrames = 336;        // Truncated frames
    static constexpr size_t kTotalIstftFrames = 340;   // 2 pad left + 336 + 2 pad right
    static constexpr size_t kPadLeft = 1536;          // kHopLength / 2 * 3
    static constexpr size_t kPadRight = 1620;         // 1536 + 336*1024 - 343980
    static constexpr size_t kCenterPad = 2048;        // kNfft / 2
    static constexpr size_t kInnerPadded = kPadLeft + kSegmentSamples + kPadRight; // 347136
    static constexpr size_t kTotalIstftLen = (kTotalIstftFrames - 1) * kHopLength + kNfft; // 351232
    static constexpr size_t kFinalCropOffset = kCenterPad + kPadLeft; // 2048 + 1536 = 3584

    DemucsDSP() {
        init_windows();
    }

    const DemucsFFT4096& fft() const { return fft_; }
    const std::vector<float>& hann_window() const { return hann_window_; }
    const std::vector<float>& istft_win_sq() const { return istft_win_sq_; }

    // Reflect padding for 1D float signal.
    // Given source of length L, fills dst of length (pad_left + L + pad_right).
    static void reflect_pad(const float* src, size_t L, size_t pad_left, size_t pad_right, float* dst) {
        if (L == 0) return;
        // Copy central signal
        std::copy(src, src + L, dst + pad_left);

        // Reflect left (excluding index 0)
        for (size_t i = 0; i < pad_left; ++i) {
            size_t src_idx = (i + 1) % (2 * L - 2);
            if (src_idx >= L) src_idx = 2 * L - 2 - src_idx;
            dst[pad_left - 1 - i] = src[src_idx];
        }

        // Reflect right (excluding index L-1)
        for (size_t i = 0; i < pad_right; ++i) {
            size_t src_idx = (i + 1) % (2 * L - 2);
            if (src_idx >= L) src_idx = 2 * L - 2 - src_idx;
            dst[pad_left + L + i] = src[L - 1 - src_idx];
        }
    }

    // Full-track reference mean and standard deviation (sample std, N-1).
    static void compute_ref_mean_std(const float* ch0, const float* ch1, size_t length,
                                     float& out_mean, float& out_std) {
        if (length == 0) {
            out_mean = 0.0f;
            out_std = 0.0f;
            return;
        }
        double sum = 0.0;
        for (size_t i = 0; i < length; ++i) {
            double ref = 0.5 * (static_cast<double>(ch0[i]) + static_cast<double>(ch1[i]));
            sum += ref;
        }
        double mean = sum / static_cast<double>(length);

        double var_sum = 0.0;
        for (size_t i = 0; i < length; ++i) {
            double ref = 0.5 * (static_cast<double>(ch0[i]) + static_cast<double>(ch1[i]));
            double diff = ref - mean;
            var_sum += diff * diff;
        }
        double std_val = (length > 1) ? std::sqrt(var_sum / static_cast<double>(length - 1)) : 0.0;
        if (!std::isfinite(std_val)) std_val = 0.0;

        out_mean = static_cast<float>(mean);
        out_std = static_cast<float>(std_val);
    }

    // Sample mean and sample std (N-1) of arbitrary float buffer.
    static void compute_sample_mean_std(const float* data, size_t count, float& out_mean, float& out_std) {
        if (count == 0) {
            out_mean = 0.0f;
            out_std = 0.0f;
            return;
        }
        double sum = 0.0;
        for (size_t i = 0; i < count; ++i) {
            sum += static_cast<double>(data[i]);
        }
        double mean = sum / static_cast<double>(count);

        double var_sum = 0.0;
        for (size_t i = 0; i < count; ++i) {
            double diff = static_cast<double>(data[i]) - mean;
            var_sum += diff * diff;
        }
        double std_val = (count > 1) ? std::sqrt(var_sum / static_cast<double>(count - 1)) : 0.0;
        if (!std::isfinite(std_val)) std_val = 0.0;

        out_mean = static_cast<float>(mean);
        out_std = static_cast<float>(std_val);
    }

    // Preprocessing for a single 7.8s chunk (343980 samples per channel).
    // in_l, in_r: input waveform channels (length kSegmentSamples).
    // out_spec_norm: [4, 2048, 336] float32 buffer (planar: ch0, ch1, ch2, ch3).
    // out_wave_norm: [2, 343980] float32 buffer.
    // out_spec_mean, out_spec_std, out_wave_mean, out_wave_std: scalar statistics for denorm.
    void process_chunk_forward(const float* in_l, const float* in_r,
                              float* out_spec_norm, float* out_wave_norm,
                              float& out_spec_mean, float& out_spec_std,
                              float& out_wave_mean, float& out_wave_std) const {
        // 1. Time branch normalization
        std::vector<float> wave_concat(2 * kSegmentSamples);
        std::copy(in_l, in_l + kSegmentSamples, wave_concat.data());
        std::copy(in_r, in_r + kSegmentSamples, wave_concat.data() + kSegmentSamples);
        compute_sample_mean_std(wave_concat.data(), wave_concat.size(), out_wave_mean, out_wave_std);

        float wave_denom = 1e-5f + out_wave_std;
        for (size_t i = 0; i < kSegmentSamples; ++i) {
            out_wave_norm[i] = (in_l[i] - out_wave_mean) / wave_denom;
            out_wave_norm[kSegmentSamples + i] = (in_r[i] - out_wave_mean) / wave_denom;
        }

        // 2. Frequency branch STFT
        constexpr size_t kTotalPadded = kCenterPad + kInnerPadded + kCenterPad; // 351232
        std::vector<float> padded(kTotalPadded);
        std::vector<float> frame_in(kNfft);
        std::vector<float> fft_re(DemucsFFT4096::kBins);
        std::vector<float> fft_im(DemucsFFT4096::kBins);

        constexpr size_t kChStride = kFqBins * kTimeFrames; // 2048 * 336 = 688128
        float* ch0_re = out_spec_norm;               // L Real
        float* ch1_im = out_spec_norm + kChStride;   // L Imag
        float* ch2_re = out_spec_norm + 2 * kChStride; // R Real
        float* ch3_im = out_spec_norm + 3 * kChStride; // R Imag

        const float* channels[2] = { in_l, in_r };
        float* targets_re[2] = { ch0_re, ch2_re };
        float* targets_im[2] = { ch1_im, ch3_im };

        for (int c = 0; c < 2; ++c) {
            // First pad1d reflect: left 1536, right 1620
            std::vector<float> inner(kInnerPadded);
            reflect_pad(channels[c], kSegmentSamples, kPadLeft, kPadRight, inner.data());
            // Center pad reflect: 2048 on both sides
            reflect_pad(inner.data(), kInnerPadded, kCenterPad, kCenterPad, padded.data());

            // 340 frames total, drop first 2 and last 2 -> 336 frames (indices 2..337)
            for (size_t f = 0; f < kTimeFrames; ++f) {
                size_t frame_idx = 2 + f;
                size_t start = frame_idx * kHopLength;
                for (size_t n = 0; n < kNfft; ++n) {
                    frame_in[n] = padded[start + n] * hann_window_[n];
                }
                fft_.rfft(frame_in.data(), fft_re.data(), fft_im.data());

                // Store dropped Nyquist bins (0..2047)
                for (size_t bin = 0; bin < kFqBins; ++bin) {
                    size_t out_idx = bin * kTimeFrames + f;
                    targets_re[c][out_idx] = fft_re[bin];
                    targets_im[c][out_idx] = fft_im[bin];
                }
            }
        }

        // 3. Spectrogram normalization across (C, Fq, T)
        size_t total_spec_elems = 4 * kChStride;
        compute_sample_mean_std(out_spec_norm, total_spec_elems, out_spec_mean, out_spec_std);
        float spec_denom = 1e-5f + out_spec_std;
        for (size_t i = 0; i < total_spec_elems; ++i) {
            out_spec_norm[i] = (out_spec_norm[i] - out_spec_mean) / spec_denom;
        }
    }

    // Postprocessing for a single 7.8s chunk for 4 sources.
    // in_spec_out: [4, 4, 2048, 336] float32 from ONNX
    // in_wave_out: [4, 2, 343980] float32 from ONNX
    // out_recombined: [4, 2, 343980] float32 combined output
    void process_chunk_backward(const float* in_spec_out, const float* in_wave_out,
                                float spec_mean, float spec_std,
                                float wave_mean, float wave_std,
                                float* out_recombined, size_t source_count = 4) const {
        constexpr size_t kChStride = kFqBins * kTimeFrames; // 688128
        constexpr size_t kSourceSpecStride = 4 * kChStride; // 4 channels * 688128
        constexpr size_t kSourceWaveStride = 2 * kSegmentSamples; // 2 channels * 343980

        std::vector<float> ifft_re(DemucsFFT4096::kBins, 0.0f);
        std::vector<float> ifft_im(DemucsFFT4096::kBins, 0.0f);
        std::vector<float> frame_out(kNfft);

        for (size_t s = 0; s < source_count; ++s) {
            const float* s_spec = in_spec_out + s * kSourceSpecStride;
            const float* s_wave = in_wave_out + s * kSourceWaveStride;
            float* s_out = out_recombined + s * kSourceWaveStride;

            for (size_t c = 0; c < 2; ++c) {
                // Denormalized channels: c=0 -> ch0_re, ch1_im; c=1 -> ch2_re, ch3_im
                const float* spec_re = s_spec + (2 * c) * kChStride;
                const float* spec_im = s_spec + (2 * c + 1) * kChStride;

                std::vector<float> istft_accum(kTotalIstftLen, 0.0f);

                // Numerator: populated for the 336 active frames (f = 0..335, frame_idx = 2..337)
                for (size_t f = 0; f < kTimeFrames; ++f) {
                    size_t frame_idx = 2 + f;
                    size_t start = frame_idx * kHopLength;

                    // Nyquist bin 2048 is 0.0f
                    for (size_t bin = 0; bin < kFqBins; ++bin) {
                        size_t in_idx = bin * kTimeFrames + f;
                        ifft_re[bin] = spec_re[in_idx] * spec_std + spec_mean;
                        ifft_im[bin] = spec_im[in_idx] * spec_std + spec_mean;
                    }
                    ifft_re[kFqBins] = 0.0f;
                    ifft_im[kFqBins] = 0.0f;

                    fft_.irfft(ifft_re.data(), ifft_im.data(), frame_out.data());

                    for (size_t n = 0; n < kNfft; ++n) {
                        istft_accum[start + n] += frame_out[n] * hann_window_[n];
                    }
                }

                // Denominator: PRECOMPUTED across ALL 340 frames (including zero-spectrum padded frames 0, 1, 338, 339).
                // Crop from kFinalCropOffset = kCenterPad + kPadLeft = 2048 + 1536 = 3584
                const float* wave_c = s_wave + c * kSegmentSamples;
                float* out_c = s_out + c * kSegmentSamples;

                for (size_t i = 0; i < kSegmentSamples; ++i) {
                    float w_sq = istft_win_sq_[kFinalCropOffset + i];
                    float spec_wave = (w_sq > 1e-8f) ? (istft_accum[kFinalCropOffset + i] / w_sq) : 0.0f;
                    float time_wave = wave_c[i] * wave_std + wave_mean;
                    out_c[i] = spec_wave + time_wave;
                }
            }
        }
    }

private:
    DemucsFFT4096 fft_;
    std::vector<float> hann_window_;
    std::vector<float> istft_win_sq_;

    void init_windows() {
        constexpr double pi = 3.141592653589793238462643383279502884;
        hann_window_.resize(kNfft);
        for (size_t n = 0; n < kNfft; ++n) {
            // Periodic Hann window (PyTorch default): 0.5 * (1 - cos(2pi*n / N))
            double val = 0.5 * (1.0 - std::cos(2.0 * pi * static_cast<double>(n) / static_cast<double>(kNfft)));
            hann_window_[n] = static_cast<float>(val);
        }

        // Precompute ISTFT squared window denominator across ALL 340 frames
        istft_win_sq_.assign(kTotalIstftLen, 0.0f);
        for (size_t f = 0; f < kTotalIstftFrames; ++f) {
            size_t start = f * kHopLength;
            for (size_t n = 0; n < kNfft; ++n) {
                float w = hann_window_[n];
                istft_win_sq_[start + n] += w * w;
            }
        }
    }
};

} // namespace bandmixer
