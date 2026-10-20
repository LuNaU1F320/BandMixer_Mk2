#include "BandMixerAudio.h"
#include "SeparationCheckpoint.hpp"
#include <cstdlib>
#include <iostream>
#include <cstring>
#include <stdexcept>

int main(int argc,char** argv) {
    try {
        if (argc!=7) throw std::runtime_error("usage: checkpoint-tests model input output cache mode RAM-GiB");
        std::filesystem::create_directories(argv[3]);
        auto token=BandMixerCreateCancellation();
        if (!token) throw std::runtime_error("token allocation");
        struct State { bool crash; int inferences=0; double lastFraction=0; } state{std::strcmp(argv[5],"crash")==0};
        auto progress=[](void* context,double fraction,const char* stage) {
            auto& state=*static_cast<State*>(context);
            if (fraction<state.lastFraction || fraction<0 || fraction>1) throw std::runtime_error("Progress must be bounded and monotonic");
            state.lastFraction=fraction;
            if (std::strcmp(stage,"inferencing")==0) ++state.inferences;
            // A real process exit bypasses destructors, as in an unexpected app exit.
            if (state.crash && std::strcmp(stage,"separating")==0 && fraction>0.5) std::_Exit(33);
        };
        char error[2048]{};
        const uint64_t ram=std::stoull(argv[6])*1024*1024*1024;
        if (!BandMixerSeparate(argv[1],argv[2],argv[3],argv[4],ram,token,progress,&state,error,sizeof(error)))
            throw std::runtime_error(error);
        BandMixerDestroyCancellation(token);
        if (std::strcmp(argv[5],"encode-only")==0 && state.inferences!=0)
            throw std::runtime_error("Completed checkpoint must skip inference");
        if (std::strcmp(argv[5],"resume-two")==0 && state.inferences!=2)
            throw std::runtime_error("Saved overlap must resume with only the two remaining chunks");
        if (std::strcmp(argv[5],"replay-three")==0 && state.inferences!=3)
            throw std::runtime_error("Missing/corrupt/stale overlap must safely replay one completed chunk");
        std::cout<<"PASS "<<argv[5]<<" inferences="<<state.inferences<<"\n";
        return 0;
    } catch (const std::exception& e) { std::cerr<<e.what()<<"\n"; return 1; }
}
