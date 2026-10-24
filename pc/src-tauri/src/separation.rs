//! Isolated native audio worker. The parent owns its entire Windows process tree.
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::{ffi::{c_char, c_void, CStr}, fs, io::{BufRead, Read, Write}, os::windows::ffi::OsStrExt,
    path::{Path, PathBuf}, process::{Command, Stdio}};

const STEMS: [&str; 6] = crate::library::STEMS;
const MODEL_HASH: &str = "25f3bdcb79ed9abc22b347dc65b9662ce6f8f7e266397862cfeed1716f63763d";

#[repr(C)]
struct DemucsSeparationOptions { shifts: i32, overlap: f32, fixed_shift_offset: i32, num_threads: i32 }
type Progress = Option<unsafe extern "C" fn(f32, *const c_char, *mut c_void)>;
type Cancel = Option<unsafe extern "C" fn(*mut c_void) -> i32>;
extern "C" {
    fn demucs_separate_sources_f32(model: *const u16, left: *const f32, right: *const f32, frames: usize,
        out_parts: *const *mut f32, source_count: usize,
        options: *const DemucsSeparationOptions, progress: Progress, progress_context: *mut c_void,
        cancel: Cancel, cancel_context: *mut c_void, error: *mut c_char, capacity: usize) -> i32;
}

fn emit(stage: &str, detail: &str, progress: Option<f32>) {
    let event = json!({"active":true,"stage":stage,"detail":detail,"progress":progress});
    let mut stdout = std::io::stdout().lock();
    let _ = writeln!(stdout, "{event}");
    let _ = stdout.flush();
}
unsafe extern "C" fn native_progress(progress: f32, detail: *const c_char, _: *mut c_void) {
    if detail.is_null() { return; }
    // Never unwind across the native ABI if the parent closed its pipe.
    let _ = std::panic::catch_unwind(|| emit("separating", &CStr::from_ptr(detail).to_string_lossy(), Some(progress * 0.8)));
}

pub fn worker_entry() -> bool {
    let args: Vec<_> = std::env::args_os().collect();
    if args.get(1).is_none_or(|s| s != "--audio-worker") { return false; }
    let result = (|| {
        if args.len() != 4 { return Err("잘못된 오디오 작업 인자입니다.".into()); }
        let request: Value = serde_json::from_slice(&fs::read(&args[2]).map_err(|e| e.to_string())?).map_err(|e| e.to_string())?;
        execute(&request, Path::new(&args[3]))
    })();
    match result {
        Ok(()) => std::process::exit(0),
        Err(error) => { emit("failed", &error, None); std::process::exit(1); }
    }
}

fn run(command: &mut Command) -> Result<std::process::Output, String> {
    crate::jobs::hidden(command);
    let result = command.output().map_err(|e| e.to_string())?;
    if !result.status.success() {
        let message = String::from_utf8_lossy(&result.stderr);
        return Err(format!("음원 처리에 실패했습니다: {}", message.chars().rev().take(1200).collect::<String>().chars().rev().collect::<String>()));
    }
    Ok(result)
}
fn download_progress(line: &str) -> bool {
    let Some(data) = line.strip_prefix("bandmixer-progress:") else { return false; };
    if let Ok(data) = serde_json::from_str::<Value>(data) {
        let done = data["downloaded_bytes"].as_f64().unwrap_or(0.0);
        let total = data["total_bytes"].as_f64().or_else(|| data["total_bytes_estimate"].as_f64());
        emit("downloading", &format!("음원 다운로드 중 ({:.1}MB)",done/1048576.0),total.filter(|n|*n>0.0).map(|n|(done/n).clamp(0.0,1.0) as f32));
    }
    true
}
fn download_command(command: &mut Command) -> Result<String,String> {
    crate::jobs::hidden(command);
    let mut child = command.stdout(Stdio::piped()).stderr(Stdio::piped()).spawn().map_err(|e|e.to_string())?;
    let stderr = child.stderr.take().ok_or("다운로드 오류 출력을 열지 못했습니다.")?;
    let reader = std::thread::spawn(move || {
        let mut errors = String::new();
        for line in std::io::BufReader::new(stderr).lines().map_while(Result::ok) {
            if !download_progress(&line) { errors.push_str(&line); errors.push('\n'); }
            if errors.len()>16384 { let start=errors.char_indices().find(|(i,_)|*i>=errors.len()-8192).map(|(i,_)|i).unwrap_or(0); errors.drain(..start); }
        }
        errors
    });
    let stdout = child.stdout.take().ok_or("다운로드 출력을 열지 못했습니다.")?;
    let mut title = String::new();
    for line in std::io::BufReader::new(stdout).lines().map_while(Result::ok) {
        if !download_progress(&line) && !line.trim().is_empty() { title=line; }
    }
    let status = child.wait().map_err(|e|e.to_string())?;
    let errors = reader.join().map_err(|_|"다운로드 오류 출력을 읽지 못했습니다.")?;
    if !status.success() { return Err(format!("유튜브 다운로드 실패: {errors}")); }
    Ok(title)
}
fn decode(ffmpeg: &Path, source: &Path, output: &Path) -> Result<Vec<f32>, String> {
    // Preserve the former worker's 24-bit FLAC decoding boundary (including
    // clipping of over-range float WAV inputs), then feed float32 to Demucs.
    let decoded = output.with_extension("decode.flac");
    run(Command::new(ffmpeg).args(["-nostdin","-v","error","-y","-i"]).arg(source)
        .args(["-vn","-ac","2","-ar","44100","-c:a","flac","-sample_fmt","s32"]).arg(&decoded))?;
    run(Command::new(ffmpeg).args(["-nostdin","-v","error","-y","-i"]).arg(&decoded)
        .args(["-vn","-ac","2","-ar","44100","-f","f32le"]).arg(output))?;
    fs::remove_file(decoded).map_err(|e|e.to_string())?;
    let bytes = fs::read(output).map_err(|e| e.to_string())?;
    if bytes.is_empty() || bytes.len() % 8 != 0 { return Err("음원이 비어 있거나 PCM 형식이 올바르지 않습니다.".into()); }
    let samples: Vec<f32> = bytes.chunks_exact(4).map(|b| f32::from_le_bytes(b.try_into().unwrap())).collect();
    if !samples.iter().all(|v| v.is_finite()) { return Err("음원에 유효하지 않은 샘플이 있습니다.".into()); }
    fs::remove_file(output).map_err(|e| e.to_string())?;
    Ok(samples)
}
fn encode(ffmpeg: &Path, samples: &[f32], target: &Path) -> Result<(), String> {
    if samples.is_empty() || samples.len() % 2 != 0 || !samples.iter().all(|v| v.is_finite()) {
        return Err("파트의 길이·채널 또는 샘플이 올바르지 않습니다.".into());
    }
    let temporary = target.with_extension("f32");
    {
        let mut file = std::io::BufWriter::new(fs::File::create(&temporary).map_err(|e| e.to_string())?);
        for sample in samples { file.write_all(&sample.clamp(-1.0, 1.0).to_le_bytes()).map_err(|e| e.to_string())?; }
        file.flush().map_err(|e| e.to_string())?;
    }
    let result = run(Command::new(ffmpeg).args(["-nostdin","-v","error","-y","-f","f32le","-ar","44100","-ac","2","-i"])
        .arg(&temporary).args(["-vn","-map_metadata","-1","-c:a","libmp3lame","-b:a","128k","-ar","44100","-ac","2","-write_xing","1"]).arg(target));
    let _ = fs::remove_file(&temporary);
    result?;
    let (frames, rate, channels) = crate::audio::probe(target)?;
    if (frames, rate, channels) != ((samples.len()/2) as u64, 44100, 2) { return Err("압축 결과의 길이·샘플레이트·채널이 일치하지 않습니다.".into()); }
    Ok(())
}

fn hash_file(path: &Path) -> Result<String, String> {
    let mut file = fs::File::open(path).map_err(|e| e.to_string())?;
    let mut hash = Sha256::new();
    let mut block = [0u8; 65536];
    loop { let n = file.read(&mut block).map_err(|e| e.to_string())?; if n == 0 { break; } hash.update(&block[..n]); }
    Ok(format!("{:x}",hash.finalize()))
}
fn separate(source: &Path, output: &Path, resources: &Path, ffmpeg: &Path, stem_count: usize) -> Result<(), String> {
    crate::library::validate_stem_count(stem_count)?;
    let (filename, expected_hash) = if stem_count == 6 { ("htdemucs_6s_core_fp32.onnx", "c7a833f541da2204bd5b9764a8c71d23c4d09f47dfecba3c9c1b9fdf385cc9e8") } else { ("htdemucs_core_fp32.onnx", MODEL_HASH) };
    let model = resources.join("resources/models").join(filename);
    if hash_file(&model)? != expected_hash { return Err("분리 모델 해시가 일치하지 않습니다.".into()); }
    emit("decoding", "원곡을 스테레오 44.1kHz로 읽고 있습니다.", None);
    let input = decode(ffmpeg, source, &output.join("input.f32"))?;
    let frames = input.len()/2;
    let mut left = Vec::with_capacity(frames);
    let mut right = Vec::with_capacity(frames);
    for pair in input.chunks_exact(2) { left.push(pair[0]); right.push(pair[1]); }
    drop(input);
    let mut parts: Vec<Vec<f32>> = (0..stem_count*2).map(|_| vec![0.0;frames]).collect();
    let pointers: Vec<_> = parts.iter_mut().map(|p| p.as_mut_ptr()).collect();
    let model_wide: Vec<u16> = model.as_os_str().encode_wide().chain(Some(0)).collect();
    let options = DemucsSeparationOptions { shifts:1, overlap:0.25, fixed_shift_offset:-1, num_threads:4 };
    let mut error = [0i8;1024];
    let code = unsafe { demucs_separate_sources_f32(model_wide.as_ptr(),left.as_ptr(),right.as_ptr(),frames,
        pointers.as_ptr(),stem_count,
        &options,Some(native_progress),std::ptr::null_mut(),None,std::ptr::null_mut(),error.as_mut_ptr(),error.len()) };
    if code != 0 { return Err(unsafe { CStr::from_ptr(error.as_ptr()) }.to_string_lossy().into_owned()); }
    drop(left); drop(right);
    // Native ABI order is bass, drums, other, vocals. UI/storage order is unchanged.
    for (index, native_index) in [3usize,1,0,2,4,5][..stem_count].iter().copied().enumerate() {
        emit("writing", &format!("파트 저장 중 ({}/{})",index+1,stem_count),Some(0.8+index as f32*0.2/stem_count as f32));
        let samples: Vec<f32> = parts[native_index*2].iter().zip(&parts[native_index*2+1]).flat_map(|(&l,&r)|[l,r]).collect();
        encode(ffmpeg,&samples,&output.join(format!("{}.mp3",STEMS[index])))?;
    }
    Ok(())
}

fn import_parts(source: &Value, output: &Path, allow_pad: bool, ffmpeg: &Path) -> Result<(), String> {
    let stems = source.get("stems").and_then(Value::as_array).filter(|s|s.len()==4).ok_or("잘못된 파트 데이터입니다.")?;
    let mut decoded = Vec::new();
    for (index,path) in stems.iter().enumerate() {
        if let Some(path) = path.as_str() {
            supported(Path::new(path))?;
            decoded.push((index,decode(ffmpeg,Path::new(path),&output.join(format!("{index}.f32")))?));
        }
    }
    let longest = decoded.iter().map(|(_,p)|p.len()).max().ok_or("재생할 파트가 없습니다.")?;
    if !allow_pad && decoded.iter().any(|(_,p)|p.len()!=longest) { return Err("디코딩한 파트의 길이가 다릅니다. 무음 채우기를 확인하세요.".into()); }
    for (index,mut samples) in decoded {
        samples.resize(longest,0.0);
        encode(ffmpeg,&samples,&output.join(format!("{}.mp3",STEMS[index])))?;
    }
    if let Some(cover) = source.get("cover").and_then(Value::as_str) {
        let cover = Path::new(cover);
        let ext = cover.extension().and_then(|s|s.to_str()).unwrap_or("").to_ascii_lowercase();
        if !["jpg","jpeg","png"].contains(&ext.as_str()) || fs::metadata(cover).map_err(|e|e.to_string())?.len()>10*1024*1024 {
            return Err("커버는 PNG·JPG 형식의 10MB 이하 파일이어야 합니다.".into());
        }
        fs::copy(cover,output.join(format!("cover.{ext}"))).map_err(|e|e.to_string())?;
    }
    Ok(())
}
fn supported(path: &Path) -> Result<(),String> {
    let ext = path.extension().and_then(|s|s.to_str()).unwrap_or("").to_ascii_lowercase();
    if !path.is_file() || !["wav","mp3","flac","ogg"].contains(&ext.as_str()) { return Err("WAV·MP3·FLAC·OGG 파일만 지원합니다.".into()); }
    Ok(())
}
pub(crate) fn youtube_id(value: &str) -> Result<String,String> {
    let url = url::Url::parse(value).map_err(|_|"올바른 유튜브 링크를 입력하세요.")?;
    let segments: Vec<_> = url.path().trim_matches('/').split('/').collect();
    let id = match url.host_str().unwrap_or("") {
        "youtu.be" => segments.first().unwrap_or(&"").to_string(),
        "youtube.com"|"www.youtube.com"|"m.youtube.com"|"music.youtube.com" => {
            if url.path()=="/watch" { url.query_pairs().find(|(k,_)|k=="v").map(|(_,v)|v.into_owned()).unwrap_or_default() }
            else if segments.len()==2 && ["shorts","embed","live"].contains(&segments[0]) { segments[1].into() } else { String::new() }
        },
        _ => String::new()
    };
    if !["http","https"].contains(&url.scheme()) || id.len()!=11 || !id.bytes().all(|c|c.is_ascii_alphanumeric()||c==b'_'||c==b'-') {
        return Err("올바른 유튜브 영상 링크를 입력하세요.".into());
    }
    Ok(id)
}
#[derive(Serialize,Deserialize,PartialEq)]
struct CachedFile { bytes:u64, sha256:String }
#[derive(Serialize,Deserialize)]
#[serde(rename_all="camelCase")]
struct DownloadCache { video_id:String, files:std::collections::BTreeMap<String,CachedFile> }
fn is_link(path:&Path) -> bool {
    use std::os::windows::fs::MetadataExt;
    fs::symlink_metadata(path).is_ok_and(|m|m.file_attributes() & 0x400 != 0)
}
fn cache_file(path:&Path) -> Result<CachedFile,String> {
    if is_link(path) || !path.is_file() { return Err("다운로드 보관 파일이 올바르지 않습니다.".into()); }
    Ok(CachedFile {bytes:fs::metadata(path).map_err(|e|e.to_string())?.len(),sha256:hash_file(path)?})
}
fn download(url:&str, output:&Path, root:&Path, runtime:&Path) -> Result<PathBuf,String> {
    let id=youtube_id(url)?;
    if is_link(root) { return Err("다운로드 보관 경로가 올바르지 않습니다.".into()); }
    fs::create_dir_all(root).map_err(|e|e.to_string())?;
    let cache=root.join(&id);
    if is_link(&cache) { return Err("다운로드 보관 경로가 올바르지 않습니다.".into()); }
    let allowed=["source_audio.flac","title.txt","cover.jpg","cover.png","cover.jpeg"];
    let valid=(|| -> Result<DownloadCache,String> {
        let record:DownloadCache=serde_json::from_slice(&fs::read(cache.join("complete.json")).map_err(|e|e.to_string())?).map_err(|e|e.to_string())?;
        if record.video_id!=id || !record.files.contains_key("source_audio.flac") || !record.files.contains_key("title.txt") { return Err("캐시 기록이 올바르지 않습니다.".into()); }
        for (name,expected) in &record.files {
            if !allowed.contains(&name.as_str()) || cache_file(&cache.join(name))? != *expected { return Err("캐시 파일이 올바르지 않습니다.".into()); }
        }
        if crate::audio::probe(&cache.join("source_audio.flac"))?.0==0 { return Err("빈 음원입니다.".into()); }
        Ok(record)
    })();
    let record=match valid {
        Ok(record)=> {emit("downloading","보관한 음원을 준비하고 있습니다.",None);record},
        Err(_)=> {
            if cache.exists() { fs::remove_dir_all(&cache).map_err(|e|e.to_string())?; }
            fs::create_dir(&cache).map_err(|e|e.to_string())?;
            emit("downloading","유튜브 음원을 다운로드하고 있습니다.",None);
            let title=download_command(Command::new(runtime.join("yt-dlp.exe")).args(["--ignore-config","--encoding","utf-8","--no-playlist","--no-simulate","--quiet","--progress","--newline","--progress-template","download:bandmixer-progress:%(progress)j","-f","bestaudio/best","-x","--audio-format","flac","--write-thumbnail","--convert-thumbnails","jpg","--ffmpeg-location"])
                .arg(runtime).args(["--print","after_move:title","-o"]).arg(cache.join("source_audio.%(ext)s")).arg("--").arg(url))?;
            fs::write(cache.join("title.txt"),title.trim()).map_err(|e|e.to_string())?;
            let thumb=cache.join("source_audio.jpg");
            if thumb.is_file() && fs::metadata(&thumb).map_err(|e|e.to_string())?.len()<=10*1024*1024 {
                fs::rename(thumb,cache.join("cover.jpg")).map_err(|e|e.to_string())?;
            }
            if crate::audio::probe(&cache.join("source_audio.flac"))?.0==0 { return Err("다운로드한 음원이 비어 있습니다.".into()); }
            let mut files=std::collections::BTreeMap::new();
            for name in allowed { let path=cache.join(name); if path.is_file() {files.insert(name.into(),cache_file(&path)?);} }
            let record=DownloadCache {video_id:id.clone(),files};
            let temp=cache.join("complete.json.tmp");
            fs::write(&temp,serde_json::to_vec(&record).map_err(|e|e.to_string())?).map_err(|e|e.to_string())?;
            fs::rename(temp,cache.join("complete.json")).map_err(|e|e.to_string())?;
            record
        }
    };
    for name in record.files.keys() { if name!="source_audio.flac" {fs::copy(cache.join(name),output.join(name)).map_err(|e|e.to_string())?;} }
    fs::write(output.join(".youtube-cache-id"),id).map_err(|e|e.to_string())?;
    Ok(cache.join("source_audio.flac"))
}
fn execute(request:&Value, resources:&Path) -> Result<(),String> {
    let output=PathBuf::from(request["output"].as_str().ok_or("출력 경로가 없습니다.")?);
    fs::create_dir_all(&output).map_err(|e|e.to_string())?;
    let runtime=resources.join("resources/runtime");
    let ffmpeg=runtime.join("ffmpeg.exe");
    let stem_count = request.get("stemCount").and_then(Value::as_u64).unwrap_or(4) as usize;
    crate::library::validate_stem_count(stem_count)?;
    match request["mode"].as_str().unwrap_or("") {
        "separate" => { let source=Path::new(request["source"].as_str().ok_or("입력 경로가 없습니다.")?); supported(source)?; separate(source,&output,resources,&ffmpeg,stem_count) },
        "youtube" => {
            let root=PathBuf::from(request["downloadCache"].as_str().ok_or("캐시 경로가 없습니다.")?);
            let source=download(request["source"].as_str().ok_or("URL이 없습니다.")?,&output,&root,&runtime)?;
            separate(&source,&output,resources,&ffmpeg,stem_count)
        },
        "import" => import_parts(&request["source"],&output,request["allowPad"].as_bool().unwrap_or(false),&ffmpeg),
        _=>Err("알 수 없는 작업 종류입니다.".into())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test] fn youtube_scope_and_path_safety() {
        assert_eq!(youtube_id("https://youtu.be/abcdefghijk").unwrap(),"abcdefghijk");
        assert_eq!(youtube_id("https://www.youtube.com/watch?v=abcdefghijk&list=abc").unwrap(),"abcdefghijk");
        for url in ["https://example.com/watch?v=abcdefghijk","https://youtube.com.evil/watch?v=abcdefghijk","https://youtu.be/../bad","file://youtu.be/abcdefghijk"] { assert!(youtube_id(url).is_err()); }
    }
}
