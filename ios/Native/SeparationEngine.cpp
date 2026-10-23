#include "BandMixerAudio.h"
#include "ScnetDSP.hpp"
#include "SeparationCheckpoint.hpp"
#include <onnxruntime_cxx_api.h>
#include <FLAC/stream_encoder.h>
#include <FLAC/stream_decoder.h>
#include <atomic>
#include <array>
#include <cstdio>
#include <cstring>
#include <fstream>
#include <filesystem>
#include <chrono>
#include <stdexcept>
#ifdef __APPLE__
#include <mach/mach.h>
#endif

namespace {
struct Cancellation { std::atomic<bool> cancelled{false}; Ort::RunOptions run; };
Cancellation& cancellation(BandMixerCancellation p) { return *static_cast<Cancellation*>(p); }
void check(BandMixerCancellation p) { if (cancellation(p).cancelled.load()) throw std::runtime_error("작업이 중단되었습니다. 다시 시도해 주세요."); }
void require(bool condition, const char* message) { if (!condition) throw std::runtime_error(message); }
void copyError(char* buffer, int capacity, const char* message) {
    if (capacity > 0) std::snprintf(buffer, static_cast<size_t>(capacity), "%s", message);
}
struct SeparationProgressState {
    BandMixerProgress callback; void* context; double completed=0;
    static void report(void* context, double fraction, const char* stage) {
        auto& self=*static_cast<SeparationProgressState*>(context);
        self.completed=std::max(self.completed,std::min(1.,std::max(0.,fraction)));
        self.callback(self.context,self.completed,stage);
    }
};
// Publish only completed work, at most twice a second within a DSP/encoding phase.
struct SeparationProgressSlice {
    BandMixerProgress progress; void* context; double start, width, floor; const char* stage;
    std::chrono::steady_clock::time_point last{};
    static void update(void* context, double fraction) {
        auto& self=*static_cast<SeparationProgressSlice*>(context);
        if (!self.progress) return;
        const auto now=std::chrono::steady_clock::now();
        if (fraction<1 && now-self.last<std::chrono::milliseconds(500)) return;
        self.last=now;
        self.progress(self.context,std::max(self.floor,self.start+self.width*fraction),self.stage);
    }
};
struct EncoderDeleter { void operator()(FLAC__StreamEncoder* p) const { FLAC__stream_encoder_delete(p); } };
struct DecoderDeleter { void operator()(FLAC__StreamDecoder* p) const { FLAC__stream_decoder_delete(p); } };
void encode(const char* pcm, const char* target, BandMixerCancellation token, SeparationProgressSlice* progress = nullptr) {
    const auto bytes = std::filesystem::file_size(pcm);
    require(bytes > 0 && bytes%4 == 0, "PCM 길이가 올바르지 않습니다.");
    std::unique_ptr<FLAC__StreamEncoder, EncoderDeleter> e(FLAC__stream_encoder_new());
    require(e != nullptr, "FLAC 인코더를 만들 수 없습니다.");
    require(FLAC__stream_encoder_set_channels(e.get(),2) && FLAC__stream_encoder_set_bits_per_sample(e.get(),16)
        && FLAC__stream_encoder_set_sample_rate(e.get(),44100) && FLAC__stream_encoder_set_compression_level(e.get(),0)
        && FLAC__stream_encoder_set_total_samples_estimate(e.get(),bytes/4), "FLAC 형식을 설정할 수 없습니다.");
    require(FLAC__stream_encoder_init_file(e.get(),target,nullptr,nullptr)==FLAC__STREAM_ENCODER_INIT_STATUS_OK, "FLAC 파일을 열 수 없습니다.");
    std::ifstream input(pcm,std::ios::binary);
    std::array<int16_t,8192> raw{}; std::array<FLAC__int32,8192> samples{};
    uint64_t written = 0;
    while (written < bytes/4) {
        check(token); const auto count = std::min<uint64_t>(4096,bytes/4-written);
        input.read(reinterpret_cast<char*>(raw.data()),count*4);
        require(static_cast<uint64_t>(input.gcount())==count*4,"PCM 읽기에 실패했습니다.");
        std::copy_n(raw.begin(),count*2,samples.begin());
        require(FLAC__stream_encoder_process_interleaved(e.get(),samples.data(),static_cast<unsigned>(count)),"FLAC 저장에 실패했습니다.");
        written += count;
        if (progress) SeparationProgressSlice::update(progress,double(written)/(bytes/4));
    }
    require(FLAC__stream_encoder_finish(e.get()),"FLAC 마지막 블록 저장에 실패했습니다.");
}
struct DecodeState {
    std::ofstream out;
    BandMixerCancellation token;
    bool failed = false;
    uint64_t frames = 0, expected = 0;
};
FLAC__StreamDecoderWriteStatus decodeBlock(const FLAC__StreamDecoder*, const FLAC__Frame* frame,
                                          const FLAC__int32* const samples[], void* context) {
    auto& s = *static_cast<DecodeState*>(context);
    if (BandMixerIsCancelled(s.token) || frame->header.channels!=2 || frame->header.sample_rate!=44100 || frame->header.bits_per_sample!=16) {
        s.failed=true; return FLAC__STREAM_DECODER_WRITE_STATUS_ABORT;
    }
    std::array<int16_t,8192> pcm{};
    unsigned offset=0;
    while (offset<frame->header.blocksize) {
        const unsigned count=std::min(4096u,frame->header.blocksize-offset);
        for (unsigned i=0;i<count;++i) { pcm[2*i]=static_cast<int16_t>(samples[0][offset+i]); pcm[2*i+1]=static_cast<int16_t>(samples[1][offset+i]); }
        s.out.write(reinterpret_cast<char*>(pcm.data()),count*4); offset+=count;
    }
    s.frames+=frame->header.blocksize;
    if (!s.out.good()) { s.failed=true; return FLAC__STREAM_DECODER_WRITE_STATUS_ABORT; }
    return FLAC__STREAM_DECODER_WRITE_STATUS_CONTINUE;
}
void decodeMetadata(const FLAC__StreamDecoder*, const FLAC__StreamMetadata* metadata, void* context) {
    if (metadata->type==FLAC__METADATA_TYPE_STREAMINFO) static_cast<DecodeState*>(context)->expected=metadata->data.stream_info.total_samples;
}
void decodeError(const FLAC__StreamDecoder*, FLAC__StreamDecoderErrorStatus, void* context) { static_cast<DecodeState*>(context)->failed=true; }
}
BandMixerCancellation BandMixerCreateCancellation() { try { return new Cancellation(); } catch (...) { return nullptr; } }
void BandMixerCancel(BandMixerCancellation p) {
    if (p) { cancellation(p).cancelled=true; try { cancellation(p).run.SetTerminate(); } catch (...) {} }
}
bool BandMixerIsCancelled(BandMixerCancellation p) { return !p || cancellation(p).cancelled.load(); }
bool BandMixerUsesMemoryProtection(uint64_t bytes) { return bandmixer::usesMemoryProtection(bytes); }
uint64_t BandMixerMemoryFootprint() {
#ifdef __APPLE__
    task_vm_info_data_t info{};
    mach_msg_type_number_t count = TASK_VM_INFO_COUNT;
    if (task_info(mach_task_self(), TASK_VM_INFO, reinterpret_cast<task_info_t>(&info), &count) == KERN_SUCCESS)
        return info.phys_footprint;
#endif
    return 0;
}
void BandMixerDestroyCancellation(BandMixerCancellation p) { delete static_cast<Cancellation*>(p); }
bool BandMixerEncodeFlac(const char* pcm,const char* target,BandMixerCancellation token,char* error,int capacity) {
    try { check(token); encode(pcm,target,token); return true; }
    catch (const std::exception& e) { copyError(error,capacity,e.what()); return false; }
}
bool BandMixerDecodeFlac(const char* source,const char* pcm,BandMixerCancellation token,char* error,int capacity) {
    try {
        check(token);
        DecodeState state{std::ofstream(pcm,std::ios::binary),token};
        require(state.out.good(),"PCM 파일을 열 수 없습니다.");
        std::unique_ptr<FLAC__StreamDecoder,DecoderDeleter> decoder(FLAC__stream_decoder_new());
        require(decoder!=nullptr,"FLAC 디코더를 만들 수 없습니다.");
        FLAC__stream_decoder_set_md5_checking(decoder.get(),true);
        require(FLAC__stream_decoder_init_file(decoder.get(),source,decodeBlock,decodeMetadata,decodeError,&state)==FLAC__STREAM_DECODER_INIT_STATUS_OK,"FLAC 파일을 열 수 없습니다.");
        const bool decoded=FLAC__stream_decoder_process_until_end_of_stream(decoder.get());
        const bool finished=FLAC__stream_decoder_finish(decoder.get());
        state.out.flush(); check(token);
        require(decoded && finished && !state.failed && state.out.good() && state.frames>0
            && (!state.expected || state.expected==state.frames),"FLAC 파일이 손상되었거나 지원하지 않는 형식입니다.");
        return true;
    } catch (const std::exception& e) { copyError(error,capacity,e.what()); return false; }
}
static bool separate(const char* model,const char* pcm,const char* directory,const char* checkpointDirectory,
                       uint64_t physicalMemoryBytes,BandMixerCancellation token,
                       BandMixerProgress progress,void* context,char* error,int capacity,bool exportFlac) {
    using namespace bandmixer;
    using Clock=std::chrono::steady_clock;
    auto ms=[](Clock::duration d) { return std::chrono::duration<double,std::milli>(d).count(); };
    SeparationProgressState progressState{progress,context};
    if (progress) { progress=SeparationProgressState::report; context=&progressState; }
    try {
        check(token); const auto started=Clock::now();
        const auto bytes=std::filesystem::file_size(pcm);
        require(bytes>0 && bytes%4==0,"분리할 음원이 비어 있습니다.");
        const int64_t total=static_cast<int64_t>(bytes/4);
        if (progress) progress(context,0.1,"loading");
        double sessionMs=0,preparationMs=0,inferenceMs=0,synthesisMs=0;
        const auto root=std::filesystem::path(directory);
        const char* names[]={"vocals","drums","bass","other"};
        SeparationCheckpoint checkpoint(checkpointDirectory,total);
        const int64_t restored=checkpoint.restore(stride);
        if (restored>0) for (int i=0;i<4;++i) std::filesystem::resize_file(checkpoint.pcm(i),restored*4);
        if (progress && restored>0) progress(context,0.1+0.7*restored/total,"resuming");
        // Once inference finished, a restart only needs to encode the committed PCM.
        if (restored<total) { // Release model, allocator and DSP buffers before FLAC encoding.
        Ort::Env env(ORT_LOGGING_LEVEL_WARNING,"BandMixer");
        Ort::SessionOptions options;
        const bool protect=usesMemoryProtection(physicalMemoryBytes);
        options.SetIntraOpNumThreads(protect ? 2 : 4); options.SetInterOpNumThreads(1);
        if (protect) {
            options.DisableCpuMemArena(); options.DisableMemPattern();
            options.AddConfigEntry("session.intra_op.allow_spinning", "0");
            options.AddConfigEntry("session.inter_op.allow_spinning", "0");
        }
        options.SetGraphOptimizationLevel(GraphOptimizationLevel::ORT_ENABLE_ALL);
        Ort::Session session(env,std::filesystem::path(model).c_str(),options);
        require(session.GetInputCount()==1 && session.GetOutputCount()==1,"모델 입출력 수가 다릅니다.");
        require(session.GetInputTypeInfo(0).GetTensorTypeAndShapeInfo().GetShape()==std::vector<int64_t>({1,4,bins,frames})
            && session.GetOutputTypeInfo(0).GetTensorTypeAndShapeInfo().GetShape()==std::vector<int64_t>({1,4,4,bins,frames}),"모델 입출력 규격이 다릅니다.");
        sessionMs=ms(Clock::now()-started);
        std::vector<float> input(2*segment), spec(inputFloats), output(outputFloats);
        std::vector<int16_t> raw(segment*2), writeBuffer(stride*2);
        ScnetDSP dsp(&cancellation(token).cancelled); StemOverlapAdd synthesis;
        auto memory=Ort::MemoryInfo::CreateCpu(OrtArenaAllocator,OrtMemTypeDefault);
        const int64_t inputShape[]={1,4,bins,frames}, outputShape[]={1,4,4,bins,frames};
        auto inputTensor=Ort::Value::CreateTensor<float>(memory,spec.data(),spec.size(),inputShape,4);
        auto outputTensor=Ort::Value::CreateTensor<float>(memory,output.data(),output.size(),outputShape,5);
        const char* inputs[]={"mix_spec"}; const char* outputs[]={"stems_spec"};
        std::array<std::ofstream,4> files;
        for (int i=0;i<4;++i) {
            files[i].open(checkpoint.pcm(i),std::ios::binary|(restored>0 ? std::ios::app : std::ios::trunc));
            require(files[i].good(),"파트 파일을 열 수 없습니다.");
        }
        std::ifstream reader(pcm,std::ios::binary);
        // Old/missing/corrupt tail caches retain the v1 replay path.
        const bool restoredOverlap=restored>0 && checkpoint.restoreOverlap(restored,synthesis);
        for (int64_t offset=restored>0 && !restoredOverlap ? restored-stride : restored;offset<total;) {
            check(token); const auto prep=Clock::now();
            const int length=static_cast<int>(std::min<int64_t>(segment,total-offset));
            reader.clear(); reader.seekg(offset*4);
            reader.read(reinterpret_cast<char*>(raw.data()),length*4);
            require(reader.gcount()==length*4,"원곡 PCM 읽기에 실패했습니다.");
            std::fill(input.begin(),input.end(),0);
            for (int i=0;i<length;++i) { input[i]=raw[2*i]/32768.f; input[segment+i]=raw[2*i+1]/32768.f; }
            const int count=std::min(stride,length);
            const double base=0.1+0.7*offset/total, width=0.7*count/total, floor=0.1+0.7*restored/total;
            SeparationProgressSlice preparation{progress,context,base,0.1*width,floor,"preparing-spectrum"};
            auto normalization=dsp.forward(input.data(),spec.data(),SeparationProgressSlice::update,&preparation);
            preparationMs+=ms(Clock::now()-prep);
            check(token); const auto infer=Clock::now();
            if (progress) progress(context,std::max(floor,base+0.1*width),"inferencing");
            if (normalization.mean!=0 || normalization.std!=0)
                session.Run(cancellation(token).run,inputs,&inputTensor,1,outputs,&outputTensor,1);
            inferenceMs+=ms(Clock::now()-infer); check(token);
            const auto synth=Clock::now();
            if (progress) progress(context,std::max(floor,base+0.85*width),"synthesizing");
            SeparationProgressSlice inverse{progress,context,base+0.85*width,0.14*width,floor,"synthesizing"};
            synthesis.add(dsp.inverse(output.data(),normalization,SeparationProgressSlice::update,&inverse),length);
            if (offset>=restored) {
                for (int i=0;i<4;++i) {
                    synthesis.write(i,count,writeBuffer.data()); files[i].write(reinterpret_cast<char*>(writeBuffer.data()),count*4);
                    files[i].flush(); require(files[i].good(),"PCM 저장에 실패했습니다.");
                }
            }
            synthesis.advance(count); synthesisMs+=ms(Clock::now()-synth); offset+=count;
            if (offset>restored) checkpoint.commit(offset,&synthesis);
            if (progress) progress(context,0.1+0.7*offset/total,"separating");
        }
        for (auto& f:files) { f.flush(); require(f.good(),"PCM 저장에 실패했습니다."); f.close(); }
        }
        const auto flacStarted=Clock::now();
        for (int i=0;exportFlac && i<4;++i) {
            check(token); if (progress) progress(context,0.8+i*0.05,"writing");
            const auto source=checkpoint.pcm(i).string();
            const auto target=(root/(std::string(names[i])+".flac")).string();
            SeparationProgressSlice encoding{progress,context,0.8+i*0.05,0.05,0.8+i*0.05,"writing"};
            encode(source.c_str(),target.c_str(),token,&encoding);
        }
        std::ofstream timings(root/"performance.json");
        timings << "{\"model\":\"scnet\",\"sessionMs\":"<<sessionMs<<",\"inputPreparationMs\":"<<preparationMs
            <<",\"inferenceMs\":"<<inferenceMs<<",\"synthesisMs\":"<<synthesisMs<<",\"flacMs\":"<<ms(Clock::now()-flacStarted)
            <<",\"separationTotalMs\":"<<ms(Clock::now()-started)<<"}";
        require(timings.good(),"처리 시간 기록에 실패했습니다."); return true;
    } catch (const std::exception& e) { copyError(error,capacity,e.what()); return false; }
}

bool BandMixerSeparate(const char* model,const char* pcm,const char* directory,const char* checkpointDirectory,
                       uint64_t physicalMemoryBytes,BandMixerCancellation token,
                       BandMixerProgress progress,void* context,char* error,int capacity) {
    return separate(model,pcm,directory,checkpointDirectory,physicalMemoryBytes,token,progress,context,error,capacity,true);
}
bool BandMixerSeparatePcm(const char* model,const char* pcm,const char* directory,const char* checkpointDirectory,
                          uint64_t physicalMemoryBytes,BandMixerCancellation token,
                          BandMixerProgress progress,void* context,char* error,int capacity) {
    return separate(model,pcm,directory,checkpointDirectory,physicalMemoryBytes,token,progress,context,error,capacity,false);
}
