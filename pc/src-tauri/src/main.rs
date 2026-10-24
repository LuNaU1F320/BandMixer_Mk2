#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]
mod audio;
mod jobs;
mod library;
mod separation;
mod youtube_queue;
use jobs::{JobStatus, Jobs};
use youtube_queue::{JobMode, QueueControl, QueueItem, QueueSnapshot, QueueState, YouTubeQueue};
use library::{Library, Settings};
use serde::Serialize;
use std::{fs, path::{Path, PathBuf}, process::Command, sync::{atomic::Ordering, Arc, Mutex}};
use tauri::{Emitter, Manager, State};

struct AppState {
    root: PathBuf, job_root: PathBuf, resources: PathBuf, library: Mutex<Library>, audio: Mutex<audio::Audio>,
    jobs: Arc<Jobs>,
}
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct View { tracks: Vec<library::Track>, selected_id: Option<String>, cover_path: Option<String>, master_volume: f32, job: JobStatus, root: String, queue: QueueSnapshot }
fn view(state: &AppState) -> View {
    let queue = state.jobs.control.lock().unwrap().snapshot(state.jobs.cancel.load(Ordering::SeqCst));
    let library = state.library.lock().unwrap();
    let cover_path = library.tracks.iter().find(|t| Some(&t.id) == library.selected_id.as_ref()).and_then(|t| t.cover.as_ref()).map(|p| state.root.join(p).to_string_lossy().into_owned());
    View { tracks: library.tracks.clone(), selected_id: library.selected_id.clone(), cover_path, master_volume: library.master_volume, job: state.jobs.status.lock().unwrap().clone(), root: state.root.to_string_lossy().into_owned(), queue }
}
#[tauri::command]
fn library_view(state: State<Arc<AppState>>) -> View { view(&state) }
#[tauri::command]
fn open_track_folder(id: String, state: State<Arc<AppState>>) -> Result<(), String> {
    uuid::Uuid::parse_str(&id).map_err(|_| "잘못된 곡 ID입니다.")?;
    if !state.library.lock().unwrap().tracks.iter().any(|track| track.id == id) { return Err("곡이 없습니다.".into()); }
    let root = state.root.canonicalize().map_err(|e| e.to_string())?;
    let folder_path = state.root.join(id);
    let folder = folder_path.canonicalize().map_err(|_| "저장 폴더가 없습니다.")?;
    if !folder.is_dir() || !folder.starts_with(&root) || folder == root { return Err("잘못된 저장 폴더입니다.".into()); }
    Command::new("explorer.exe").arg(folder_path).spawn().map_err(|e| format!("폴더를 열지 못했습니다: {e}"))?;
    Ok(())
}
fn apply_settings(audio: &mut audio::Audio, settings: &Settings) {
    audio.speed(settings.speed); audio.looping(settings.looping);
    for i in 0..settings.gains.len() { audio.gain(i, if settings.muted[i] { 0.0 } else { settings.gains[i] }); }
}
#[tauri::command]
fn select_track(id: String, state: State<Arc<AppState>>) -> Result<View, String> {
    let mut library = state.library.lock().unwrap();
    let track = library.tracks.iter().find(|t| t.id == id).ok_or("곡이 없습니다.")?.clone();
    let mut audio = state.audio.lock().unwrap();
    audio.load(&library::paths(&state.root, &track))?;
    apply_settings(&mut audio, &track.settings);
    let old = library.selected_id.replace(id);
    if let Err(error) = library::save(&state.root, &library) { library.selected_id = old; return Err(error); }
    drop(audio); drop(library); Ok(view(&state))
}
#[tauri::command]
fn set_settings(id: String, settings: Settings, state: State<Arc<AppState>>) -> Result<(), String> {
    settings.validate()?;
    let mut library = state.library.lock().unwrap();
    let index = library.tracks.iter().position(|t| t.id == id).ok_or("곡이 없습니다.")?;
    if settings.gains.len() != library.tracks[index].stem_count { return Err("파트 수와 설정 길이가 일치하지 않습니다.".into()); }
    let old = std::mem::replace(&mut library.tracks[index].settings, settings.clone());
    if let Err(error) = library::save(&state.root, &library) { library.tracks[index].settings = old; return Err(error); }
    if library.selected_id.as_ref() != Some(&id) { return Ok(()); }
    let mut audio = state.audio.lock().unwrap();
    // Gain changes must not flush the stream; tempo changes intentionally reset at the audible cursor.
    if (audio.snapshot().speed - settings.speed).abs() > 0.001 { audio.speed(settings.speed); }
    audio.looping(settings.looping);
    for i in 0..settings.gains.len() { audio.gain(i, if settings.muted[i] { 0.0 } else { settings.gains[i] }); }
    Ok(())
}
fn validate_master_volume(volume: f32) -> Result<(), String> {
    if !volume.is_finite() || !(0.0..=1.0).contains(&volume) { return Err("마스터 볼륨은 0–100% 범위여야 합니다.".into()); }
    Ok(())
}
#[tauri::command]
fn preview_master_volume(volume: f32, state: State<Arc<AppState>>) -> Result<(), String> {
    validate_master_volume(volume)?;
    state.audio.lock().unwrap().master_volume(volume); Ok(())
}
#[tauri::command]
fn preview_stem_gain(index: usize, gain: f32, muted: bool, state: State<Arc<AppState>>) -> Result<(), String> {
    if index >= 6 { return Err("유효하지 않은 파트 번호입니다.".into()); }
    if !gain.is_finite() || !(0.0..=1.0).contains(&gain) { return Err("볼륨은 0–100% 범위여야 합니다.".into()); }
    state.audio.lock().unwrap().gain(index, if muted { 0.0 } else { gain });
    Ok(())
}
#[tauri::command]
fn set_master_volume(volume: f32, state: State<Arc<AppState>>) -> Result<(), String> {
    validate_master_volume(volume)?;
    let mut library = state.library.lock().unwrap();
    let old = std::mem::replace(&mut library.master_volume, volume);
    if let Err(error) = library::save(&state.root, &library) {
        library.master_volume = old;
        state.audio.lock().unwrap().master_volume(old);
        return Err(error);
    }
    state.audio.lock().unwrap().master_volume(volume); Ok(())
}
#[tauri::command]
fn playback_state(state: State<Arc<AppState>>) -> audio::Snapshot { state.audio.lock().unwrap().snapshot() }
#[tauri::command]
fn play(state: State<Arc<AppState>>) -> Result<(), String> {
    if state.library.lock().unwrap().selected_id.is_none() { return Err("곡을 선택하세요.".into()); }
    state.audio.lock().unwrap().play(None)
}
#[tauri::command]
fn pause(state: State<Arc<AppState>>) { state.audio.lock().unwrap().pause(); }
#[tauri::command]
fn seek(seconds: f64, state: State<Arc<AppState>>) -> Result<(), String> {
    if !seconds.is_finite() || seconds < 0.0 { return Err("잘못된 재생 위치입니다.".into()); }
    state.audio.lock().unwrap().seek(seconds); Ok(())
}
fn supported(path: &Path) -> bool {
    path.is_file() && path.extension().and_then(|e| e.to_str()).is_some_and(|e| ["wav", "mp3", "flac", "ogg"].contains(&e.to_ascii_lowercase().as_str()))
}
#[tauri::command]
async fn pick_audio() -> Option<String> {
    tauri::async_runtime::spawn_blocking(|| rfd::FileDialog::new().set_title("분리할 원곡 선택").add_filter("음원", &["wav", "mp3", "flac", "ogg"]).pick_file().map(|p| p.to_string_lossy().into_owned())).await.ok().flatten()
}
struct SeparationRequest {
    id: String, mode: String, source: serde_json::Value, title: String, fourth_label: String, allow_pad: bool, stem_count: usize,
}
impl SeparationRequest {
    fn queued(item: QueueItem) -> Self {
        Self { id: item.id, mode: "youtube".into(), source: serde_json::json!(item.url), title: item.title,
            fourth_label: "나머지 악기".into(), allow_pad: false, stem_count: item.stem_count }
    }
}
fn perform_job(app: &tauri::AppHandle, state: &Arc<AppState>, request_value: SeparationRequest) -> Result<(String, Option<String>), String> {
    let SeparationRequest { id, mode, source, title, fourth_label, allow_pad, stem_count } = request_value;
    let pending = state.root.join(format!(".pending-{id}"));
    let destination = state.root.join(&id);
    let job_dir = state.job_root.join(&id);
    let request = job_dir.join("request.json");
    let result = (|| -> Result<(String, Option<String>), String> {
        fs::create_dir_all(&pending).map_err(|e| e.to_string())?;
        fs::create_dir_all(&job_dir).map_err(|e| e.to_string())?;
        fs::write(&request, serde_json::to_vec(&serde_json::json!({ "mode": mode, "source": source, "output": pending, "allowPad": allow_pad, "stemCount": stem_count, "downloadCache": state.root.join(".downloads") })).unwrap()).map_err(|e| e.to_string())?;
        state.jobs.publish(&app, "starting", "작업을 준비하고 있습니다.", None, true);
        jobs::run(&app, &state.jobs, &state.resources, &request)?;
        if state.jobs.cancel.load(Ordering::SeqCst) { return Err("작업을 취소했습니다.".into()); }
        let title_file = pending.join("title.txt");
        let final_title = if title_file.is_file() {
            let custom = fs::read_to_string(&title_file).unwrap_or_default().trim().to_string();
            let _ = fs::remove_file(&title_file);
            if !custom.is_empty() { custom } else { title }
        } else {
            title
        };
        let cache_marker = pending.join(".youtube-cache-id");
        let cache_id = fs::read_to_string(&cache_marker).ok();
        if cache_marker.exists() { fs::remove_file(&cache_marker).map_err(|e| e.to_string())?; }
        fs::rename(&pending, &destination).map_err(|e| e.to_string())?;
        let track = library::register(&state.root, &id, final_title.clone(), fourth_label, stem_count)?;
        if (mode == "separate" || mode == "youtube") && track.stems.iter().any(Option::is_none) { return Err("분리 파트 중 일부가 생성되지 않았습니다.".into()); }
        let mut library = state.library.lock().unwrap();
        if state.jobs.cancel.load(Ordering::SeqCst) { return Err("작업을 취소했습니다.".into()); }
        library.tracks.push(track);
        if let Err(error) = library::save(&state.root, &library) { library.tracks.pop(); return Err(error); }
        Ok((final_title, cache_id))
    })();
    // The worker has exited: requests, logs and its cache are no longer needed.
    let _ = fs::remove_dir_all(&job_dir);
    if result.is_err() {
        let _ = fs::remove_dir_all(&pending);
        let _ = fs::remove_dir_all(&destination);
    }
    result
}
// Caller holds control until the handle is installed. A previous finished runner
// performs no more state changes after releasing control, so no UI thread joins it.
fn launch_worker(app: tauri::AppHandle, state: Arc<AppState>, first: SeparationRequest, queued: bool) {
    let jobs = state.jobs.clone();
    let thread = std::thread::spawn(move || {
        let mut request = first;
        loop {
            let id = request.id.clone();
            let result = perform_job(&app, &state, request);
            if result.is_ok() { let _ = app.emit("library-changed", ()); }
            let mut control = state.jobs.control.lock().unwrap();
            let stopped = state.jobs.cancel.load(Ordering::SeqCst);
            let (stage, mut detail) = match &result {
                Ok(_) => ("completed", "곡을 라이브러리에 추가했습니다.".to_string()),
                Err(error) => (if stopped { "cancelled" } else { "failed" }, error.clone()),
            };
            if queued {
                let item_state = if result.is_ok() { QueueState::Complete } else if stopped { QueueState::Cancelled } else { QueueState::Failed };
                control.queue.finish(&id, item_state, result.as_ref().ok().map(|(title, _)| title.clone()), detail.clone());
                if stopped || control.closing { control.queue.paused = true; }
                if let Err(error) = control.queue.save(&state.root) {
                    control.queue.paused = true; control.error = Some(error.clone()); detail = error;
                }
            }
            if let Ok((_, Some(cache))) = &result {
                if !control.queue.retains_video(cache) { jobs::remove_download_cache(&state.root, cache); }
            }
            if queued && !stopped && !control.closing && control.error.is_none() {
                let mut next_queue = control.queue.clone();
                if let Some(next) = next_queue.take_next() {
                    match next_queue.save(&state.root) {
                        Ok(()) => {
                            control.queue = next_queue;
                            request = SeparationRequest::queued(next);
                            let status = state.jobs.update("starting", "다음 곡을 준비하고 있습니다.", None, true);
                            let snapshot = control.snapshot(false);
                            drop(control);
                            let _ = app.emit("separation-status", status);
                            let _ = app.emit("youtube-queue-changed", snapshot);
                            continue;
                        }
                        Err(error) => { control.queue.paused = true; control.error = Some(error.clone()); detail = error; }
                    }
                }
            }
            control.mode = None;
            let (stage, detail) = if control.error.is_some() { ("failed", detail) }
                else if queued && !stopped && control.queue.has_failures() { ("failed", "실패하거나 취소한 곡을 다시 시도해 주세요.".into()) }
                else { (stage, detail) };
            let status = state.jobs.update(stage, detail, if stage == "completed" { Some(1.0) } else { None }, false);
            let snapshot = control.snapshot(stopped);
            drop(control);
            let _ = app.emit("separation-status", status);
            let _ = app.emit("youtube-queue-changed", snapshot);
            return;
        }
    });
    *jobs.thread.lock().unwrap() = Some(thread);
}
fn start_job(app: tauri::AppHandle, state: Arc<AppState>, mode: &str, source: serde_json::Value, title: String, fourth_label: String, allow_pad: bool, stem_count: usize) -> Result<(), String> {
    library::validate_stem_count(stem_count)?;
    jobs::runtime(&state.resources)?;
    let mut control = state.jobs.control.lock().unwrap();
    if control.closing || state.jobs.shutting_down.load(Ordering::SeqCst) { return Err("앱을 종료하고 있습니다.".into()); }
    if control.mode.is_some() || control.queue.waiting() { return Err("현재 작업이나 유튜브 대기열을 먼저 처리하세요.".into()); }
    state.jobs.reserve()?;
    control.mode = Some(JobMode::File);
    let request = SeparationRequest { id: uuid::Uuid::new_v4().to_string(), mode: mode.into(), source, title, fourth_label, allow_pad, stem_count };
    launch_worker(app.clone(), state.clone(), request, false);
    let snapshot = control.snapshot(state.jobs.cancel.load(Ordering::SeqCst)); drop(control);
    let _ = app.emit("youtube-queue-changed", snapshot);
    Ok(())
}
fn start_queued(app: &tauri::AppHandle, state: &Arc<AppState>, control: &mut QueueControl) -> Result<(), String> {
    if control.mode.is_some() { return Ok(()); }
    let mut next = control.queue.clone();
    if let Some(item) = next.take_next() {
        next.save(&state.root)?;
        state.jobs.reserve()?;
        control.queue = next; control.mode = Some(JobMode::YouTube);
        launch_worker(app.clone(), state.clone(), SeparationRequest::queued(item), true);
    }
    Ok(())
}
#[tauri::command]
fn start_separation(path: String, stem_count: Option<usize>, app: tauri::AppHandle, state: State<Arc<AppState>>) -> Result<(), String> {
    let path = PathBuf::from(path);
    if !supported(&path) { return Err("WAV·MP3·FLAC·OGG 파일을 선택하세요.".into()); }
    let title = path.file_stem().unwrap().to_string_lossy().into_owned();
    start_job(app, state.inner().clone(), "separate", serde_json::json!(path), title, "나머지 악기".into(), false, stem_count.unwrap_or(4))
}
#[tauri::command]
fn start_youtube_separation(url: String, stem_count: Option<usize>, app: tauri::AppHandle, state: State<Arc<AppState>>) -> Result<View, String> {
    jobs::runtime(&state.resources)?;
    let mut control = state.jobs.control.lock().unwrap();
    control.ready()?;
    if state.jobs.shutting_down.load(Ordering::SeqCst) { return Err("앱을 종료하고 있습니다.".into()); }
    if !control.snapshot(state.jobs.cancel.load(Ordering::SeqCst)).can_add { return Err("현재 파일 작업이나 취소가 끝난 뒤 추가하세요.".into()); }
    let mut next = control.queue.clone(); next.append_with_stems(&url, stem_count.unwrap_or(4))?; next.save(&state.root)?; control.queue = next;
    let result = start_queued(&app, state.inner(), &mut control);
    let snapshot = control.snapshot(state.jobs.cancel.load(Ordering::SeqCst)); drop(control);
    let _ = app.emit("youtube-queue-changed", snapshot); result?; Ok(view(&state))
}
enum QueueEdit { Remove(String), Retry(String), Resume }
fn edit_youtube_queue(app: tauri::AppHandle, state: &Arc<AppState>, edit: QueueEdit) -> Result<View, String> {
    let mut control = state.jobs.control.lock().unwrap(); control.ready()?;
    if state.jobs.shutting_down.load(Ordering::SeqCst) { return Err("앱을 종료하고 있습니다.".into()); }
    let mut next = control.queue.clone();
    let mut removed_video = None;
    let remove = matches!(&edit, QueueEdit::Remove(_));
    if !remove && !control.snapshot(state.jobs.cancel.load(Ordering::SeqCst)).can_add {
        return Err("현재 파일 작업이나 취소가 끝난 뒤 다시 시도하세요.".into());
    }
    match edit {
        QueueEdit::Remove(id) => {
            removed_video = next.items.iter().find(|i| i.id == id && !matches!(i.state, QueueState::Running | QueueState::Complete))
                .and_then(|i| separation::youtube_id(&i.url).ok());
            next.remove(&id);
        }
        QueueEdit::Retry(id) => { next.retry(&id); }
        QueueEdit::Resume => {
            if control.mode.is_some() { return Err("현재 작업이 끝난 뒤 재개하세요.".into()); }
            next.paused = false;
        }
    }
    if !remove { jobs::runtime(&state.resources)?; }
    next.save(&state.root)?; control.queue = next;
    if let Some(video) = removed_video { if !control.queue.retains_video(&video) { jobs::remove_download_cache(&state.root, &video); } }
    let result = if remove { Ok(()) } else { start_queued(&app, state, &mut control) };
    let snapshot = control.snapshot(state.jobs.cancel.load(Ordering::SeqCst)); drop(control);
    let _ = app.emit("youtube-queue-changed", snapshot); result?; Ok(view(state))
}
#[tauri::command]
fn remove_queued_youtube(id: String, app: tauri::AppHandle, state: State<Arc<AppState>>) -> Result<View, String> {
    edit_youtube_queue(app, state.inner(), QueueEdit::Remove(id))
}
#[tauri::command]
fn retry_queued_youtube(id: String, app: tauri::AppHandle, state: State<Arc<AppState>>) -> Result<View, String> {
    edit_youtube_queue(app, state.inner(), QueueEdit::Retry(id))
}
#[tauri::command]
fn resume_youtube_queue(app: tauri::AppHandle, state: State<Arc<AppState>>) -> Result<View, String> {
    edit_youtube_queue(app, state.inner(), QueueEdit::Resume)
}
fn stop_jobs(app: &tauri::AppHandle, state: &AppState, closing: bool) -> Result<(), String> {
    let mut control = state.jobs.control.lock().unwrap();
    control.closing |= closing;
    control.queue.paused = true;
    // Stop the process even if saving metadata fails.
    let result = if control.error.is_none() { control.queue.save(&state.root) } else { Ok(()) };
    state.jobs.stop();
    let snapshot = control.snapshot(true); drop(control);
    let _ = app.emit("youtube-queue-changed", snapshot); result
}
#[tauri::command]
fn cancel_job(app: tauri::AppHandle, state: State<Arc<AppState>>) -> Result<(), String> { stop_jobs(&app, &state, false) }
#[tauri::command]
fn rename_track(id: String, title: String, state: State<Arc<AppState>>) -> Result<View, String> {
    let title = title.trim();
    if title.is_empty() { return Err("곡명을 입력하세요.".into()); }
    let mut library = state.library.lock().unwrap();
    let index = library.tracks.iter().position(|t| t.id == id).ok_or("곡이 없습니다.")?;
    library.tracks[index].title = title.to_string();
    library::save(&state.root, &library)?;
    drop(library);
    Ok(view(&state))
}
#[tauri::command]
fn delete_track(id: String, state: State<Arc<AppState>>) -> Result<View, String> {
    uuid::Uuid::parse_str(&id).map_err(|_| "잘못된 곡 ID입니다.")?;
    let mut library = state.library.lock().unwrap();
    let index = library.tracks.iter().position(|t| t.id == id).ok_or("곡이 없습니다.")?;
    library.tracks.remove(index);
    if library.selected_id.as_deref() == Some(&id) {
        let mut audio = state.audio.lock().unwrap();
        audio.pause();
        library.selected_id = library.tracks.first().map(|t| t.id.clone());
        if let Some(first_track) = library.tracks.first() {
            if audio.load(&library::paths(&state.root, first_track)).is_ok() {
                apply_settings(&mut audio, &first_track.settings);
            }
        }
    }
    library::save(&state.root, &library)?;
    let folder = state.root.join(&id);
    if folder.is_dir() {
        let _ = fs::remove_dir_all(folder);
    }
    drop(library);
    Ok(view(&state))
}
#[tauri::command]
async fn pick_cover(state: State<'_, Arc<AppState>>) -> Result<View, String> {
    let state = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let Some(path) = rfd::FileDialog::new().set_title("커버 선택").add_filter("이미지", &["png", "jpg", "jpeg"]).pick_file() else { return Ok(view(&state)); };
        if fs::metadata(&path).map_err(|e| e.to_string())?.len() > 10 * 1024 * 1024 { return Err("커버는 10MB 이하로 선택하세요.".into()); }
        let mut library = state.library.lock().unwrap();
        let id = library.selected_id.clone().ok_or("곡을 선택하세요.")?;
        let index = library.tracks.iter().position(|t| t.id == id).unwrap();
        let ext = path.extension().unwrap().to_string_lossy().to_ascii_lowercase();
        if !["png", "jpg", "jpeg"].contains(&ext.as_str()) { return Err("지원하지 않는 커버 형식입니다.".into()); }
        let relative = format!("{id}/cover-{}.{}", uuid::Uuid::new_v4(), ext);
        let destination = state.root.join(&relative);
        fs::copy(&path, &destination).map_err(|e| e.to_string())?;
        let old = library.tracks[index].cover.replace(relative);
        if let Err(error) = library::save(&state.root, &library) { library.tracks[index].cover = old; let _ = fs::remove_file(destination); return Err(error); }
        if let Some(old) = old { let _ = fs::remove_file(state.root.join(old)); }
        drop(library); Ok(view(&state))
    }).await.map_err(|e| e.to_string())?
}
fn main() {
    if separation::worker_entry() { return; }
    let context = tauri::generate_context!();
    #[cfg(debug_assertions)] let context = {
        let mut context = context;
        if let Some(directory) = std::env::var_os("BANDMIXER_TEST_DATA_DIR") {
            context.config_mut().app.app_directories_override = Some(tauri::utils::config::AppDirectoriesOverride::Root(PathBuf::from(directory)));
            context.config_mut().identifier = "app.bandmixer.mk2.validation".into();
        }
        context
    };
    let app = tauri::Builder::default().plugin(tauri_plugin_single_instance::init(|app, _, _| {
        if let Some(window) = app.get_webview_window("main") { let _ = window.show(); let _ = window.set_focus(); }
    })).setup(|app| {
        let app_data = app.path().app_data_dir()?;
        let root = library::make_root(app_data.clone())?;
        app.asset_protocol_scope().allow_directory(&root, true)?;
        let job_root = app_data.join("jobs");
        let library = library::read(&root)?;
        // No worker exists during setup. Recover only app-owned unfinished work.
        let _ = fs::remove_dir_all(&job_root);
        for entry in fs::read_dir(&root).map_err(|e| e.to_string())?.flatten() {
            let name = entry.file_name();
            if name.to_str().and_then(|n| n.strip_prefix(".pending-")).is_some_and(|id| uuid::Uuid::parse_str(id).is_ok()) {
                let _ = fs::remove_dir_all(entry.path());
            }
        }
        let mut audio = audio::Audio::new()?;
        audio.master_volume(library.master_volume);
        if let Some(track) = library.tracks.iter().find(|t| Some(&t.id) == library.selected_id.as_ref()) {
            // A missing external device or damaged track must not prevent the library window opening.
            if audio.load(&library::paths(&root, track)).is_ok() { apply_settings(&mut audio, &track.settings); }
        }
        let resources = app.path().resource_dir()?;
        #[cfg(debug_assertions)] let resources = { let development = PathBuf::from(env!("CARGO_MANIFEST_DIR")); if development.join("resources/models/htdemucs_core_fp32.onnx").exists() { development } else { resources } };
        let jobs = Arc::new(Jobs::default());
        match YouTubeQueue::load(&root, &library.tracks.iter().map(|t| t.id.clone()).collect()) {
            Ok(queue) => jobs.control.lock().unwrap().queue = queue,
            Err(error) => { jobs.control.lock().unwrap().error = Some(error.clone()); jobs.publish(app.handle(), "failed", error, None, false); }
        }
        app.manage(Arc::new(AppState { root, job_root, resources, library: Mutex::new(library), audio: Mutex::new(audio), jobs }));
        Ok(())
    }).invoke_handler(tauri::generate_handler![library_view, select_track, open_track_folder, set_settings, preview_master_volume, preview_stem_gain, set_master_volume, playback_state, play, pause, seek, pick_audio, start_separation, start_youtube_separation, remove_queued_youtube, retry_queued_youtube, resume_youtube_queue, cancel_job, rename_track, delete_track, pick_cover])
        .build(context).expect("BandMixer 초기화 실패");
    app.run(|app, event| {
        if let tauri::RunEvent::ExitRequested { api, .. } = event {
            api.prevent_exit();
            let state = app.state::<Arc<AppState>>().inner().clone();
            if state.jobs.shutting_down.swap(true, Ordering::SeqCst) { return; }
            let app = app.clone();
            // WebView dispatch needs the UI thread. Keep pumping it while the
            // runner saves its paused queue and drains its final notifications.
            std::thread::spawn(move || {
                let _ = stop_jobs(&app, &state, true);
                state.jobs.join(); state.audio.lock().unwrap().pause(); app.exit(0);
            });
        }
    });
}
