use serde::{Deserialize, Serialize};
use std::{collections::HashSet, fs, path::Path};

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum QueueState { Waiting, Running, Complete, Failed, Cancelled }

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct QueueItem {
    #[serde(default = "crate::library::default_stem_count")] pub stem_count: usize,
    pub id: String, pub url: String, pub title: String, pub state: QueueState, pub detail: String,
}

#[derive(Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct YouTubeQueue { pub items: Vec<QueueItem>, pub paused: bool }

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct QueueSnapshot {
    #[serde(flatten)] pub queue: YouTubeQueue,
    pub can_add: bool, pub error: Option<String>,
}

#[derive(Clone, Copy, PartialEq, Eq)]
pub enum JobMode { File, YouTube }

#[derive(Default)]
pub struct QueueControl {
    pub queue: YouTubeQueue, pub mode: Option<JobMode>, pub closing: bool, pub error: Option<String>,
}
impl QueueControl {
    pub fn snapshot(&self, cancelling: bool) -> QueueSnapshot {
        QueueSnapshot { queue: self.queue.clone(), can_add: self.error.is_none() && !self.closing && self.mode != Some(JobMode::File)
            && (!cancelling || self.mode.is_none()), error: self.error.clone() }
    }
    pub fn ready(&self) -> Result<(), String> {
        if self.closing { return Err("앱을 종료하고 있습니다.".into()); }
        if let Some(error) = &self.error { return Err(error.clone()); }
        Ok(())
    }
}

impl YouTubeQueue {
    pub fn waiting(&self) -> bool { self.items.iter().any(|i| i.state == QueueState::Waiting) }
    pub fn has_failures(&self) -> bool { self.items.iter().any(|i| matches!(i.state, QueueState::Failed | QueueState::Cancelled)) }
    #[cfg(test)]
    pub fn append(&mut self, text: &str) -> Result<(), String> {
        self.append_with_stems(text, 4)
    }
    pub fn append_with_stems(&mut self, text: &str, stem_count: usize) -> Result<(), String> {
        crate::library::validate_stem_count(stem_count)?;
        // Validate the entire submission before mutating the queue.
        let entries = text.lines().map(str::trim).filter(|s| !s.is_empty()).map(|url| {
            let id = crate::separation::youtube_id(url)?;
            Ok(QueueItem { stem_count, id: uuid::Uuid::new_v4().to_string(), url: format!("https://www.youtube.com/watch?v={id}"),
                title: format!("YouTube {id}"), state: QueueState::Waiting, detail: String::new() })
        }).collect::<Result<Vec<_>, String>>()?;
        if entries.is_empty() { return Err("유튜브 링크를 입력하세요.".into()); }
        if !self.waiting() && !self.items.iter().any(|i| i.state == QueueState::Running) {
            self.items.retain(|i| i.state != QueueState::Complete); self.paused = false;
        }
        self.items.extend(entries); Ok(())
    }
    pub fn take_next(&mut self) -> Option<QueueItem> {
        if self.paused || self.items.iter().any(|i| i.state == QueueState::Running) { return None; }
        let item = self.items.iter_mut().find(|i| i.state == QueueState::Waiting)?;
        item.state = QueueState::Running; Some(item.clone())
    }
    pub fn finish(&mut self, id: &str, state: QueueState, title: Option<String>, detail: String) {
        if !matches!(state, QueueState::Complete | QueueState::Failed | QueueState::Cancelled) { return; }
        if let Some(item) = self.items.iter_mut().find(|i| i.id == id && i.state == QueueState::Running) {
            item.state = state; item.detail = detail; if let Some(title) = title { item.title = title; }
        }
    }
    pub fn remove(&mut self, id: &str) {
        self.items.retain(|i| i.id != id || matches!(i.state, QueueState::Running | QueueState::Complete));
    }
    pub fn retry(&mut self, id: &str) -> bool {
        let Some(index) = self.items.iter().position(|i| i.id == id && matches!(i.state, QueueState::Failed | QueueState::Cancelled)) else { return false; };
        let mut item = self.items.remove(index); item.state = QueueState::Waiting; item.detail.clear();
        self.items.insert(0, item); self.paused = false; true
    }
    pub fn retains_video(&self, video: &str) -> bool {
        self.items.iter().any(|i| i.state != QueueState::Complete && crate::separation::youtube_id(&i.url).is_ok_and(|id| id == video))
    }
    pub fn save(&self, root: &Path) -> Result<(), String> {
        let path = root.join("youtube-queue.json");
        let temporary = root.join("youtube-queue.json.tmp");
        fs::write(&temporary, serde_json::to_vec_pretty(self).map_err(|e| e.to_string())?).map_err(|e| format!("대기열 저장 실패: {e}"))?;
        fs::rename(temporary, path).map_err(|e| format!("대기열 저장 실패: {e}"))
    }
    pub fn load(root: &Path, completed: &HashSet<String>) -> Result<Self, String> {
        let path = root.join("youtube-queue.json");
        if !path.exists() { return Ok(Self::default()); }
        let mut queue: Self = serde_json::from_slice(&fs::read(path).map_err(|e| e.to_string())?)
            .map_err(|e| format!("대기열을 읽지 못했습니다. 원본 파일을 보존했습니다: {e}"))?;
        let mut seen = HashSet::new();
        for item in &queue.items {
            crate::library::validate_stem_count(item.stem_count)?;
            if uuid::Uuid::parse_str(&item.id).is_err() || crate::separation::youtube_id(&item.url).is_err() || !seen.insert(&item.id) {
                return Err("대기열 항목이 올바르지 않습니다. 원본 파일을 보존했습니다.".into());
            }
        }
        queue.items.retain(|i| i.state != QueueState::Complete && !completed.contains(&i.id));
        for item in &mut queue.items {
            if item.state == QueueState::Running { item.state = QueueState::Cancelled; item.detail = "이전 작업이 중단됐습니다.".into(); }
        }
        queue.paused = true; Ok(queue)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test] fn mixed_stems_keep_enqueue_choice() {
        let mut queue = YouTubeQueue::default();
        queue.append_with_stems("https://youtu.be/abcdefghijk", 6).unwrap();
        queue.append_with_stems("https://youtu.be/12345678901", 4).unwrap();
        let six = queue.take_next().unwrap(); assert_eq!(six.stem_count, 6);
        queue.finish(&six.id, QueueState::Failed, None, String::new()); queue.retry(&six.id);
        assert_eq!(queue.take_next().unwrap().stem_count, 6); assert_eq!(queue.items[1].stem_count, 4);
        assert!(queue.append_with_stems("https://youtu.be/ABCDEFGHIJK", 5).is_err());
    }
    #[test]
    fn fifo_append_failure_cancel_retry_and_stale_completion() {
        let mut q = YouTubeQueue::default();
        q.append("https://youtu.be/abcdefghijk\nhttps://youtu.be/12345678901").unwrap();
        let first = q.take_next().unwrap(); assert!(q.take_next().is_none());
        q.remove(&first.id); assert_eq!(q.items.len(), 2);
        q.append("https://youtu.be/ABCDEFGHIJK").unwrap();
        q.finish(&first.id, QueueState::Failed, None, "failed".into());
        q.finish(&first.id, QueueState::Complete, None, "late".into());
        assert_eq!(q.items[0].state, QueueState::Failed);
        let second = q.take_next().unwrap(); assert!(second.url.ends_with("12345678901"));
        q.paused = true; q.finish(&second.id, QueueState::Cancelled, None, "cancelled".into());
        assert!(q.waiting()); assert!(q.take_next().is_none());
        assert!(q.retry(&first.id)); assert_eq!(q.take_next().unwrap().id, first.id);
        q.finish(&first.id, QueueState::Complete, Some("title".into()), String::new());
        assert!(!q.retains_video("abcdefghijk")); assert!(q.retains_video("12345678901"));
        q.remove(&second.id); assert_eq!(q.take_next().unwrap().url, "https://www.youtube.com/watch?v=ABCDEFGHIJK");
        let before = q.items.len();
        assert!(q.append("https://youtu.be/abcdefghijk\nhttps://example.com/x").is_err());
        assert_eq!(q.items.len(), before); assert!(q.append(" \n").is_err());
    }
    #[test]
    fn restore_keeps_waiting_pauses_and_excludes_registered_ids() {
        let root = std::env::temp_dir().join(format!("bandmixer-queue-{}", uuid::Uuid::new_v4()));
        fs::create_dir_all(&root).unwrap();
        let mut q = YouTubeQueue::default();
        q.append("https://youtu.be/abcdefghijk\nhttps://youtu.be/12345678901").unwrap();
        let first = q.take_next().unwrap(); q.save(&root).unwrap();
        let restored = YouTubeQueue::load(&root, &HashSet::new()).unwrap();
        assert!(restored.paused); assert_eq!(restored.items[0].state, QueueState::Cancelled);
        assert_eq!(restored.items[1].state, QueueState::Waiting);
        let registered = HashSet::from([first.id]);
        assert_eq!(YouTubeQueue::load(&root, &registered).unwrap().items.len(), 1);
        fs::write(root.join("youtube-queue.json"), b"broken").unwrap();
        assert!(YouTubeQueue::load(&root, &registered).is_err());
        assert_eq!(fs::read(root.join("youtube-queue.json")).unwrap(), b"broken");
        fs::remove_dir_all(root).unwrap();
    }
}
