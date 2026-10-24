#include "demucs_engine.h"
#include "demucs_dsp.h"

#include <onnxruntime_cxx_api.h>
#include <iostream>
#include <vector>
#include <string>
#include <cstring>
#include <cmath>
#include <limits>
#include <random>
#include <memory>
#include <stdexcept>
#include <atomic>
#include <thread>
#include <chrono>

namespace bandmixer {

// RAII Scope Guard for safe background cancellation watcher
class CancelWatcherGuard {
public:
    CancelWatcherGuard(
        DemucsCancelCallback cancel_cb,
        void* cancel_user_data,
        Ort::RunOptions& run_options,
        std::atomic<bool>& cancelled
    ) : stop_flag_(false) {
        if (!cancel_cb) return;

        thread_ = std::thread([this, cancel_cb, cancel_user_data, &run_options, &cancelled]() {
            try {
                while (!stop_flag_.load(std::memory_order_relaxed)) {
                    try {
                        if (cancel_cb(cancel_user_data)) {
                            cancelled.store(true, std::memory_order_relaxed);
                            try {
                                run_options.SetTerminate();
                            } catch (...) {
                                // Catch SetTerminate errors inside watcher so none escapes thread
                            }
                            break;
                        }
                    } catch (...) {
                        // User callback error; stop watcher safely
                        break;
                    }
                    std::this_thread::sleep_for(std::chrono::milliseconds(20));
                }
            } catch (...) {
                // Ensure no exception ever escapes the background thread
            }
        });
    }

    ~CancelWatcherGuard() {
        stop();
    }

    void stop() {
        stop_flag_.store(true, std::memory_order_relaxed);
        if (thread_.joinable()) {
            thread_.join();
        }
    }

    CancelWatcherGuard(const CancelWatcherGuard&) = delete;
    CancelWatcherGuard& operator=(const CancelWatcherGuard&) = delete;

private:
    std::atomic<bool> stop_flag_;
    std::thread thread_;
};

class DemucsEngine {
public:
    explicit DemucsEngine(const wchar_t* model_path, int num_threads = 4, size_t sources = 4)
        : env_(ORT_LOGGING_LEVEL_WARNING, "BandMixerDemucs"), sources_(sources) {
        if (sources_ != 4 && sources_ != 6) throw std::runtime_error("Expected four or six sources");
        session_options_.SetIntraOpNumThreads(num_threads > 0 ? num_threads : 4);
        // The default CPU arena retained nearly 5 GiB on the 8-second PC probe.
        // Release temporary operator buffers instead of retaining the arena high-water mark.
        session_options_.DisableCpuMemArena();
        session_options_.DisableMemPattern();
        session_options_.SetGraphOptimizationLevel(GraphOptimizationLevel::ORT_ENABLE_ALL);

        #ifdef _WIN32
        session_ = std::make_unique<Ort::Session>(env_, model_path, session_options_);
        #else
        // Non-Windows path conversion if ever compiled for other platforms
        #endif

        validate_session();

        memory_info_ = Ort::MemoryInfo::CreateCpu(OrtArenaAllocator, OrtMemTypeDefault);

        // Pre-allocate chunk buffers
        spec_input_buf_.resize(4 * DemucsDSP::kFqBins * DemucsDSP::kTimeFrames); // [1, 4, 2048, 336]
        wave_input_buf_.resize(2 * DemucsDSP::kSegmentSamples);                  // [1, 2, 343980]
        recombined_buf_.resize(sources_ * 2 * DemucsDSP::kSegmentSamples);             // [4, 2, 343980]
    }

    void validate_session() {
        size_t in_count = session_->GetInputCount();
        if (in_count != 2) {
            throw std::runtime_error("Demucs ONNX model must have exactly 2 inputs, got " + std::to_string(in_count));
        }
        size_t out_count = session_->GetOutputCount();
        if (out_count != 2) {
            throw std::runtime_error("Demucs ONNX model must have exactly 2 outputs, got " + std::to_string(out_count));
        }

        Ort::AllocatorWithDefaultOptions alloc;

        // Input 0: spectrogram [1, 4, 2048, 336]
        // Retain TypeInfo owner in local to prevent accessing freed metadata
        auto in0_name = session_->GetInputNameAllocated(0, alloc);
        if (std::string(in0_name.get()) != "spectrogram") {
            throw std::runtime_error("Expected input 0 to be 'spectrogram', got '" + std::string(in0_name.get()) + "'");
        }
        Ort::TypeInfo in0_type_info = session_->GetInputTypeInfo(0);
        auto in0_tensor_info = in0_type_info.GetTensorTypeAndShapeInfo();
        if (in0_tensor_info.GetElementType() != ONNX_TENSOR_ELEMENT_DATA_TYPE_FLOAT) {
            throw std::runtime_error("Input 0 ('spectrogram') must be float32");
        }
        auto in0_shape = in0_tensor_info.GetShape();
        if (in0_shape.size() != 4 || in0_shape[0] != 1 || in0_shape[1] != 4 || in0_shape[2] != 2048 || in0_shape[3] != 336) {
            throw std::runtime_error("Input 0 shape mismatch, expected [1, 4, 2048, 336]");
        }

        // Input 1: waveform [1, 2, 343980]
        auto in1_name = session_->GetInputNameAllocated(1, alloc);
        if (std::string(in1_name.get()) != "waveform") {
            throw std::runtime_error("Expected input 1 to be 'waveform', got '" + std::string(in1_name.get()) + "'");
        }
        Ort::TypeInfo in1_type_info = session_->GetInputTypeInfo(1);
        auto in1_tensor_info = in1_type_info.GetTensorTypeAndShapeInfo();
        if (in1_tensor_info.GetElementType() != ONNX_TENSOR_ELEMENT_DATA_TYPE_FLOAT) {
            throw std::runtime_error("Input 1 ('waveform') must be float32");
        }
        auto in1_shape = in1_tensor_info.GetShape();
        if (in1_shape.size() != 3 || in1_shape[0] != 1 || in1_shape[1] != 2 || in1_shape[2] != 343980) {
            throw std::runtime_error("Input 1 shape mismatch, expected [1, 2, 343980]");
        }

        // Output 0: spectrogram_out [1, 4, 4, 2048, 336]
        auto out0_name = session_->GetOutputNameAllocated(0, alloc);
        if (std::string(out0_name.get()) != "spectrogram_out") {
            throw std::runtime_error("Expected output 0 to be 'spectrogram_out', got '" + std::string(out0_name.get()) + "'");
        }
        Ort::TypeInfo out0_type_info = session_->GetOutputTypeInfo(0);
        auto out0_tensor_info = out0_type_info.GetTensorTypeAndShapeInfo();
        if (out0_tensor_info.GetElementType() != ONNX_TENSOR_ELEMENT_DATA_TYPE_FLOAT) {
            throw std::runtime_error("Output 0 ('spectrogram_out') must be float32");
        }
        auto out0_shape = out0_tensor_info.GetShape();
        if (out0_shape.size() != 5 || out0_shape[0] != 1 || out0_shape[1] != int64_t(sources_) || out0_shape[2] != 4 || out0_shape[3] != 2048 || out0_shape[4] != 336) {
            throw std::runtime_error("Output 0 shape mismatch, expected [1, 4, 4, 2048, 336]");
        }

        // Output 1: waveform_out [1, 4, 2, 343980]
        auto out1_name = session_->GetOutputNameAllocated(1, alloc);
        if (std::string(out1_name.get()) != "waveform_out") {
            throw std::runtime_error("Expected output 1 to be 'waveform_out', got '" + std::string(out1_name.get()) + "'");
        }
        Ort::TypeInfo out1_type_info = session_->GetOutputTypeInfo(1);
        auto out1_tensor_info = out1_type_info.GetTensorTypeAndShapeInfo();
        if (out1_tensor_info.GetElementType() != ONNX_TENSOR_ELEMENT_DATA_TYPE_FLOAT) {
            throw std::runtime_error("Output 1 ('waveform_out') must be float32");
        }
        auto out1_shape = out1_tensor_info.GetShape();
        if (out1_shape.size() != 4 || out1_shape[0] != 1 || out1_shape[1] != int64_t(sources_) || out1_shape[2] != 2 || out1_shape[3] != 343980) {
            throw std::runtime_error("Output 1 shape mismatch, expected [1, 4, 2, 343980]");
        }
    }

    int separate(
        const float* in_l,
        const float* in_r,
        size_t num_frames,
        float* const* out_parts,
        const DemucsSeparationOptions& opts,
        DemucsProgressCallback progress_cb,
        void* progress_user_data,
        DemucsCancelCallback cancel_cb,
        void* cancel_user_data
    ) {
        if (num_frames == 0) return 0;

        if (cancel_cb && cancel_cb(cancel_user_data)) {
            return -2;
        }

        if (progress_cb) {
            progress_cb(0.01f, "전체 음원 정규화 중", progress_user_data);
        }

        // 1. Full-track reference mean and std normalization
        float ref_mean = 0.0f;
        float ref_std = 0.0f;
        DemucsDSP::compute_ref_mean_std(in_l, in_r, num_frames, ref_mean, ref_std);

        // Clamped to float32 epsilon like PyTorch clamp_min(finfo.eps)
        const float eps = std::numeric_limits<float>::epsilon();
        float norm_std = (std::isfinite(ref_std) && ref_std > eps) ? ref_std : eps;

        std::vector<float> norm_l(num_frames);
        std::vector<float> norm_r(num_frames);
        for (size_t i = 0; i < num_frames; ++i) {
            norm_l[i] = (in_l[i] - ref_mean) / norm_std;
            norm_r[i] = (in_r[i] - ref_mean) / norm_std;
        }

        // 2. Shifts configuration
        int shifts = (opts.shifts > 0) ? opts.shifts : 1;
        int fixed_shift = opts.fixed_shift_offset;

        // Output accumulator buffers for full length
        // Sources: 0: Drums, 1: Bass, 2: Other, 3: Vocals (Demucs internal source order)
        std::vector<std::vector<float>> accum_l(sources_, std::vector<float>(num_frames, 0.0f));
        std::vector<std::vector<float>> accum_r(sources_, std::vector<float>(num_frames, 0.0f));

        std::random_device rd;
        std::mt19937 rng(rd());
        std::uniform_int_distribution<int> shift_dist(0, static_cast<int>(DemucsDSP::kMaxShift));

        // Padded mix: TensorChunk(mix).padded(length + 2 * max_shift) with zero padding
        const size_t max_shift = DemucsDSP::kMaxShift; // 22050
        const size_t padded_total = num_frames + 2 * max_shift;
        std::vector<float> shift_padded_l(padded_total, 0.0f);
        std::vector<float> shift_padded_r(padded_total, 0.0f);
        std::memcpy(shift_padded_l.data() + max_shift, norm_l.data(), num_frames * sizeof(float));
        std::memcpy(shift_padded_r.data() + max_shift, norm_r.data(), num_frames * sizeof(float));

        const size_t segment = DemucsDSP::kSegmentSamples; // 343980
        const size_t stride = DemucsDSP::kOverlapStride;   // 257985

        // Precompute triangle weight
        std::vector<float> weight(segment);
        const size_t half_seg = segment / 2;
        for (size_t i = 0; i < half_seg; ++i) {
            weight[i] = static_cast<float>(i + 1) / static_cast<float>(half_seg);
            weight[segment - 1 - i] = weight[i];
        }

        // Setup active inference cancellation mechanism with RAII guard
        Ort::RunOptions run_options;
        std::atomic<bool> cancelled{false};
        CancelWatcherGuard watcher_guard(cancel_cb, cancel_user_data, run_options, cancelled);

        for (int shift_idx = 0; shift_idx < shifts; ++shift_idx) {
            if (cancelled.load(std::memory_order_relaxed) || (cancel_cb && cancel_cb(cancel_user_data))) {
                return -2;
            }

            int shift_offset = 0;
            if (fixed_shift >= 0) {
                shift_offset = fixed_shift;
            } else {
                shift_offset = shift_dist(rng);
            }
            if (shift_offset < 0) shift_offset = 0;
            if (static_cast<size_t>(shift_offset) > max_shift) {
                shift_offset = static_cast<int>(max_shift);
            }

            // shifted is TensorChunk(padded_mix, shift_offset, length + max_shift - shift_offset)
            const size_t shifted_len = num_frames + max_shift - shift_offset;
            const size_t num_chunks = (shifted_len + stride - 1) / stride;

            std::vector<std::vector<float>> shift_out_l(sources_, std::vector<float>(shifted_len, 0.0f));
            std::vector<std::vector<float>> shift_out_r(sources_, std::vector<float>(shifted_len, 0.0f));
            std::vector<float> sum_weight(shifted_len, 0.0f);

            for (size_t chunk_idx = 0; chunk_idx < num_chunks; ++chunk_idx) {
                if (cancelled.load(std::memory_order_relaxed) || (cancel_cb && cancel_cb(cancel_user_data))) {
                    return -2;
                }

                const size_t chunk_offset = chunk_idx * stride;
                const size_t chunk_len = std::min(segment, shifted_len - chunk_offset);

                if (progress_cb) {
                    float p = static_cast<float>(shift_idx * num_chunks + chunk_idx) / static_cast<float>(shifts * num_chunks);
                    progress_cb(0.05f + 0.85f * p, "CPU에서 파트 분리 중", progress_user_data);
                }

                // TensorChunk.padded(segment):
                // Flattened offset in padded_mix is (shift_offset + chunk_offset)
                const size_t delta = segment - chunk_len;
                const int64_t start = static_cast<int64_t>(shift_offset + chunk_offset) - static_cast<int64_t>(delta / 2);
                const int64_t end = start + static_cast<int64_t>(segment);
                const int64_t total_length = static_cast<int64_t>(padded_total);

                const int64_t correct_start = std::max<int64_t>(0, start);
                const int64_t correct_end = std::min<int64_t>(total_length, end);

                const int64_t pad_left = correct_start - start;
                const int64_t copy_count = correct_end - correct_start;

                std::vector<float> chunk_in_l(segment, 0.0f);
                std::vector<float> chunk_in_r(segment, 0.0f);

                if (copy_count > 0) {
                    std::memcpy(chunk_in_l.data() + pad_left, shift_padded_l.data() + correct_start, copy_count * sizeof(float));
                    std::memcpy(chunk_in_r.data() + pad_left, shift_padded_r.data() + correct_start, copy_count * sizeof(float));
                }

                // Forward DSP
                float spec_m = 0, spec_s = 0, wave_m = 0, wave_s = 0;
                dsp_.process_chunk_forward(chunk_in_l.data(), chunk_in_r.data(),
                                           spec_input_buf_.data(), wave_input_buf_.data(),
                                           spec_m, spec_s, wave_m, wave_s);

                // Run ONNX Core
                int64_t spec_shape[4] = {1, 4, static_cast<int64_t>(DemucsDSP::kFqBins), static_cast<int64_t>(DemucsDSP::kTimeFrames)};
                int64_t wave_shape[3] = {1, 2, static_cast<int64_t>(DemucsDSP::kSegmentSamples)};

                Ort::Value spec_tensor = Ort::Value::CreateTensor<float>(
                    memory_info_, spec_input_buf_.data(), spec_input_buf_.size(), spec_shape, 4);
                Ort::Value wave_tensor = Ort::Value::CreateTensor<float>(
                    memory_info_, wave_input_buf_.data(), wave_input_buf_.size(), wave_shape, 3);

                const char* input_names[] = {"spectrogram", "waveform"};
                const char* output_names[] = {"spectrogram_out", "waveform_out"};

                Ort::Value inputs[2] = { std::move(spec_tensor), std::move(wave_tensor) };

                std::vector<Ort::Value> outputs;
                try {
                    outputs = session_->Run(run_options, input_names, inputs, 2, output_names, 2);
                } catch (const Ort::Exception& oe) {
                    if (cancelled.load(std::memory_order_relaxed) || (cancel_cb && cancel_cb(cancel_user_data))) {
                        return -2;
                    }
                    throw;
                }

                const float* spec_out_ptr = outputs[0].GetTensorData<float>();
                const float* wave_out_ptr = outputs[1].GetTensorData<float>();

                // Backward DSP: iSTFT & branch recombination
                dsp_.process_chunk_backward(spec_out_ptr, wave_out_ptr,
                                            spec_m, spec_s, wave_m, wave_s,
                                            recombined_buf_.data(), sources_);

                // Center trim back to chunk_len (matching center_trim(chunk_out, chunk.length))
                const size_t crop_offset = delta / 2;

                for (size_t s = 0; s < sources_; ++s) {
                    const size_t s_stride = 2 * segment;
                    const float* s_recomb_l = recombined_buf_.data() + s * s_stride + crop_offset;
                    const float* s_recomb_r = recombined_buf_.data() + s * s_stride + segment + crop_offset;

                    for (size_t i = 0; i < chunk_len; ++i) {
                        float w = weight[i];
                        shift_out_l[s][chunk_offset + i] += w * s_recomb_l[i];
                        shift_out_r[s][chunk_offset + i] += w * s_recomb_r[i];
                    }
                }
                for (size_t i = 0; i < chunk_len; ++i) {
                    sum_weight[chunk_offset + i] += weight[i];
                }
            }

            // Normalize by sum_weight and unshift
            const size_t unshift_start = max_shift - shift_offset;
            for (size_t i = 0; i < num_frames; ++i) {
                float w = sum_weight[unshift_start + i];
                float inv_w = (w > 1e-8f) ? (1.0f / w) : 1.0f;
                for (size_t s = 0; s < sources_; ++s) {
                    accum_l[s][i] += shift_out_l[s][unshift_start + i] * inv_w;
                    accum_r[s][i] += shift_out_r[s][unshift_start + i] * inv_w;
                }
            }
        }

        // Average over shifts, denormalize by ref_mean and ref_std
        const float inv_shifts = 1.0f / static_cast<float>(shifts);
        for (size_t s = 0; s < sources_; ++s) {
            for (size_t i = 0; i < num_frames; ++i) {
                accum_l[s][i] = (accum_l[s][i] * inv_shifts) * ref_std + ref_mean;
                accum_r[s][i] = (accum_r[s][i] * inv_shifts) * ref_std + ref_mean;
            }
        }

        constexpr size_t rows[] = {1, 0, 2, 3, 4, 5};
        for (size_t s = 0; s < sources_; ++s) {
            std::copy(accum_l[rows[s]].begin(), accum_l[rows[s]].end(), out_parts[s * 2]);
            std::copy(accum_r[rows[s]].begin(), accum_r[rows[s]].end(), out_parts[s * 2 + 1]);
        }

        if (progress_cb) {
            progress_cb(1.0f, "분리 완료", progress_user_data);
        }
        return 0;
    }

private:
    Ort::Env env_;
    size_t sources_;
    Ort::SessionOptions session_options_;
    std::unique_ptr<Ort::Session> session_;
    Ort::MemoryInfo memory_info_{nullptr};
    DemucsDSP dsp_;

    std::vector<float> spec_input_buf_;
    std::vector<float> wave_input_buf_;
    std::vector<float> recombined_buf_;
};

} // namespace bandmixer

extern "C" {

DEMUCS_API int demucs_separate_sources_f32(
    const wchar_t* model_path, const float* in_l, const float* in_r, size_t num_frames,
    float* const* out_parts, size_t source_count,
    const DemucsSeparationOptions* options, DemucsProgressCallback progress_cb,
    void* progress_user_data, DemucsCancelCallback cancel_cb, void* cancel_user_data,
    char* err_buf, size_t err_buf_size
) {
    bool valid = model_path && in_l && in_r && out_parts && (source_count == 4 || source_count == 6);
    if (valid) for (size_t i = 0; i < source_count * 2; ++i) valid = valid && out_parts[i];
    if (!valid) {
        if (err_buf && err_buf_size) { std::strncpy(err_buf, "Invalid source buffers/count", err_buf_size - 1); err_buf[err_buf_size - 1] = 0; }
        return -1;
    }

    // Check cancellation before expensive session loading
    if (cancel_cb && cancel_cb(cancel_user_data)) {
        return -2;
    }

    try {
        DemucsSeparationOptions opts;
        if (options) {
            opts = *options;
        } else {
            opts.shifts = 1;
            opts.overlap = 0.25f;
            opts.fixed_shift_offset = -1;
            opts.num_threads = 4;
        }

        bandmixer::DemucsEngine engine(model_path, opts.num_threads, source_count);

        // Check cancellation again immediately after session load before computation
        if (cancel_cb && cancel_cb(cancel_user_data)) {
            return -2;
        }

        return engine.separate(
            in_l, in_r, num_frames,
            out_parts,
            opts,
            progress_cb, progress_user_data,
            cancel_cb, cancel_user_data
        );
    } catch (const std::exception& e) {
        if (err_buf && err_buf_size > 0) {
            std::strncpy(err_buf, e.what(), err_buf_size - 1);
            err_buf[err_buf_size - 1] = '\0';
        }
        return -1;
    } catch (...) {
        if (err_buf && err_buf_size > 0) {
            std::strncpy(err_buf, "Unknown native exception in demucs_separate_planar_f32", err_buf_size - 1);
            err_buf[err_buf_size - 1] = '\0';
        }
        return -1;
    }
}

DEMUCS_API int demucs_separate_planar_f32(
    const wchar_t* model_path,
    const float* in_l,
    const float* in_r,
    size_t num_frames,
    float* out_bass_l,   float* out_bass_r,
    float* out_drums_l,  float* out_drums_r,
    float* out_other_l,  float* out_other_r,
    float* out_vocals_l, float* out_vocals_r,
    const DemucsSeparationOptions* options,
    DemucsProgressCallback progress_cb,
    void* progress_user_data,
    DemucsCancelCallback cancel_cb,
    void* cancel_user_data,
    char* err_buf,
    size_t err_buf_size
) {
    float* parts[] = {out_bass_l, out_bass_r, out_drums_l, out_drums_r, out_other_l, out_other_r, out_vocals_l, out_vocals_r};
    return demucs_separate_sources_f32(model_path, in_l, in_r, num_frames, parts, 4,
        options, progress_cb, progress_user_data, cancel_cb, cancel_user_data, err_buf, err_buf_size);
}

} // extern "C"
