#pragma once
#include <algorithm>
#include <cmath>
#include <cstdint>
#include <vector>
#include <atomic>
#include <stdexcept>

namespace bandmixer {
constexpr int rate = 44100, segment = 343980, stride = segment * 9 / 10;
constexpr int fftSize = 4096, hop = 1024, bins = 2049, frames = 338;
constexpr int plane = bins * frames, inputFloats = 4 * plane, outputFloats = 16 * plane;
constexpr int modelRows[] = {3, 0, 1, 2};
inline int16_t quantize(float x) {
    if (!std::isfinite(x)) return 0;
    return static_cast<int16_t>(std::max(-32768.f, std::min(32767.f, std::trunc(x * 32768.f))));
}
struct Normalization { float mean, std; };

// The Android reference FFT is retained, including orthonormal scaling in both directions.
class ScnetDSP {
    const std::atomic<bool>* cancellation;
    void checkCancellation() const { if (cancellation && cancellation->load()) throw std::runtime_error("분리를 중단했습니다."); }
    std::vector<float> spectrum = std::vector<float>(inputFloats);
    std::vector<float> complex = std::vector<float>(fftSize * 2);
    std::vector<float> cosine = std::vector<float>(fftSize / 2);
    std::vector<float> sine = std::vector<float>(fftSize / 2);
    std::vector<int> reversed = std::vector<int>(fftSize), counts = std::vector<int>(segment);
    void transform(bool inverse) {
        for (int i = 0; i < fftSize; ++i) if (reversed[i] > i) {
            std::swap(complex[2*i], complex[2*reversed[i]]);
            std::swap(complex[2*i+1], complex[2*reversed[i]+1]);
        }
        for (int size = 2; size <= fftSize; size *= 2) {
            const int half = size / 2, step = fftSize / size;
            for (int base = 0; base < fftSize; base += size) for (int k = 0; k < half; ++k) {
                const float c = cosine[k*step], s = inverse ? sine[k*step] : -sine[k*step];
                const int even = 2*(base+k), odd = 2*(base+k+half);
                const float re = complex[odd]*c-complex[odd+1]*s, im = complex[odd]*s+complex[odd+1]*c;
                const float prevRe = complex[even], prevIm = complex[even+1];
                complex[even] = prevRe+re; complex[even+1] = prevIm+im;
                complex[odd] = prevRe-re; complex[odd+1] = prevIm-im;
            }
        }
        for (auto& x : complex) x *= 1.f/64.f;
    }
public:
    std::vector<float> waveform = std::vector<float>(8 * segment);
    explicit ScnetDSP(const std::atomic<bool>* cancellation = nullptr): cancellation(cancellation) {
        for (int i = 0; i < fftSize; ++i) {
            int x = i, r = 0;
            for (int j = 0; j < 12; ++j) { r = (r << 1) | (x & 1); x >>= 1; }
            reversed[i] = r;
        }
        for (int i = 0; i < fftSize/2; ++i) {
            cosine[i] = static_cast<float>(std::cos(2*3.14159265358979323846*i/fftSize));
            sine[i] = static_cast<float>(std::sin(2*3.14159265358979323846*i/fftSize));
        }
        for (int i = 0; i < segment; ++i)
            counts[i] = std::min(frames-1, (i+fftSize/2)/hop) - std::max(0, (i+fftSize/2-fftSize+hop)/hop) + 1;
    }
    Normalization forward(const float* input, float* destination, void (*progress)(void*, double) = nullptr, void* context = nullptr) {
        double sum = 0;
        constexpr int paddedLength = (frames-1)*hop;
        for (int ch = 0; ch < 2; ++ch) for (int frame = 0; frame < frames; ++frame) {
            checkCancellation();
            bool nonzero = false;
            for (int i = 0; i < fftSize; ++i) {
                int position = frame*hop+i-fftSize/2;
                if (position < 0) position = -position;
                if (position >= paddedLength) position = 2*paddedLength-2-position;
                const float x = position < segment ? input[ch*segment+position] : 0;
                complex[2*i] = x; complex[2*i+1] = 0;
                nonzero = nonzero || x != 0;
            }
            if (nonzero) transform(false);
            for (int bin = 0; bin < bins; ++bin) {
                const float re = complex[2*bin], im = complex[2*bin+1];
                spectrum[ch*2*plane+bin*frames+frame] = re;
                spectrum[(ch*2+1)*plane+bin*frames+frame] = im;
                sum += static_cast<double>(re)+im;
            }
            if (progress && (frame % 32 == 31 || frame == frames-1))
                progress(context, double(ch*frames+frame+1)/(2*frames));
        }
        const float mean = static_cast<float>(sum/inputFloats);
        double variance = 0;
        for (float x : spectrum) { double d = static_cast<double>(x)-mean; variance += d*d; }
        const float std = static_cast<float>(std::sqrt(variance/(inputFloats-1)));
        for (int i = 0; i < inputFloats; ++i) destination[i] = (spectrum[i]-mean)/(std+1e-5f);
        return {mean, std};
    }
    const float* inverse(const float* output, Normalization n, void (*progress)(void*, double) = nullptr, void* context = nullptr) {
        std::fill(waveform.begin(), waveform.end(), 0.f);
        if (n.mean == 0 && n.std == 0) return waveform.data();
        for (int stem = 0; stem < 4; ++stem) for (int ch = 0; ch < 2; ++ch) {
            const float* real = output+(stem*4+ch*2)*plane;
            const float* imag = real+plane;
            float* channel = waveform.data()+(stem*2+ch)*segment;
            for (int frame = 0; frame < frames; ++frame) {
                checkCancellation();
                for (int bin = 0; bin < bins; ++bin) {
                    const float re = real[bin*frames+frame]*n.std+n.mean;
                    const float im = (bin == 0 || bin == fftSize/2) ? 0 : imag[bin*frames+frame]*n.std+n.mean;
                    complex[2*bin] = re; complex[2*bin+1] = im;
                    if (bin > 0 && bin < fftSize/2) { complex[2*(fftSize-bin)] = re; complex[2*(fftSize-bin)+1] = -im; }
                }
                transform(true);
                const int start = frame*hop-fftSize/2;
                for (int i = std::max(0, -start); i < std::min(fftSize, segment-start); ++i) channel[start+i] += complex[2*i];
                if (progress && (frame % 32 == 31 || frame == frames-1))
                    progress(context, double((stem*2+ch)*frames+frame+1)/(8*frames));
            }
            for (int i = 0; i < segment; ++i) channel[i] /= counts[i];
        }
        return waveform.data();
    }
};
class StemOverlapAdd {
    std::vector<float> window = std::vector<float>(segment), weights = std::vector<float>(segment);
    std::vector<float> sums = std::vector<float>(8*segment);
public:
    static constexpr int tailFrames = segment-stride, tailFloats = 9*tailFrames;
    void copyTail(float* output) const {
        std::copy_n(weights.data(),tailFrames,output);
        for (int ch=0;ch<8;++ch) std::copy_n(sums.data()+ch*segment,tailFrames,output+(ch+1)*tailFrames);
    }
    bool restoreTail(const float* input) {
        for (int i=0;i<tailFloats;++i) if (!std::isfinite(input[i]) || (i<tailFrames && input[i]<0)) return false;
        std::fill(weights.begin(),weights.end(),0.f); std::fill(sums.begin(),sums.end(),0.f);
        std::copy_n(input,tailFrames,weights.data());
        for (int ch=0;ch<8;++ch) std::copy_n(input+(ch+1)*tailFrames,tailFrames,sums.data()+ch*segment);
        return true;
    }
    StemOverlapAdd() {
        for (int i = 0; i < segment; ++i) window[i] = std::min(1.f, std::min((i+1.f)/(segment-stride), (segment-i)*1.f/(segment-stride)));
    }
    void add(const float* data, int length) {
        for (int i = 0; i < length; ++i) weights[i] += window[i];
        for (int stem = 0; stem < 4; ++stem) for (int ch = 0; ch < 2; ++ch)
            for (int i = 0; i < length; ++i) sums[(stem*2+ch)*segment+i] += data[(modelRows[stem]*2+ch)*segment+i]*window[i];
    }
    void write(int stem, int count, int16_t* pcm) const {
        for (int i = 0; i < count; ++i) for (int ch = 0; ch < 2; ++ch)
            pcm[2*i+ch] = quantize(sums[(stem*2+ch)*segment+i]/weights[i]);
    }
    void advance(int count) {
        for (int ch = 0; ch < 8; ++ch) {
            float* p = sums.data()+ch*segment;
            std::move(p+count, p+segment, p); std::fill(p+segment-count, p+segment, 0.f);
        }
        std::move(weights.begin()+count, weights.end(), weights.begin());
        std::fill(weights.end()-count, weights.end(), 0.f);
    }
};
}
