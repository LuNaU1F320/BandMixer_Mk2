#pragma once
#include <cmath>
#include <vector>
#include <complex>
#include <cstdint>
#include <algorithm>

namespace bandmixer {

class DemucsFFT4096 {
public:
    static constexpr size_t kN = 4096;
    static constexpr size_t kM = kN / 2; // 2048
    static constexpr size_t kBins = kM + 1; // 2049

    DemucsFFT4096() {
        init_tables();
    }

    // Real FFT of 4096 samples.
    // in: array of 4096 float samples.
    // out_real, out_imag: arrays of 2049 float values (frequency bins 0..2048).
    // Scaling matches PyTorch normalized=True: divided by sqrt(4096) = 64.0f.
    // By definition of Real FFT, DC (bin 0) and Nyquist (bin 2048) imaginary components are strictly 0.
    void rfft(const float* in, float* out_real, float* out_imag) const {
        // Pack 4096 real values into 2048 complex values: z[n] = in[2n] + i*in[2n+1]
        std::vector<double> z_re(kM);
        std::vector<double> z_im(kM);
        for (size_t n = 0; n < kM; ++n) {
            z_re[n] = static_cast<double>(in[2 * n]);
            z_im[n] = static_cast<double>(in[2 * n + 1]);
        }

        // 2048-point complex FFT
        fft2048(z_re.data(), z_im.data());

        // Unpack into 2049 real-FFT bins:
        // F[k] = 0.5 * (Z[k] + Z*[M-k]) - 0.5i * W[k] * (Z[k] - Z*[M-k])
        constexpr double norm_scale = 1.0 / 64.0; // 1.0 / sqrt(4096)
        for (size_t k = 0; k <= kM; ++k) {
            size_t sym_k = (k == 0) ? 0 : (kM - k);
            double zk_re = (k == kM) ? z_re[0] : z_re[k];
            double zk_im = (k == kM) ? z_im[0] : z_im[k];
            double zsym_re = z_re[sym_k];
            double zsym_im = -z_im[sym_k]; // conjugate

            double sum_re = zk_re + zsym_re;
            double sum_im = zk_im + zsym_im;
            double diff_re = zk_re - zsym_re;
            double diff_im = zk_im - zsym_im;

            // W[k] = exp(-2pi*i*k / 4096)
            double wk_re = twiddle_4096_cos_[k];
            double wk_im = twiddle_4096_sin_[k];

            // -0.5i * W[k] * diff:
            // W[k] * diff = (wk_re*diff_re - wk_im*diff_im) + i*(wk_re*diff_im + wk_im*diff_re)
            // -i * (A + iB) = B - iA
            double prod_re = wk_re * diff_im + wk_im * diff_re;
            double prod_im = -(wk_re * diff_re - wk_im * diff_im);

            out_real[k] = static_cast<float>(0.5 * (sum_re + prod_re) * norm_scale);
            if (k == 0 || k == kM) {
                out_imag[k] = 0.0f; // DC and Nyquist are strictly real
            } else {
                out_imag[k] = static_cast<float>(0.5 * (sum_im + prod_im) * norm_scale);
            }
        }
    }

    // Inverse Real FFT of 2049 frequency bins into 4096 real samples.
    // in_real, in_imag: arrays of 2049 float values.
    // out: array of 4096 float samples.
    // Scaling matches PyTorch normalized=True: irfft(F) * sqrt(4096) = 64.0f.
    // Conforming to real-FFT semantics (and PyTorch irfft): imaginary components at DC (bin 0)
    // and Nyquist (bin 2048) are ignored/treated as 0.0.
    void irfft(const float* in_real, const float* in_imag, float* out) const {
        // Reverse unpacking:
        // Z[k] = 0.5 * ( (F[k] + F*[M-k]) + i * W*[k] * (F[k] - F*[M-k]) )
        // And multiply by sqrt(4096) = 64.0
        constexpr double norm_scale = 64.0;
        std::vector<double> z_re(kM);
        std::vector<double> z_im(kM);

        for (size_t k = 0; k < kM; ++k) {
            size_t sym_k = (k == 0) ? kM : (kM - k);
            double fk_re = static_cast<double>(in_real[k]) * norm_scale;
            double fk_im = (k == 0) ? 0.0 : static_cast<double>(in_imag[k]) * norm_scale;
            double fsym_re = static_cast<double>(in_real[sym_k]) * norm_scale;
            double fsym_im = (sym_k == kM) ? 0.0 : -static_cast<double>(in_imag[sym_k]) * norm_scale; // conjugate

            double sum_re = fk_re + fsym_re;
            double sum_im = fk_im + fsym_im;
            double diff_re = fk_re - fsym_re;
            double diff_im = fk_im - fsym_im;

            // W*[k] = exp(+2pi*i*k / 4096)
            double wconj_re = twiddle_4096_cos_[k];
            double wconj_im = -twiddle_4096_sin_[k];

            // i * W*[k] * diff:
            // W*[k] * diff = (wconj_re*diff_re - wconj_im*diff_im) + i*(wconj_re*diff_im + wconj_im*diff_re)
            // i * (A + iB) = -B + iA
            double prod_re = -(wconj_re * diff_im + wconj_im * diff_re);
            double prod_im = (wconj_re * diff_re - wconj_im * diff_im);

            z_re[k] = 0.5 * (sum_re + prod_re);
            z_im[k] = 0.5 * (sum_im + prod_im);
        }

        // 2048-point inverse complex FFT: conj -> fft -> conj / 2048
        for (size_t n = 0; n < kM; ++n) {
            z_im[n] = -z_im[n];
        }
        fft2048(z_re.data(), z_im.data());
        constexpr double inv_m = 1.0 / static_cast<double>(kM);
        for (size_t n = 0; n < kM; ++n) {
            out[2 * n] = static_cast<float>(z_re[n] * inv_m);
            out[2 * n + 1] = static_cast<float>(-z_im[n] * inv_m);
        }
    }

private:
    std::vector<double> twiddle_4096_cos_;
    std::vector<double> twiddle_4096_sin_;
    std::vector<size_t> bit_rev_2048_;
    std::vector<double> twiddle_2048_cos_;
    std::vector<double> twiddle_2048_sin_;

    void init_tables() {
        constexpr double pi = 3.141592653589793238462643383279502884;
        twiddle_4096_cos_.resize(kBins);
        twiddle_4096_sin_.resize(kBins);
        for (size_t k = 0; k <= kM; ++k) {
            double angle = -2.0 * pi * static_cast<double>(k) / static_cast<double>(kN);
            twiddle_4096_cos_[k] = std::cos(angle);
            twiddle_4096_sin_[k] = std::sin(angle);
        }

        // Bit reversal table for size 2048 (11 bits)
        bit_rev_2048_.resize(kM);
        for (size_t i = 0; i < kM; ++i) {
            size_t rev = 0;
            size_t temp = i;
            for (size_t b = 0; b < 11; ++b) {
                rev = (rev << 1) | (temp & 1);
                temp >>= 1;
            }
            bit_rev_2048_[i] = rev;
        }

        // Precompute twiddle factors for stages of 2048-point FFT
        twiddle_2048_cos_.resize(kM);
        twiddle_2048_sin_.resize(kM);
        for (size_t i = 0; i < kM; ++i) {
            double angle = -2.0 * pi * static_cast<double>(i) / static_cast<double>(kM);
            twiddle_2048_cos_[i] = std::cos(angle);
            twiddle_2048_sin_[i] = std::sin(angle);
        }
    }

    // In-place Radix-2 Cooley-Tukey FFT of size 2048
    void fft2048(double* re, double* im) const {
        // Bit reversal permutation
        for (size_t i = 0; i < kM; ++i) {
            size_t j = bit_rev_2048_[i];
            if (i < j) {
                std::swap(re[i], re[j]);
                std::swap(im[i], im[j]);
            }
        }

        // Butterfly stages
        for (size_t len = 2; len <= kM; len <<= 1) {
            size_t half = len >> 1;
            size_t step = kM / len;
            for (size_t i = 0; i < kM; i += len) {
                for (size_t j = 0; j < half; ++j) {
                    size_t twiddle_idx = j * step;
                    double u_re = re[i + j];
                    double u_im = im[i + j];
                    double v_re = re[i + j + half];
                    double v_im = im[i + j + half];

                    double w_re = twiddle_2048_cos_[twiddle_idx];
                    double w_im = twiddle_2048_sin_[twiddle_idx];

                    // v * w
                    double t_re = v_re * w_re - v_im * w_im;
                    double t_im = v_re * w_im + v_im * w_re;

                    re[i + j] = u_re + t_re;
                    im[i + j] = u_im + t_im;
                    re[i + j + half] = u_re - t_re;
                    im[i + j + half] = u_im - t_im;
                }
            }
        }
    }
};

} // namespace bandmixer
