//! A single bounded writer keeps terminal-query responses off the output-draining thread.
use crate::platform;
use anyhow::{anyhow, Result};
use std::{
    io::Write,
    sync::mpsc::{self, SyncSender},
    time::Duration,
};

struct WriteRequest {
    bytes: Vec<u8>,
    reply: Option<SyncSender<Result<(), String>>>,
}
pub struct Input {
    sender: SyncSender<WriteRequest>,
}
impl Input {
    pub fn new(mut writer: Box<dyn Write + Send>) -> Self {
        let (sender, receiver) = mpsc::sync_channel::<WriteRequest>(16);
        std::thread::spawn(move || {
            for request in receiver {
                let result = platform::write_bounded(writer.as_mut(), &request.bytes)
                    .map_err(|e| e.to_string());
                if let Some(reply) = request.reply {
                    let _ = reply.send(result);
                }
            }
        });
        Self { sender }
    }
    pub fn write(&self, bytes: Vec<u8>) -> Result<()> {
        let (reply, receiver) = mpsc::sync_channel(1);
        self.sender
            .try_send(WriteRequest {
                bytes,
                reply: Some(reply),
            })
            .map_err(|_| anyhow!("Terminal input queue is full or unavailable"))?;
        receiver
            .recv_timeout(Duration::from_millis(2500))
            .map_err(|_| {
                anyhow!("Input delivery uncertain; inspect output before submitting again")
            })?
            .map_err(|e| {
                anyhow!("Input delivery uncertain; inspect output before submitting again: {e}")
            })
    }
    pub fn reply(&self, bytes: Vec<u8>) -> Result<()> {
        self.sender
            .try_send(WriteRequest { bytes, reply: None })
            .map_err(|_| anyhow!("Terminal query response queue is full or unavailable"))
    }
}
