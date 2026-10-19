#include "ScnetDSP.hpp"
#include "BandMixerAudio.h"
#include <fstream>
#include <iostream>
#include <stdexcept>
#include <string>
#include <filesystem>
#include <array>
#include <limits>

void check(bool condition, const char* message) { if (!condition) throw std::runtime_error(message); }
void ringTests() {
    auto p=BandMixerCreatePlayback(); check(p!=nullptr,"ring allocation");
    std::vector<float> raw(2048*8,0.125f), l(2048),r(2048);
    for (int block=0;block<100;++block) {
        check(BandMixerWritePlayback(p,raw.data(),2048,block*2048),"ring write");
        BandMixerRenderPlayback(p,2048,l.data(),r.data());
        check(l[0]==0.5f && r.back()==0.5f,"ring mix/wrap");
        check(BandMixerPlaybackPosition(p)==(block+1)*2048,"shared sample cursor");
    }
    BandMixerWritePlayback(p,raw.data(),2048,10);
    BandMixerPlaybackGain(p,0,0); BandMixerPlaybackMaster(p,0.5);
    BandMixerRenderPlayback(p,2048,l.data(),r.data());
    check(l[0]==0.1875f,"gain applies to already buffered audio");
    BandMixerRenderPlayback(p,2048,l.data(),r.data()); check(l[0]==0 && r.back()==0,"underrun emits silence");
    BandMixerResetPlayback(p,3); check(BandMixerPlaybackPosition(p)==3 && BandMixerPlaybackBuffered(p)==0,"seek reset");
    BandMixerWritePlayback(p,raw.data(),2048,3); BandMixerWritePlayback(p,raw.data(),2048,1);
    BandMixerRenderPlayback(p,2048,l.data(),r.data()); check(BandMixerPlaybackPosition(p)==2051,"B boundary cursor");
    BandMixerRenderPlayback(p,2048,l.data(),r.data()); check(BandMixerPlaybackPosition(p)==2049,"A loop cursor");
    check(BandMixerPlaybackPresentedPosition(p,2048)==2051,"presentation history preserves pre-wrap position");
    BandMixerResetPlayback(p,100);
    check(BandMixerPlaybackPresentedPosition(p,100)==100,"seek anchor while pipeline fills");
    check(BandMixerWritePlayback(p,raw.data(),4,100),"short tail write");
    check(BandMixerWritePlayback(p,raw.data(),4,0),"prefetched repeat head write");
    BandMixerPlaybackLooping(p,false);
    BandMixerRenderPlayback(p,8,l.data(),r.data());
    check(BandMixerPlaybackPosition(p)==104 && BandMixerPlaybackAtEnd(p),"repeat off stops before buffered wrap");
    check(l[3]!=0 && l[4]==0 && BandMixerPlaybackBuffered(p)==4,"repeat off retains pending head");
    check(BandMixerPlaybackPresentedPosition(p,2)==104,"presentation clock drains latency at EOF");
    BandMixerPlaybackLooping(p,true);
    BandMixerRenderPlayback(p,4,l.data(),r.data());
    check(l[0]!=0 && BandMixerPlaybackPosition(p)==4 && !BandMixerPlaybackAtEnd(p),"repeat on resumes without reset");
    check(BandMixerPlaybackPresentedPosition(p,4)==104,"audible cursor remains at tail during output latency");
    BandMixerDestroyPlayback(p);
}
void overlapTests() {
    using namespace bandmixer;
    StemOverlapAdd overlap; std::vector<float> wave(8*segment); std::vector<int16_t> pcm(stride*2);
    for (int stem=0;stem<4;++stem) for (int ch=0;ch<2;++ch)
        std::fill_n(wave.data()+(stem*2+ch)*segment,segment,(stem+1)*0.1f);
    overlap.add(wave.data(),segment);
    for (int stem=0;stem<4;++stem) {
        overlap.write(stem,stride,pcm.data());
        const auto expected=quantize((modelRows[stem]+1)*0.1f);
        for (auto x:pcm) check(std::abs(static_cast<int>(x)-expected)<=1,"overlap preserves endpoints and model row mapping");
    }
    overlap.advance(stride); overlap.add(wave.data(),1000); overlap.write(0,1000,pcm.data());
    for (int i=0;i<2000;++i) check(std::abs(static_cast<int>(pcm[i])-quantize(0.4f))<=1,"overlap tail");
    check(quantize(std::numeric_limits<float>::quiet_NaN())==0 && quantize(9)==32767 && quantize(-9)==-32768,"PCM clipping");
}
int main(int argc,char** argv) {
    try {
        check(argc==3,"usage: native-tests input.pcm output-directory");
        ringTests(); overlapTests();
        using namespace bandmixer;
        const auto root=std::filesystem::path(argv[2]); std::filesystem::create_directories(root);
        std::ifstream file(argv[1],std::ios::binary|std::ios::ate); check(file.good(),"fixture missing");
        const auto bytes=static_cast<size_t>(file.tellg()); check(bytes<=segment*4 && bytes%4==0,"fixture length");
        file.seekg(0); std::vector<int16_t> pcm(bytes/2); file.read(reinterpret_cast<char*>(pcm.data()),bytes);
        std::vector<float> wave(2*segment),spec(inputFloats),output(outputFloats);
        for (size_t i=0;i<bytes/4;++i) { wave[i]=pcm[2*i]/32768.f; wave[segment+i]=pcm[2*i+1]/32768.f; }
        std::atomic<bool> cancelled{false}; ScnetDSP dsp(&cancelled); auto norm=dsp.forward(wave.data(),spec.data());
        std::ofstream(root/"forward.f32",std::ios::binary).write(reinterpret_cast<const char*>(spec.data()),spec.size()*4);
        std::ofstream meta(root/"normalization.txt"); meta.precision(12); meta<<norm.mean<<" "<<norm.std; meta.close();
        for (int stem=0;stem<4;++stem) std::copy(spec.begin(),spec.end(),output.begin()+stem*inputFloats);
        const float* restored=dsp.inverse(output.data(),norm);
        std::ofstream(root/"roundtrip.f32",std::ios::binary).write(reinterpret_cast<const char*>(restored),8*segment*4);
        std::fill(wave.begin(),wave.end(),0.f); norm=dsp.forward(wave.data(),spec.data());
        output[0]=std::numeric_limits<float>::quiet_NaN(); restored=dsp.inverse(output.data(),norm);
        check(norm.mean==0 && norm.std==0,"silence normalization");
        for (int i=0;i<8*segment;++i) check(restored[i]==0,"silence cannot reuse previous inference");
        cancelled = true; bool stopped = false;
        try { dsp.forward(wave.data(),spec.data()); } catch (const std::runtime_error&) { stopped = true; }
        check(stopped,"FFT processing must observe cancellation");
        std::cout<<"PASS ring, gains, cursor, overlap, silence; DSP fixtures written\n";
        return 0;
    } catch (const std::exception& e) { std::cerr<<e.what()<<"\n"; return 1; }
}
