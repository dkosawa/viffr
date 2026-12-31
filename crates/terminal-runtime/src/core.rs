//! Platform-independent protocol rules. No filesystem, PTY, clock or network effects.
use anyhow::{bail, ensure, Result};
use std::collections::{HashMap, VecDeque};

pub fn resource_id(value: &str) -> Result<()> {
    ensure!(
        !value.is_empty() && value.len() <= 96,
        "Invalid resource ID"
    );
    ensure!(
        value
            .bytes()
            .enumerate()
            .all(|(i, c)| c.is_ascii_alphanumeric() || (i > 0 && (c == b'_' || c == b'-'))),
        "Invalid resource ID"
    );
    Ok(())
}

pub fn dimensions(cols: u64, rows: u64) -> Result<(u16, u16)> {
    ensure!(
        (2..=400).contains(&cols) && (2..=200).contains(&rows),
        "Invalid terminal dimensions"
    );
    Ok((cols as u16, rows as u16))
}

#[derive(Default)]
pub struct Lease {
    owner: String,
    expires: u64,
}
impl Lease {
    pub fn acquire(&mut self, client: &str, now: u64) -> bool {
        if !self.owner.is_empty() && self.owner != client && now < self.expires {
            return false;
        }
        self.owner = client.into();
        self.expires = now.saturating_add(5000);
        true
    }
    pub fn owns(&self, client: &str, now: u64) -> bool {
        self.owner == client && now < self.expires
    }
    pub fn release(&mut self, client: &str) {
        if self.owner == client {
            self.owner.clear();
            self.expires = 0;
        }
    }
}

pub struct Replay {
    entries: VecDeque<(u64, String)>,
    bytes: usize,
    limit: usize,
    pub sequence: u64,
}
impl Replay {
    pub fn new(limit: usize) -> Self {
        Self {
            entries: VecDeque::new(),
            bytes: 0,
            limit,
            sequence: 0,
        }
    }
    pub fn append(&mut self, data: String) {
        self.sequence += 1;
        self.bytes += data.len();
        self.entries.push_back((self.sequence, data));
        while self.bytes > self.limit {
            self.bytes -= self.entries.pop_front().unwrap().1.len();
        }
    }
    pub fn invalidate(&mut self) {
        self.entries.clear();
        self.bytes = 0;
        self.sequence += 1;
    }
    pub fn read(&self, after: Option<u64>) -> Option<String> {
        let after = after?;
        if after > self.sequence || after < self.entries.front().map_or(self.sequence, |v| v.0 - 1)
        {
            return None;
        }
        Some(
            self.entries
                .iter()
                .filter(|v| v.0 > after)
                .map(|v| v.1.as_str())
                .collect(),
        )
    }
}

/// Preserve incomplete UTF-8 between PTY reads. Lossy decoding per read corrupts emoji.
#[derive(Default)]
pub struct Decoder {
    pending: Vec<u8>,
}
impl Decoder {
    pub fn push(&mut self, bytes: &[u8], eof: bool) -> String {
        self.pending.extend_from_slice(bytes);
        let mut output = String::new();
        let mut consumed = 0;
        while consumed < self.pending.len() {
            match std::str::from_utf8(&self.pending[consumed..]) {
                Ok(text) => {
                    output.push_str(text);
                    consumed = self.pending.len();
                }
                Err(error) => {
                    let end = consumed + error.valid_up_to();
                    output.push_str(std::str::from_utf8(&self.pending[consumed..end]).unwrap());
                    consumed = end;
                    match error.error_len() {
                        Some(n) => {
                            output.push('\u{fffd}');
                            consumed += n;
                        }
                        None if eof => {
                            output.push('\u{fffd}');
                            consumed = self.pending.len();
                        }
                        None => break,
                    }
                }
            }
        }
        self.pending.drain(..consumed);
        output
    }
}

/// Remember both successful and uncertain deliveries. Never repeat a partially written command.
#[derive(Default)]
pub struct Commands {
    entries: HashMap<String, (String, Option<String>)>,
    order: VecDeque<String>,
    bytes: usize,
}
impl Commands {
    pub fn lookup(&self, id: &str, fingerprint: &str) -> Result<bool> {
        match self.entries.get(id) {
            None => Ok(false),
            Some((previous, error)) => {
                ensure!(
                    previous == fingerprint,
                    "Command ID reused for a different action"
                );
                if let Some(error) = error {
                    bail!("{error}");
                }
                Ok(true)
            }
        }
    }
    pub fn record(&mut self, id: String, fingerprint: String, error: Option<String>) {
        if self.entries.contains_key(&id) {
            return;
        }
        self.bytes += id.len() + fingerprint.len() + error.as_ref().map_or(0, String::len);
        self.order.push_back(id.clone());
        self.entries.insert(id, (fingerprint, error));
        while self.order.len() > 2048 || self.bytes > 2 * 1024 * 1024 {
            let id = self.order.pop_front().unwrap();
            if let Some((fingerprint, error)) = self.entries.remove(&id) {
                self.bytes -= id.len() + fingerprint.len() + error.as_ref().map_or(0, String::len);
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn lease_takeover_release_and_clock() {
        let mut lease = Lease::default();
        assert!(lease.acquire("a", 0));
        assert!(!lease.acquire("b", 4999));
        lease.release("b");
        assert!(lease.owns("a", 4999));
        assert!(lease.acquire("b", 5000));
        assert!(!lease.owns("a", 5000));
        lease.release("b");
        assert!(lease.acquire("a", 5001));
    }
    #[test]
    fn replay_requires_snapshot_on_gaps_resize_and_future_cursor() {
        let mut replay = Replay::new(4);
        replay.append("abc".into());
        replay.append("def".into());
        assert_eq!(replay.read(Some(0)), None);
        assert_eq!(replay.read(Some(1)).as_deref(), Some("def"));
        assert_eq!(replay.read(Some(2)).as_deref(), Some(""));
        replay.invalidate();
        assert_eq!(replay.read(Some(2)), None);
        assert_eq!(replay.read(Some(4)), None);
        replay.append("oversized".into());
        assert_eq!(replay.read(Some(3)), None);
    }
    #[test]
    fn utf8_all_split_points_and_invalid_input() {
        let text = "hello 🦀 日本語";
        for split in 0..=text.len() {
            let mut decoder = Decoder::default();
            let result = decoder.push(&text.as_bytes()[..split], false)
                + &decoder.push(&text.as_bytes()[split..], true);
            assert_eq!(result, text);
        }
        let mut decoder = Decoder::default();
        assert_eq!(decoder.push(&[0xff, b'a', 0xf0], false), "�a");
        assert_eq!(decoder.push(&[], true), "�");
    }
    #[test]
    fn idempotency_does_not_repeat_uncertain_writes() {
        let mut ledger = Commands::default();
        ledger.record("x".into(), "write1".into(), None);
        assert!(ledger.lookup("x", "write1").unwrap());
        assert!(ledger.lookup("x", "write2").is_err());
        ledger.record(
            "y".into(),
            "write2".into(),
            Some("Input delivery uncertain".into()),
        );
        assert!(ledger
            .lookup("y", "write2")
            .unwrap_err()
            .to_string()
            .contains("uncertain"));
    }
    #[test]
    fn command_retention_is_bounded_by_bytes_as_well_as_count() {
        let mut ledger = Commands::default();
        let fingerprint = "x".repeat(65536);
        for i in 0..40 {
            ledger.record(format!("cmd-{i}"), fingerprint.clone(), None);
        }
        assert!(!ledger.lookup("cmd-0", &fingerprint).unwrap());
        assert!(ledger.lookup("cmd-39", &fingerprint).unwrap());
        assert!(ledger.bytes <= 2 * 1024 * 1024);
        let mut ledger = Commands::default();
        for i in 0..2050 {
            ledger.record(format!("cmd-{i}"), "small".into(), None);
        }
        assert!(!ledger.lookup("cmd-1", "small").unwrap());
        assert!(ledger.lookup("cmd-2", "small").unwrap());
        assert!(ledger.lookup("cmd-2049", "small").unwrap());
    }
    #[test]
    fn validation_boundaries() {
        for id in ["", "../x", "-id", "has space", "é"] {
            assert!(resource_id(id).is_err());
        }
        assert!(resource_id("a-2_3").is_ok());
        assert!(dimensions(400, 200).is_ok());
        assert!(dimensions(401, 200).is_err());
        assert!(dimensions(2, 1).is_err());
    }
}
