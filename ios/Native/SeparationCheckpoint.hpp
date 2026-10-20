#pragma once
#include "ScnetDSP.hpp"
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
    static uint64_t overlapHash(const std::vector<float>& tail) {
        uint64_t hash=14695981039346656037ull;
        const auto* bytes=reinterpret_cast<const unsigned char*>(tail.data());
        for (size_t i=0;i<tail.size()*sizeof(float);++i) { hash^=bytes[i]; hash*=1099511628211ull; }
        return hash;
    }
    static void replace(const std::filesystem::path& temporary, const std::filesystem::path& destination) {
#ifdef _WIN32
        if (!MoveFileExW(temporary.c_str(),destination.c_str(),MOVEFILE_REPLACE_EXISTING|MOVEFILE_WRITE_THROUGH))
            throw std::runtime_error("이어하기 진행 상태를 갱신할 수 없습니다.");
#else
        std::filesystem::rename(temporary,destination);
#endif
    }
    void saveOverlap(int64_t offset, const StemOverlapAdd& overlap) const {
        std::vector<float> tail(StemOverlapAdd::tailFloats); overlap.copyTail(tail.data());
        const uint64_t header[]={0x424d4f564c415001ull,static_cast<uint64_t>(total),static_cast<uint64_t>(offset),overlapHash(tail)};
        const auto temporary=root/"overlap.tmp";
        { std::ofstream file(temporary,std::ios::binary|std::ios::trunc);
          file.write(reinterpret_cast<const char*>(header),sizeof(header));
          file.write(reinterpret_cast<const char*>(tail.data()),tail.size()*sizeof(float)); file.flush();
          if (!file.good()) throw std::runtime_error("이어하기 중첩 상태를 저장할 수 없습니다."); }
        replace(temporary,root/"overlap");
    }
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
    bool restoreOverlap(int64_t offset, StemOverlapAdd& overlap) const {
        std::ifstream file(root/"overlap",std::ios::binary); uint64_t header[4]{};
        if (!file.read(reinterpret_cast<char*>(header),sizeof(header)) || header[0]!=0x424d4f564c415001ull ||
            header[1]!=static_cast<uint64_t>(total) || header[2]!=static_cast<uint64_t>(offset)) return false;
        std::vector<float> tail(StemOverlapAdd::tailFloats);
        if (!file.read(reinterpret_cast<char*>(tail.data()),tail.size()*sizeof(float)) || file.peek()!=std::char_traits<char>::eof() ||
            header[3]!=overlapHash(tail)) return false;
        return overlap.restoreTail(tail.data());
    }
    void commit(int64_t offset, const StemOverlapAdd* overlap = nullptr) const {
        // Tail is published first and bound to this offset. A torn pair safely falls back to replay.
        if (overlap && offset<total) saveOverlap(offset,*overlap);
        const auto temporary=root/"progress.tmp", destination=root/"progress";
        { std::ofstream file(temporary,std::ios::trunc); file<<1<<' '<<total<<' '<<offset<<'\n'; file.flush();
          if (!file.good()) throw std::runtime_error("이어하기 진행 상태를 저장할 수 없습니다."); }
        replace(temporary,destination);
    }
};
}
