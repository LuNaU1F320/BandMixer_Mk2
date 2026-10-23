#include "BandMixerAudio.h"
#include "SeparationCheckpoint.hpp"
#include <filesystem>
#include <iostream>
#include <fstream>
#include <array>
#include <vector>
#include <stdexcept>
#include <algorithm>
void require(bool condition,const char* error) { if (!condition) throw std::runtime_error(error); }
int main(int argc,char** argv) {
    try {
        require(argc==4,"usage: engine-tests model source.pcm output-directory");
        const auto root=std::filesystem::path(argv[3]); std::filesystem::create_directories(root);
        const auto checkpoint=root/"resume";
        constexpr uint64_t memory=3ull*1024*1024*1024;
        require(bandmixer::usesMemoryProtection(0) && bandmixer::usesMemoryProtection(4ull*1024*1024*1024)
            && !bandmixer::usesMemoryProtection(6ull*1024*1024*1024),"RAM policy boundary");
        bandmixer::SeparationCheckpoint validation(root/"validation",16);
        for (int i=0;i<4;++i) { std::ofstream f(validation.pcm(i),std::ios::binary); f<<std::string(64,'x'); }
        validation.commit(8); require(validation.restore(8)==8,"valid checkpoint");
        std::filesystem::resize_file(validation.pcm(3),28);
        require(validation.restore(8)==0,"incomplete stem must reject checkpoint");
        validation.commit(7); require(validation.restore(8)==0,"unaligned checkpoint must be rejected");
        { std::ofstream f(root/"validation/progress"); f<<"2 16 8"; }
        require(validation.restore(8)==0,"unknown checkpoint version must be rejected");
        auto token=BandMixerCreateCancellation(); require(token!=nullptr,"cancellation allocation");
        char error[2048]{};
        std::vector<std::string> stages;
        auto progress=[](void* context,double,const char* stage) { static_cast<std::vector<std::string>*>(context)->emplace_back(stage); };
        require(BandMixerSeparatePcm(argv[1],argv[2],root.string().c_str(),checkpoint.string().c_str(),memory,token,progress,&stages,error,sizeof(error)),error);
        for (const auto* name:{"vocals","drums","bass","other"})
            require(!std::filesystem::exists(root/(std::string(name)+".flac")),"PCM-only inference must not export FLAC");
        require(!stages.empty() && stages.front()=="loading","model setup stage must be reported before inference");
        require(std::find(stages.begin(),stages.end(),"inferencing")!=stages.end(),"inference stage must be distinguishable from decoding");
        require(std::find(stages.begin(),stages.end(),"preparing-spectrum")!=stages.end(),"completed STFT work must report progress");
        require(std::find(stages.begin(),stages.end(),"synthesizing")!=stages.end(),"completed inverse work must report progress");
        // The existing export entry point must still resume completed PCM without inference.
        stages.clear();
        require(BandMixerSeparate(argv[1],argv[2],root.string().c_str(),checkpoint.string().c_str(),memory,token,progress,&stages,error,sizeof(error)),error);
        require(std::find(stages.begin(),stages.end(),"inferencing")==stages.end(),"completed PCM must not repeat inference");
        int stem=0;
        for (const auto* name:{"vocals","drums","bass","other"}) {
            auto flac=(root/(std::string(name)+".flac")).string(); auto decoded=(root/(std::string(name)+".decoded.pcm")).string();
            require(BandMixerDecodeFlac(flac.c_str(),decoded.c_str(),token,error,sizeof(error)),error);
            auto source=(checkpoint/(std::to_string(stem++)+".pcm")).string();
            std::ifstream a(source,std::ios::binary), b(decoded,std::ios::binary);
            std::vector<char> aa((std::istreambuf_iterator<char>(a)),{}), bb((std::istreambuf_iterator<char>(b)),{});
            require(aa==bb,"FLAC round trip mismatch");
            require(std::filesystem::file_size(source)==std::filesystem::file_size(argv[2]),"source/output duration mismatch");
        }
        auto raw=(checkpoint/"0.pcm").string(); auto invalid=(root/"missing/out.flac").string();
        require(!BandMixerEncodeFlac(raw.c_str(),invalid.c_str(),token,error,sizeof(error)),"disk failure must surface");
        BandMixerCancel(token);
        require(!BandMixerSeparate(argv[1],argv[2],root.string().c_str(),checkpoint.string().c_str(),memory,token,nullptr,nullptr,error,sizeof(error)),"cancelled job cannot run");
        require(!BandMixerSeparatePcm(argv[1],argv[2],root.string().c_str(),checkpoint.string().c_str(),memory,token,nullptr,nullptr,error,sizeof(error)),"cancelled PCM job cannot run");
        BandMixerDestroyCancellation(token);
        std::cout<<"PASS real SCNet CPU inference, four FLAC PCM round trips, length, cancellation, disk error\n";
        return 0;
    } catch (const std::exception& e) { std::cerr<<e.what()<<"\n"; return 1; }
}
