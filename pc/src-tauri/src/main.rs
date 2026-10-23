#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]
mod audio;
mod jobs;
mod library;
mod separation;
use jobs::{JobStatus, Jobs};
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
struct View { tracks: Vec<library::Track>, selected_id: Option<String>, cover_path: Option<String>, master_volume: f32, job: JobStatus, root: String }
fn view(state: &AppState) -> View {
    let library = state.library.lock().unwrap();
    let cover_path = library.tracks.iter().find(|t| Some(&t.id) == library.selected_id.as_ref()).and_then(|t| t.cover.as_ref()).map(|p| state.root.join(p).to_string_lossy().into_owned());
    View { tracks: library.tracks.clone(), selected_id: library.selected_id.clone(), cover_path, master_volume: library.master_volume, job: state.jobs.status.lock().unwrap().clone(), root: state.root.to_string_lossy().into_owned() }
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
    for i in 0..4 { audio.gain(i, if settings.muted[i] { 0.0 } else { settings.gains[i] }); }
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
    let old = std::mem::replace(&mut library.tracks[index].settings, settings.clone());
    if let Err(error) = library::save(&state.root, &library) { library.tracks[index].settings = old; return Err(error); }
    if library.selected_id.as_ref() != Some(&id) { return Ok(()); }
    let mut audio = state.audio.lock().unwrap();
    // Gain changes must not flush the stream; tempo changes intentionally reset at the audible cursor.
    if (audio.snapshot().speed - settings.speed).abs() > 0.001 { audio.speed(settings.speed); }
    audio.looping(settings.looping);
    for i in 0..4 { audio.gain(i, if settings.muted[i] { 0.0 } else { settings.gains[i] }); }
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
    if index >= 4 { return Err("유효하지 않은 파트 번호입니다.".into()); }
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
fn start_job(app: tauri::AppHandle, state: Arc<AppState>, mode: &str, source: serde_json::Value, title: String, fourth_label: String, allow_pad: bool) -> Result<(), String> {
    jobs::runtime(&state.resources)?;
    state.jobs.reserve()?;
    state.jobs.join();
    let mode = mode.to_string();
    let thread_jobs = state.jobs.clone();
    let thread = std::thread::spawn(move || {
        let id = uuid::Uuid::new_v4().to_string();
        let pending = state.root.join(format!(".pending-{id}"));
        let destination = state.root.join(&id);
        let job_dir = state.job_root.join(&id);
        let request = job_dir.join("request.json");
        let result = (|| -> Result<(), String> {
            fs::create_dir_all(&pending).map_err(|e| e.to_string())?;
            fs::create_dir_all(&job_dir).map_err(|e| e.to_string())?;
            fs::write(&request, serde_json::to_vec(&serde_json::json!({ "mode": mode, "source": source, "output": pending, "allowPad": allow_pad, "downloadCache": state.root.join(".downloads") })).unwrap()).map_err(|e| e.to_string())?;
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
            let track = library::register(&state.root, &id, final_title, fourth_label)?;
            if (mode == "separate" || mode == "youtube") && track.stems.iter().any(Option::is_none) { return Err("네 파트 중 일부가 생성되지 않았습니다.".into()); }
            let mut library = state.library.lock().unwrap();
            if state.jobs.cancel.load(Ordering::SeqCst) { return Err("작업을 취소했습니다.".into()); }
            library.tracks.push(track);
            if let Err(error) = library::save(&state.root, &library) { library.tracks.pop(); return Err(error); }
            if mode == "youtube" {
                if let Some(id) = cache_id { jobs::remove_download_cache(&state.root, &id); }
            }
            Ok(())
        })();
        // The worker has exited: requests, logs and its cache are no longer needed.
        let _ = fs::remove_dir_all(&job_dir);
        match result {
            Ok(()) => { state.jobs.publish(&app, "completed", "곡을 라이브러리에 추가했습니다.", Some(1.0), false); let _ = app.emit("library-changed", ()); }
            Err(error) => {
                let _ = fs::remove_dir_all(&pending);
                let _ = fs::remove_dir_all(&destination);
                let stage = if state.jobs.cancel.load(Ordering::SeqCst) { "cancelled" } else { "failed" };
                state.jobs.publish(&app, stage, error, None, false);
            }
        }
    });
    *thread_jobs.thread.lock().unwrap() = Some(thread);
    Ok(())
}
#[tauri::command]
fn start_separation(path: String, app: tauri::AppHandle, state: State<Arc<AppState>>) -> Result<(), String> {
    let path = PathBuf::from(path);
    if !supported(&path) { return Err("WAV·MP3·FLAC·OGG 파일을 선택하세요.".into()); }
    let title = path.file_stem().unwrap().to_string_lossy().into_owned();
    start_job(app, state.inner().clone(), "separate", serde_json::json!(path), title, "나머지 악기".into(), false)
}
#[tauri::command]
fn start_youtube_separation(url: String, app: tauri::AppHandle, state: State<Arc<AppState>>) -> Result<(), String> {
    let trimmed = url.trim();
    if !trimmed.starts_with("http://") && !trimmed.starts_with("https://") {
        return Err("올바른 URL(http:// 또는 https://)을 입력하세요.".into());
    }
    start_job(app, state.inner().clone(), "youtube", serde_json::json!(trimmed), "유튜브 음원".into(), "나머지 악기".into(), false)
}
#[tauri::command]
fn cancel_job(state: State<Arc<AppState>>) { state.jobs.stop(); }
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
        #[cfg(debug_assertions)] let resources = { let development = PathBuf::from(env!("CARGO_MANIFEST_DIR")); if development.join("resources/runtime/python.exe").exists() { development } else { resources } };
        app.manage(Arc::new(AppState { root, job_root, resources, library: Mutex::new(library), audio: Mutex::new(audio), jobs: Arc::new(Jobs::default()) }));
        Ok(())
    }).invoke_handler(tauri::generate_handler![library_view, select_track, open_track_folder, set_settings, preview_master_volume, preview_stem_gain, set_master_volume, playback_state, play, pause, seek, pick_audio, start_separation, start_youtube_separation, cancel_job, rename_track, delete_track, pick_cover])
        .build(context).expect("BandMixer 초기화 실패");
    app.run(|app, event| {
        if matches!(event, tauri::RunEvent::ExitRequested { .. } | tauri::RunEvent::Exit) {
            let state = app.state::<Arc<AppState>>(); state.jobs.stop(); state.jobs.join(); state.audio.lock().unwrap().pause();
        }
    });
}
