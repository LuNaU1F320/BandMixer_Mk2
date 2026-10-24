use serde::Serialize;
use std::{ffi::{c_char, c_int, c_void, CStr, CString}, path::Path};

#[repr(C)]
struct NativeSnapshot { position: f64, duration: f64, speed: f32, playing: c_int, looping: c_int, counting: c_int }
unsafe extern "C" {
    fn bm_create(offline: c_int) -> *mut c_void;
    fn bm_destroy(engine: *mut c_void);
    fn bm_error(engine: *mut c_void) -> *const c_char;
    fn bm_load_parts(engine: *mut c_void, paths: *const *const c_char, count: u32) -> c_int;
    fn bm_play(engine: *mut c_void, bpm: c_int) -> c_int;
    fn bm_pause(engine: *mut c_void);
    fn bm_seek(engine: *mut c_void, seconds: f64);
    fn bm_speed(engine: *mut c_void, speed: f32);
    fn bm_gain(engine: *mut c_void, stem: c_int, gain: f32);
    fn bm_master_volume(engine: *mut c_void, gain: f32);
    fn bm_loop(engine: *mut c_void, looping: c_int);
    fn bm_state(engine: *mut c_void) -> NativeSnapshot;
    fn bm_probe(path: *const c_char, frames: *mut u64, rate: *mut u32, channels: *mut u32) -> c_int;
}
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Snapshot { pub position: f64, pub duration: f64, pub speed: f32, pub playing: bool, pub looping: bool, pub counting: bool, pub error: Option<String> }
pub struct Audio(*mut c_void);
// All entry points are serialized by AppState.audio. The native engine owns and joins its threads.
unsafe impl Send for Audio {}
impl Audio {
    pub fn new() -> Result<Self, String> {
        let engine = unsafe { bm_create(0) };
        if engine.is_null() { Err("재생 엔진 생성에 실패했습니다.".into()) } else { Ok(Self(engine)) }
    }
    fn error(&self) -> String { unsafe { CStr::from_ptr(bm_error(self.0)).to_string_lossy().into_owned() } }
    pub fn load(&mut self, paths: &[Option<String>]) -> Result<(), String> {
        let strings: Result<Vec<_>, _> = paths.iter().map(|p| CString::new(p.as_deref().unwrap_or(""))).collect();
        let strings = strings.map_err(|_| "잘못된 파일 경로입니다.")?;
        let pointers: Vec<_> = strings.iter().map(|s| s.as_ptr()).collect();
        if unsafe { bm_load_parts(self.0, pointers.as_ptr(), pointers.len() as u32) } == 0 { Err(self.error()) } else { Ok(()) }
    }
    pub fn play(&mut self, bpm: Option<u16>) -> Result<(), String> {
        if unsafe { bm_play(self.0, bpm.unwrap_or(0).into()) } == 0 { Err(self.error()) } else { Ok(()) }
    }
    pub fn pause(&mut self) { unsafe { bm_pause(self.0) } }
    pub fn seek(&mut self, seconds: f64) { unsafe { bm_seek(self.0, seconds) } }
    pub fn speed(&mut self, speed: f32) { unsafe { bm_speed(self.0, speed) } }
    pub fn gain(&mut self, index: usize, gain: f32) { unsafe { bm_gain(self.0, index as c_int, gain) } }
    pub fn master_volume(&mut self, gain: f32) { unsafe { bm_master_volume(self.0, gain) } }
    pub fn looping(&mut self, looping: bool) { unsafe { bm_loop(self.0, looping.into()) } }
    pub fn snapshot(&self) -> Snapshot {
        let s = unsafe { bm_state(self.0) };
        let error = self.error();
        Snapshot { position: s.position, duration: s.duration, speed: s.speed, playing: s.playing != 0, looping: s.looping != 0, counting: s.counting != 0, error: if error.is_empty() { None } else { Some(error) } }
    }
}
impl Drop for Audio { fn drop(&mut self) { unsafe { bm_destroy(self.0) } } }
pub fn probe(path: &Path) -> Result<(u64, u32, u32), String> {
    let path = CString::new(path.to_string_lossy().as_bytes()).map_err(|_| "잘못된 경로")?;
    let (mut frames, mut rate, mut channels) = (0, 0, 0);
    if unsafe { bm_probe(path.as_ptr(), &mut frames, &mut rate, &mut channels) } == 0 { Err("오디오 파일을 읽지 못했습니다.".into()) } else { Ok((frames, rate, channels)) }
}
