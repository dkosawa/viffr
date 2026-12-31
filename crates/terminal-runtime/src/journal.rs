//! Bounded asynchronous history. Storage failure never kills or stalls a PTY.
use crate::platform;
use serde_json::Value;
use std::{
    fs,
    io::Write,
    path::PathBuf,
    sync::{
        atomic::{AtomicUsize, Ordering},
        mpsc::{self, SyncSender},
        Arc, Mutex,
    },
    time::Duration,
};

const QUEUE_BYTES: usize = 4 * 1024 * 1024;
pub struct Journal {
    sender: SyncSender<Message>,
    queued: Arc<AtomicUsize>,
    pub error: Arc<Mutex<Option<String>>>,
}
enum Message {
    Event(Vec<u8>),
    Checkpoint(Vec<u8>),
    Flush(SyncSender<bool>),
}
impl Message {
    fn bytes(&self) -> usize {
        match self {
            Self::Event(b) | Self::Checkpoint(b) => b.len(),
            Self::Flush(_) => 0,
        }
    }
}
struct RotatingLog {
    path: PathBuf,
    file: Option<fs::File>,
    length: usize,
    limit: usize,
}
impl RotatingLog {
    fn append(&mut self, bytes: &[u8]) -> anyhow::Result<()> {
        if self.length + bytes.len() > self.limit {
            self.file.take();
            fs::rename(
                &self.path,
                self.path.with_file_name("events.previous.jsonl"),
            )?;
            self.length = 0;
        }
        if self.file.is_none() {
            self.file = Some(platform::private_file(&self.path, false)?);
        }
        // Count attempted bytes too: a partial disk-full write must not undercount retention.
        self.length += bytes.len();
        self.file.as_mut().unwrap().write_all(bytes)?;
        Ok(())
    }
}
impl Journal {
    pub fn new(directory: PathBuf) -> Self {
        let (sender, receiver) = mpsc::sync_channel::<Message>(256);
        let error = Arc::new(Mutex::new(None));
        let failure = error.clone();
        let queued = Arc::new(AtomicUsize::new(0));
        let pending = queued.clone();
        std::thread::spawn(move || {
            let mut log = RotatingLog {
                path: directory.join("events.jsonl"),
                file: None,
                length: 0,
                limit: 8 * 1024 * 1024,
            };
            for message in receiver {
                let size = message.bytes();
                let result = match message {
                    Message::Checkpoint(bytes) => {
                        platform::atomic_json(&directory.join("state.json"), &bytes)
                    }
                    Message::Event(bytes) => log.append(&bytes),
                    Message::Flush(reply) => {
                        let result = log
                            .file
                            .as_ref()
                            .map_or(Ok(()), |file| file.sync_all())
                            .map_err(anyhow::Error::from);
                        let _ = reply.send(result.is_ok() && failure.lock().unwrap().is_none());
                        result
                    }
                };
                if let Err(e) = result {
                    *failure.lock().unwrap() =
                        Some(format!("Terminal history storage degraded: {e}"));
                }
                pending.fetch_sub(size, Ordering::Relaxed);
            }
        });
        Self {
            sender,
            queued,
            error,
        }
    }
    fn send(&self, message: Message) {
        let size = message.bytes();
        let reserved = loop {
            let current = self.queued.load(Ordering::Relaxed);
            let Some(next) = current
                .checked_add(size)
                .filter(|next| *next <= QUEUE_BYTES)
            else {
                break false;
            };
            if self
                .queued
                .compare_exchange_weak(current, next, Ordering::Relaxed, Ordering::Relaxed)
                .is_ok()
            {
                break true;
            }
        };
        if !reserved || self.sender.try_send(message).is_err() {
            if reserved {
                self.queued.fetch_sub(size, Ordering::Relaxed);
            }
            *self.error.lock().unwrap() = Some(
                "Terminal history storage fell behind; some records/checkpoints were dropped"
                    .into(),
            );
        }
    }
    pub fn event(&self, value: Value) {
        let mut bytes = serde_json::to_vec(&value).expect("JSON values serialize");
        bytes.push(b'\n');
        self.send(Message::Event(bytes));
    }
    pub fn checkpoint(&self, value: Value) {
        self.send(Message::Checkpoint(
            serde_json::to_vec(&value).expect("JSON values serialize"),
        ));
    }
    pub fn flush(&self, timeout: Duration) -> bool {
        let (sender, receiver) = mpsc::sync_channel(1);
        self.sender.try_send(Message::Flush(sender)).is_ok()
            && receiver.recv_timeout(timeout).unwrap_or(false)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    fn temporary() -> PathBuf {
        static NEXT: AtomicUsize = AtomicUsize::new(0);
        let path = std::env::temp_dir().join(format!(
            "vfr-journal-{}-{}",
            std::process::id(),
            NEXT.fetch_add(1, Ordering::Relaxed)
        ));
        #[cfg(unix)]
        fs::create_dir(&path).unwrap();
        #[cfg(windows)]
        crate::windows::ensure_directory(&path).unwrap();
        path
    }
    #[test]
    fn rotation_bounds_disk_and_keeps_the_previous_segment() {
        let directory = temporary();
        let mut log = RotatingLog {
            path: directory.join("events.jsonl"),
            file: None,
            length: 0,
            limit: 8,
        };
        log.append(b"first\n").unwrap();
        log.append(b"second\n").unwrap();
        assert_eq!(
            fs::read(directory.join("events.previous.jsonl")).unwrap(),
            b"first\n"
        );
        assert_eq!(
            fs::read(directory.join("events.jsonl")).unwrap(),
            b"second\n"
        );
        drop(log);
        fs::remove_dir_all(directory).unwrap();
    }
    #[test]
    fn checkpoint_is_complete_and_storage_failure_is_reported() {
        let directory = temporary();
        let journal = Journal::new(directory.clone());
        journal.event(serde_json::json!({"sequence":1,"data":"hello"}));
        journal.checkpoint(serde_json::json!({"sequence":1,"snapshot":"hello"}));
        assert!(journal.flush(Duration::from_secs(3)));
        let saved: Value =
            serde_json::from_slice(&fs::read(directory.join("state.json")).unwrap()).unwrap();
        assert_eq!(saved["sequence"], 1);
        let broken = Journal::new(directory.join("does-not-exist"));
        broken.event(serde_json::json!({"data":"still alive"}));
        assert!(!broken.flush(Duration::from_secs(3)));
        assert!(broken.error.lock().unwrap().is_some());
        drop(journal);
        drop(broken);
        fs::remove_dir_all(directory).unwrap();
    }
}
