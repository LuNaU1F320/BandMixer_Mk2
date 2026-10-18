use serde::{Deserialize, Serialize};
use std::{fs, io::{BufRead, BufReader}, path::{Path, PathBuf}, process::{Child, Command, Stdio}, sync::{atomic::{AtomicBool, Ordering}, Arc, Mutex}};
use tauri::{AppHandle, Emitter};

struct WorkerLifetime(windows_sys::Win32::Foundation::HANDLE);
impl WorkerLifetime {
    fn attach(child: &Child) -> Result<Self, String> {
        use std::os::windows::io::AsRawHandle;
        use windows_sys::Win32::System::JobObjects::*;
        unsafe {
            let handle = CreateJobObjectW(std::ptr::null(), std::ptr::null());
            if handle.is_null() { return Err(std::io::Error::last_os_error().to_string()); }
            let lifetime = Self(handle);
            let mut limits: JOBOBJECT_EXTENDED_LIMIT_INFORMATION = std::mem::zeroed();
            limits.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
            if SetInformationJobObject(handle, JobObjectExtendedLimitInformation, (&limits as *const JOBOBJECT_EXTENDED_LIMIT_INFORMATION).cast(), std::mem::size_of_val(&limits) as u32) == 0 || AssignProcessToJobObject(handle, child.as_raw_handle()) == 0 { return Err(std::io::Error::last_os_error().to_string()); }
            Ok(lifetime)
        }
    }
}
impl Drop for WorkerLifetime { fn drop(&mut self) { unsafe { windows_sys::Win32::Foundation::CloseHandle(self.0); } } }

#[derive(Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct JobStatus { pub active: bool, pub stage: String, pub detail: String, pub progress: Option<f64> }
pub struct Jobs { pub status: Mutex<JobStatus>, pub child: Mutex<Option<Child>>, pub cancel: AtomicBool, pub thread: Mutex<Option<std::thread::JoinHandle<()>>> }
impl Default for Jobs { fn default() -> Self { Self { status: Mutex::new(JobStatus::default()), child: Mutex::new(None), cancel: AtomicBool::new(false), thread: Mutex::new(None) } } }
impl Jobs {
    pub fn publish(&self, app: &AppHandle, stage: &str, detail: impl Into<String>, progress: Option<f64>, active: bool) {
        let status = JobStatus { active, stage: stage.into(), detail: detail.into(), progress };
        *self.status.lock().unwrap() = status.clone();
        let _ = app.emit("separation-status", status);
    }
    pub fn reserve(&self) -> Result<(), String> {
        let mut s = self.status.lock().unwrap();
        if s.active { return Err("현재 작업이 끝난 뒤 다시 시도하세요.".into()); }
        self.cancel.store(false, Ordering::SeqCst); s.active = true; s.stage = "starting".into(); s.detail.clear(); s.progress = None; Ok(())
    }
    pub fn stop(&self) {
        self.cancel.store(true, Ordering::SeqCst);
        if let Some(child) = self.child.lock().unwrap().as_mut() {
            // Kill the exact worker tree, including FFmpeg descendants; never match by executable name.
            let mut kill = Command::new("taskkill");
            kill.args(["/PID", &child.id().to_string(), "/T", "/F"]);
            hidden(&mut kill); let _ = kill.output(); let _ = child.kill();
        }
    }
    pub fn join(&self) { if let Some(thread) = self.thread.lock().unwrap().take() { let _ = thread.join(); } }
}
pub fn hidden(command: &mut Command) {
    #[cfg(windows)] { use std::os::windows::process::CommandExt; command.creation_flags(0x08000000); }
}
pub fn runtime(resources: &Path) -> Result<PathBuf, String> {
    let root = resources.join("resources/runtime");
    if !root.join("python.exe").is_file() || !root.join("worker.py").is_file() || !root.join("ffmpeg.exe").is_file() { return Err("내장 분리 런타임이 없습니다. 개발 환경에서는 prepare-runtime.py를 실행하세요.".into()); }
    Ok(root)
}
pub fn run(app: &AppHandle, jobs: &Arc<Jobs>, resources: &Path, request: &Path) -> Result<(), String> {
    let root = runtime(resources)?;
    let mut command = Command::new(root.join("python.exe"));
    command.arg("-B").arg("-u").arg(root.join("worker.py")).arg("--request").arg(request).arg("--models").arg(resources.join("resources/models"));
    command.env("PATH", format!("{};{}", root.display(), std::env::var("PATH").unwrap_or_default()));
    command.env("HF_HUB_OFFLINE", "1");
    command.stdout(Stdio::piped()).stderr(Stdio::from(fs::File::create(request.with_extension("log")).map_err(|e| e.to_string())?));
    hidden(&mut command);
    let mut child = command.spawn().map_err(|e| e.to_string())?;
    // The OS also kills this exact worker tree if the app crashes or is force-closed.
    let _lifetime = match WorkerLifetime::attach(&child) {
        Ok(lifetime) => lifetime,
        Err(error) => { let _ = child.kill(); let _ = child.wait(); return Err(error); }
    };
    let stdout = child.stdout.take().ok_or("분리 프로세스 출력을 열지 못했습니다.")?;
    *jobs.child.lock().unwrap() = Some(child);
    if jobs.cancel.load(Ordering::SeqCst) { jobs.stop(); }
    let mut reported_error = None;
    for line in BufReader::new(stdout).lines() {
        if jobs.cancel.load(Ordering::SeqCst) { break; }
        let line = line.map_err(|e| e.to_string())?;
        if let Ok(event) = serde_json::from_str::<JobStatus>(&line) {
            if event.stage == "failed" { reported_error = Some(event.detail.clone()); }
            jobs.publish(app, &event.stage, event.detail, event.progress, true);
        }
    }
    // Keep the cancellable handle published until the process has actually exited,
    // including the interval between stdout closing and Python shutting down.
    let status = loop {
        let result = jobs.child.lock().unwrap().as_mut().ok_or("분리 프로세스가 사라졌습니다.")?.try_wait().map_err(|e| e.to_string())?;
        if let Some(status) = result { break status; }
        std::thread::sleep(std::time::Duration::from_millis(20));
    };
    jobs.child.lock().unwrap().take();
    if jobs.cancel.load(Ordering::SeqCst) { Err("작업을 취소했습니다.".into()) }
    else if !status.success() { Err(reported_error.unwrap_or_else(|| format!("분리에 실패했습니다. 종료 상태: {status}"))) }
    else { Ok(()) }
}
