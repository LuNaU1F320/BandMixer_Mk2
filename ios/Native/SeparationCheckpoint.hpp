#pragma once
#include <filesystem>
#include <fstream>
#include <string>
#include <cstdint>
#include <stdexcept>
#ifdef _WIN32
#ifndef NOMINMAX
#define NOMINMAX
#endif
#include <windows.h>
#endif

namespace bandmixer {
inline bool usesMemoryProtection(uint64_t bytes) { return bytes <= 4ull * 1024 * 1024 * 1024; }

// Input/model identity is the parent directory's SHA-256, supplied by Swift.
// Publish the offset only after all four PCM streams have been flushed.
class SeparationCheckpoint {
    std::filesystem::path root;
    int64_t total;
public:
    SeparationCheckpoint(std::filesystem::path directory, int64_t frames): root(std::move(directory)), total(frames) {
        std::filesystem::create_directories(root);
    }
    std::filesystem::path pcm(int stem) const { return root / (std::to_string(stem) + ".pcm"); }
    int64_t restore(int stride) const {
        std::ifstream file(root / "progress");
        int version=0; int64_t savedTotal=0, offset=0;
        if (!(file >> version >> savedTotal >> offset) || version!=1 || savedTotal!=total || offset<=0 ||
            offset>total || (offset!=total && offset%stride!=0)) return 0;
        for (int i=0;i<4;++i) {
            std::error_code error;
            const auto size=std::filesystem::file_size(pcm(i),error);
            if (error || size<static_cast<uint64_t>(offset)*4) return 0;
        }
        return offset;
    }
    void commit(int64_t offset) const {
        const auto temporary=root/"progress.tmp", destination=root/"progress";
        { std::ofstream file(temporary,std::ios::trunc); file<<1<<' '<<total<<' '<<offset<<'\n'; file.flush();
          if (!file.good()) throw std::runtime_error("이어하기 진행 상태를 저장할 수 없습니다."); }
#ifdef _WIN32
        if (!MoveFileExW(temporary.c_str(),destination.c_str(),MOVEFILE_REPLACE_EXISTING|MOVEFILE_WRITE_THROUGH))
            throw std::runtime_error("이어하기 진행 상태를 갱신할 수 없습니다.");
#else
        std::filesystem::rename(temporary,destination);
#endif
    }
};
}
