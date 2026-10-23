use serde::{Deserialize, Serialize};
use std::{fs, path::{Path, PathBuf}};

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Settings { pub gains: [f32; 4], pub muted: [bool; 4], pub speed: f32, pub looping: bool, pub bpm: Option<u16> }
impl Default for Settings {
    fn default() -> Self { Self { gains: [1.0; 4], muted: [false; 4], speed: 1.0, looping: false, bpm: None } }
}
impl Settings {
    pub fn validate(&self) -> Result<(), String> {
        if self.gains.iter().any(|v| !v.is_finite() || !(0.0..=1.0).contains(v)) || !self.speed.is_finite() || !(0.5..=2.0).contains(&self.speed) || (self.speed * 20.0 - (self.speed * 20.0).round()).abs() > 0.001 || self.bpm.is_some_and(|b| !(20..=300).contains(&b)) { return Err("볼륨·속도 설정 범위가 올바르지 않습니다.".into()); }
        Ok(())
    }
}
#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Track { pub id: String, pub title: String, pub stems: [Option<String>; 4], pub fourth_label: String, pub cover: Option<String>, pub duration: f64, pub settings: Settings }
fn default_master_volume() -> f32 { 1.0 }
#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Library {
    pub tracks: Vec<Track>, pub selected_id: Option<String>,
    #[serde(default = "default_master_volume")]
    pub master_volume: f32,
}
impl Default for Library { fn default() -> Self { Self { tracks: Vec::new(), selected_id: None, master_volume: 1.0 } } }
pub fn read(root: &Path) -> Result<Library, String> {
    let path = root.join("library.json");
    if !path.exists() { return Ok(Library::default()); }
    let library: Library = serde_json::from_slice(&fs::read(path).map_err(|e| e.to_string())?).map_err(|e| format!("라이브러리를 읽지 못했습니다. 파일을 보존했습니다: {e}"))?;
    if !library.master_volume.is_finite() || !(0.0..=1.0).contains(&library.master_volume) { return Err("마스터 볼륨 범위가 올바르지 않습니다.".into()); }
    for track in &library.tracks {
        uuid::Uuid::parse_str(&track.id).map_err(|_| "잘못된 곡 ID입니다.")?;
        track.settings.validate()?;
        for relative in track.stems.iter().flatten().chain(track.cover.iter()) { safe_relative(relative)?; }
    }
    Ok(library)
}
pub fn save(root: &Path, library: &Library) -> Result<(), String> {
    let temp = root.join("library.json.tmp");
    fs::write(&temp, serde_json::to_vec_pretty(library).map_err(|e| e.to_string())?).map_err(|e| e.to_string())?;
    fs::rename(temp, root.join("library.json")).map_err(|e| e.to_string())
}
fn safe_relative(relative: &str) -> Result<(), String> {
    if Path::new(relative).components().any(|c| !matches!(c, std::path::Component::Normal(_))) { Err("라이브러리 경로가 저장 폴더를 벗어났습니다.".into()) } else { Ok(()) }
}
pub fn paths(root: &Path, track: &Track) -> [Option<String>; 4] {
    track.stems.clone().map(|p| p.map(|p| root.join(p).to_string_lossy().into_owned()))
}
pub fn register(root: &Path, id: &str, title: String, fourth_label: String) -> Result<Track, String> {
    let dir = root.join(id);
    let mut stems: [Option<String>; 4] = Default::default();
    let mut common = None;
    for (i, name) in ["vocals", "drums", "bass", "other"].iter().enumerate() {
        let (path, rel) = if dir.join(format!("{name}.mp3")).is_file() {
            (dir.join(format!("{name}.mp3")), format!("{id}/{name}.mp3"))
        } else if dir.join(format!("{name}.flac")).is_file() {
            (dir.join(format!("{name}.flac")), format!("{id}/{name}.flac"))
        } else {
            (dir.join(format!("{name}.wav")), format!("{id}/{name}.wav"))
        };
        if path.is_file() {
            let (frames, rate, channels) = crate::audio::probe(&path)?;
            if rate != 44100 || channels != 2 || common.is_some_and(|n| n != frames) { return Err("분리 결과의 길이·샘플레이트·채널이 일치하지 않습니다.".into()); }
            common = Some(frames);
            stems[i] = Some(rel);
        }
    }
    let frames = common.ok_or("완료된 파트가 없습니다.")?;
    let cover = ["png", "jpg", "jpeg"].iter().map(|ext| format!("{id}/cover.{ext}")).find(|p| root.join(p).is_file());
    Ok(Track { id: id.into(), title, stems, fourth_label, cover, duration: frames as f64 / 44100.0, settings: Settings::default() })
}
pub fn make_root(app_data: PathBuf) -> Result<PathBuf, String> {
    let config = app_data.join("library-path.txt");
    let root = match fs::read(&config) {
        Ok(bytes) => {
            if !bytes.starts_with(&[0xff, 0xfe]) || bytes.len() % 2 != 0 {
                return Err("라이브러리 경로 설정을 읽지 못했습니다. 설치 프로그램에서 저장 위치를 다시 선택하세요.".into());
            }
            let units: Vec<u16> = bytes[2..].chunks_exact(2).map(|pair| u16::from_le_bytes([pair[0], pair[1]])).collect();
            let path = String::from_utf16(&units).map_err(|_| "라이브러리 경로 설정이 올바르지 않습니다.")?;
            let path = PathBuf::from(path);
            if !path.is_absolute() { return Err("라이브러리 저장 위치는 절대 경로여야 합니다.".into()); }
            path
        }
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => app_data.join("library"),
        Err(error) => return Err(format!("라이브러리 경로 설정을 읽지 못했습니다: {error}")),
    };
    fs::create_dir_all(&root).map_err(|e| e.to_string())?;
    Ok(root)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test] fn settings_reject_nonfinite_and_invalid_steps() {
        let mut s = Settings::default(); s.speed = 0.73; assert!(s.validate().is_err());
        s.speed = 0.75; assert!(s.validate().is_ok()); s.speed = 1.75; assert!(s.validate().is_ok());
        s.speed = 2.05; assert!(s.validate().is_err()); s.gains[1] = f32::NAN; assert!(s.validate().is_err());
    }
    #[test] fn paths_cannot_escape_library() { assert!(safe_relative("../source.wav").is_err()); assert!(safe_relative("C:/source.wav").is_err()); assert!(safe_relative("abc/vocals.wav").is_ok()); }
    #[test] fn save_restore_and_replace() {
        let root = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string()); fs::create_dir_all(&root).unwrap();
        save(&root, &Library::default()).unwrap(); save(&root, &Library::default()).unwrap(); assert!(read(&root).unwrap().tracks.is_empty()); fs::remove_dir_all(root).unwrap();
    }
    #[test] fn installer_path_supports_unicode_and_preserves_existing_library() {
        let temp = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
        let app_data = temp.join("app-data"); fs::create_dir_all(&app_data).unwrap();
        let original = make_root(app_data.clone()).unwrap();
        save(&original, &Library::default()).unwrap();
        let original_bytes = fs::read(original.join("library.json")).unwrap();
        let selected = temp.join("한글 저장 폴더 🎵");
        let bytes: Vec<u8> = std::iter::once(0xfeff).chain(selected.to_str().unwrap().encode_utf16()).flat_map(u16::to_le_bytes).collect();
        fs::write(app_data.join("library-path.txt"), bytes).unwrap();
        assert_eq!(make_root(app_data.clone()).unwrap(), selected);
        save(&selected, &Library::default()).unwrap();
        assert!(read(&selected).unwrap().tracks.is_empty());
        assert_eq!(make_root(app_data).unwrap(), selected);
        assert_eq!(fs::read(original.join("library.json")).unwrap(), original_bytes);
        fs::remove_dir_all(temp).unwrap();
    }
    #[test] fn invalid_installer_path_does_not_fall_back_to_an_empty_library() {
        let temp = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string()); fs::create_dir_all(&temp).unwrap();
        for bytes in [vec![0xff, 0xfe, 0], b"broken".to_vec(), vec![0xff, 0xfe], vec![0xff, 0xfe, 0, 0xd8], vec![0xff, 0xfe, b'x', 0]] {
            fs::write(temp.join("library-path.txt"), bytes).unwrap();
            assert!(make_root(temp.clone()).is_err());
        }
        assert!(!temp.join("library").exists());
        fs::remove_dir_all(temp).unwrap();
    }
}
