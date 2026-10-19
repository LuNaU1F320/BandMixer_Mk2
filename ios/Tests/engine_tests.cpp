#include "BandMixerAudio.h"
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
        auto token=BandMixerCreateCancellation(); require(token!=nullptr,"cancellation allocation");
        char error[2048]{};
        std::vector<std::string> stages;
        auto progress=[](void* context,double,const char* stage) { static_cast<std::vector<std::string>*>(context)->emplace_back(stage); };
        require(BandMixerSeparate(argv[1],argv[2],root.string().c_str(),token,progress,&stages,error,sizeof(error)),error);
        require(!stages.empty() && stages.front()=="loading","model setup stage must be reported before inference");
        require(std::find(stages.begin(),stages.end(),"inferencing")!=stages.end(),"inference stage must be distinguishable from decoding");
        for (const auto* name:{"vocals","drums","bass","other"}) {
            auto flac=(root/(std::string(name)+".flac")).string(); auto decoded=(root/(std::string(name)+".decoded.pcm")).string();
            require(BandMixerDecodeFlac(flac.c_str(),decoded.c_str(),token,error,sizeof(error)),error);
            auto source=(root/(std::string(name)+".pcm")).string();
            std::ifstream a(source,std::ios::binary), b(decoded,std::ios::binary);
            std::vector<char> aa((std::istreambuf_iterator<char>(a)),{}), bb((std::istreambuf_iterator<char>(b)),{});
            require(aa==bb,"FLAC round trip mismatch");
            require(std::filesystem::file_size(source)==std::filesystem::file_size(argv[2]),"source/output duration mismatch");
        }
        auto raw=(root/"vocals.pcm").string(); auto invalid=(root/"missing/out.flac").string();
        require(!BandMixerEncodeFlac(raw.c_str(),invalid.c_str(),token,error,sizeof(error)),"disk failure must surface");
        BandMixerCancel(token);
        require(!BandMixerSeparate(argv[1],argv[2],root.string().c_str(),token,nullptr,nullptr,error,sizeof(error)),"cancelled job cannot run");
        BandMixerDestroyCancellation(token);
        std::cout<<"PASS real SCNet CPU inference, four FLAC PCM round trips, length, cancellation, disk error\n";
        return 0;
    } catch (const std::exception& e) { std::cerr<<e.what()<<"\n"; return 1; }
}
