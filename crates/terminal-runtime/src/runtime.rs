use crate::{
    core::{dimensions, resource_id, Commands, Lease},
    http::Request,
    input::Input,
    journal::Journal,
    platform,
    screen::Screen,
};
use anyhow::{bail, ensure, Context, Result};
use portable_pty::{native_pty_system, Child, CommandBuilder, MasterPty, PtySize};
use serde::Deserialize;
use serde_json::{json, Value};
use std::{
    fs,
    io::{Read, Write},
    path::{Path, PathBuf},
    sync::{Arc, Mutex},
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Config {
    pub version: u32,
    pub runtime_id: String,
    pub token: String,
    pub directory: PathBuf,
    command: PathBuf,
    args: Vec<String>,
    cwd: PathBuf,
}
impl Config {
    pub fn read(path: &Path) -> Result<Self> {
        platform::validate_private(path, false)?;
        ensure!(
            fs::metadata(path)?.len() <= 65536,
            "Runtime config too large"
        );
        let config: Self = serde_json::from_slice(&fs::read(path)?)?;
        ensure!(
            config.version == 1,
            "Unsupported runtime configuration version"
        );
        resource_id(&config.runtime_id)?;
        ensure!(
            config.token.len() >= 32
                && config
                    .token
                    .bytes()
                    .all(|b| b.is_ascii_alphanumeric() || b == b'-'),
            "Invalid authentication token"
        );
        ensure!(
            config.command.is_absolute()
                && config.cwd.is_absolute()
                && config.directory.is_absolute(),
            "Runtime paths must be absolute"
        );
        platform::validate_private(&config.directory, true)?;
        ensure!(
            fs::canonicalize(path)? == fs::canonicalize(&config.directory)?.join("config.json"),
            "Config is outside its runtime directory"
        );
        Ok(config)
    }
}

struct State {
    screen: Screen,
    exit_code: Option<u32>,
    last_output_at: Option<u64>,
    read_error: Option<String>,
}
#[derive(Default)]
struct Control {
    lease: Lease,
    commands: Commands,
}
pub struct Runtime {
    config: Config,
    state: Mutex<State>,
    control: Mutex<Control>,
    master: Mutex<Box<dyn MasterPty + Send>>,
    input: Input,
    child: Mutex<Box<dyn Child + Send + Sync>>,
    started: Instant,
    journal: Journal,
}
fn timestamp() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as u64
}
fn string<'a>(value: &'a Value, key: &str) -> Result<&'a str> {
    value[key]
        .as_str()
        .with_context(|| format!("Missing {key}"))
}

impl Runtime {
    pub fn start(config: Config) -> Result<Arc<Self>> {
        platform::prepare_process_owner()?;
        // This marker deliberately cannot be reused, even after a crash. Reconnecting never launches a second shell.
        let mut marker = platform::private_file(&config.directory.join("started.json"), true)
            .context("This runtime has already been started; refusing to relaunch its process")?;
        let started = json!({ "version": 1, "runtimeId": config.runtime_id, "pid": std::process::id(), "engine": "rust", "engineVersion": env!("CARGO_PKG_VERSION") });
        #[cfg(windows)]
        let started = {
            let mut started = started;
            started["windowsJob"] = json!(crate::windows::job_identity(&config.token));
            started
        };
        marker.write_all(serde_json::to_string(&started)?.as_bytes())?;
        marker.sync_all()?;
        let pair = native_pty_system().openpty(PtySize {
            rows: 28,
            cols: 100,
            pixel_width: 0,
            pixel_height: 0,
        })?;
        platform::nonblocking(pair.master.as_ref())?;
        let mut command = CommandBuilder::new(&config.command);
        command.args(&config.args);
        command.cwd(&config.cwd);
        command.env("TERM", "xterm-256color");
        command.env("COLORTERM", "truecolor");
        let mut reader = pair.master.try_clone_reader()?;
        let writer = pair.master.take_writer()?;
        let child = pair.slave.spawn_command(command)?;
        drop(pair.slave);
        let journal = Journal::new(config.directory.clone());
        let runtime = Arc::new(Self {
            config,
            state: Mutex::new(State {
                screen: Screen::new(),
                exit_code: None,
                last_output_at: None,
                read_error: None,
            }),
            control: Mutex::new(Control::default()),
            master: Mutex::new(pair.master),
            input: Input::new(writer),
            child: Mutex::new(child),
            started: Instant::now(),
            journal,
        });
        let owner = runtime.clone();
        std::thread::spawn(move || {
            let mut bytes = [0; 16384];
            loop {
                let (length, eof) = match reader.read(&mut bytes) {
                    Ok(0) => (0, true),
                    Ok(n) => (n, false),
                    Err(e) if e.kind() == std::io::ErrorKind::Interrupted => continue,
                    Err(e) if e.kind() == std::io::ErrorKind::WouldBlock => {
                        std::thread::sleep(Duration::from_millis(5));
                        continue;
                    }
                    Err(e) if platform::pty_eof(&e) => (0, true), // Linux PTY EOF
                    Err(e) => {
                        owner.state.lock().unwrap().read_error =
                            Some(format!("PTY read failed: {e}"));
                        (0, true)
                    }
                };
                let replies = {
                    let mut state = owner.state.lock().unwrap();
                    let (text, replies) = state.screen.feed(&bytes[..length], eof);
                    if length > 0 {
                        state.last_output_at = Some(timestamp());
                    }
                    if !text.is_empty() {
                        owner.journal.event(json!({ "version": 1, "runtimeId": owner.config.runtime_id, "sequence": state.screen.replay.sequence, "at": timestamp(), "kind": "output", "data": text }));
                    }
                    replies
                };
                if !replies.is_empty() {
                    // Queries share the bounded writer queue; output draining never waits for a write.
                    if let Err(error) = owner.input.reply(replies) {
                        owner.state.lock().unwrap().read_error =
                            Some(format!("Terminal query response failed: {error}"));
                    }
                }
                if eof {
                    owner.checkpoint();
                    break;
                }
            }
        });
        runtime.checkpoint();
        Ok(runtime)
    }

    pub fn poll_exit(&self) {
        let mut child = self.child.lock().unwrap();
        let mut state = self.state.lock().unwrap();
        if state.exit_code.is_none() {
            match child.try_wait() {
                Ok(Some(status)) => {
                    state.exit_code = Some(status.exit_code());
                    self.journal.event(json!({ "version": 1, "runtimeId": self.config.runtime_id, "kind": "exit", "sequence": state.screen.replay.sequence, "at": timestamp(), "exitCode": status.exit_code() }));
                }
                Ok(None) => (),
                Err(error) => state.read_error = Some(format!("Child status unavailable: {error}")),
            }
        }
        // Background processes orphaned inside the terminal are reaped as they exit, not only at the end.
        let root = match (state.exit_code, child.process_id()) {
            (Some(_), _) => None,
            (None, Some(pid)) => Some(pid),
            // Without the root's PID its exit status could be consumed; wait until it is known.
            (None, None) => return,
        };
        platform::reap_adopted_children(root);
    }

    pub fn stop(&self) -> Result<()> {
        let mut child = self.child.lock().unwrap();
        // Check the owned handle before signalling, never a PID stored in a previous run.
        if child.try_wait()?.is_none() {
            child.kill()?;
        }
        Ok(())
    }

    fn status(&self, state: &State) -> Value {
        json!({ "version": 1, "runtimeId": self.config.runtime_id, "engine": "rust", "engineVersion": env!("CARGO_PKG_VERSION"),
            "state": if state.exit_code.is_some() { "exited" } else { "running" }, "exitCode": state.exit_code,
            "sequence": state.screen.replay.sequence, "screenTail": state.screen.tail(), "lastOutputAt": state.last_output_at,
            "storageError": *self.journal.error.lock().unwrap(), "readError": state.read_error })
    }
    pub fn checkpoint(&self) {
        let state = self.state.lock().unwrap();
        let (cols, rows) = state.screen.size();
        let mut value = self.status(&state);
        value["cols"] = json!(cols);
        value["rows"] = json!(rows);
        value["snapshot"] = json!(state.screen.snapshot());
        self.journal.checkpoint(value);
    }
    pub fn flush_history(&self) -> bool {
        self.journal.flush(Duration::from_secs(2))
    }

    pub fn request(&self, request: Request) -> Result<Value> {
        if request.method == "GET" && request.path == "/status" {
            return Ok(self.status(&self.state.lock().unwrap()));
        }
        if request.method == "GET" && (request.path == "/read" || request.path == "/events") {
            let control = if request.path == "/read" {
                let client = request.query("client").context("Missing client")?;
                resource_id(client)?;
                self.control
                    .lock()
                    .unwrap()
                    .lease
                    .acquire(client, self.started.elapsed().as_millis() as u64)
            } else {
                false
            }; // Monitoring never acquires user input ownership.
            let after = request.query("after").and_then(|v| v.parse().ok());
            let state = self.state.lock().unwrap();
            let (cols, rows) = state.screen.size();
            let mut value = self.status(&state);
            value["cols"] = json!(cols);
            value["rows"] = json!(rows);
            value["control"] = json!(control);
            match state.screen.replay.read(after) {
                Some(output) => value["output"] = json!(output),
                None => {
                    value["snapshot"] = json!(state.screen.snapshot());
                    value["resync"] = json!(true);
                }
            }
            return Ok(value);
        }
        ensure!(request.method == "POST", "Unknown runtime operation");
        ensure!(
            string(&request.body, "runtimeId")? == self.config.runtime_id,
            "Stale runtime instance"
        );
        let client = string(&request.body, "client")?;
        resource_id(client)?;
        let mut control = self.control.lock().unwrap();
        if request.path == "/release" {
            control.lease.release(client);
            return Ok(json!({}));
        }
        ensure!(
            control
                .lease
                .owns(client, self.started.elapsed().as_millis() as u64),
            "This terminal is controlled by another view. Close that view and wait five seconds."
        );
        let id = string(&request.body, "commandId")?;
        resource_id(id)?;
        let fingerprint = serde_json::to_string(&json!([request.path, request.body]))?;
        if control.commands.lookup(id, &fingerprint)? {
            return Ok(json!({}));
        }
        ensure!(
            self.state.lock().unwrap().exit_code.is_none(),
            "Terminal has exited"
        );
        let result = match request.path.as_str() {
            "/write" => {
                let data = string(&request.body, "data")?;
                ensure!(
                    data.encode_utf16().count() <= 16384,
                    "Invalid terminal input"
                );
                self.input.write(data.as_bytes().to_vec())
            }
            "/resize" => {
                let (cols, rows) = dimensions(
                    request.body["cols"].as_u64().context("Invalid columns")?,
                    request.body["rows"].as_u64().context("Invalid rows")?,
                )?;
                let mut state = self.state.lock().unwrap();
                self.master.lock().unwrap().resize(PtySize {
                    rows,
                    cols,
                    pixel_width: 0,
                    pixel_height: 0,
                })?;
                state.screen.resize(cols, rows);
                self.journal.event(json!({ "version": 1, "runtimeId": self.config.runtime_id, "kind": "resize", "sequence": state.screen.replay.sequence, "at": timestamp(), "cols": cols, "rows": rows }));
                Ok(())
            }
            "/stop" => self.stop(),
            _ => bail!("Unknown runtime operation"),
        };
        control.commands.record(
            id.into(),
            fingerprint,
            result.as_ref().err().map(|e| format!("{e:#}")),
        );
        result?;
        Ok(json!({}))
    }
}

#[cfg(all(test, unix))]
mod tests {
    use super::*;
    use std::os::unix::fs::PermissionsExt;
    struct Fixture {
        runtime: Arc<Runtime>,
        directory: PathBuf,
    }
    impl Drop for Fixture {
        fn drop(&mut self) {
            let _ = self.runtime.stop();
            for _ in 0..100 {
                if Arc::strong_count(&self.runtime) == 1 {
                    break;
                }
                std::thread::sleep(Duration::from_millis(10));
            }
            self.runtime.checkpoint();
            self.runtime.flush_history();
            let _ = fs::remove_dir_all(&self.directory);
        }
    }
    #[test]
    #[ignore = "Native runtime API test without network; run cargo test -- --ignored --test-threads=1"]
    fn native_runtime_detachment_input_and_replay() {
        fn wait_until(mut ready: impl FnMut() -> bool) {
            let deadline = Instant::now() + Duration::from_secs(5);
            while !ready() {
                assert!(
                    Instant::now() < deadline,
                    "Native runtime condition timed out"
                );
                std::thread::sleep(Duration::from_millis(10));
            }
        }
        let directory = std::env::temp_dir().join(format!("vfr-owner-{}", std::process::id()));
        fs::create_dir(&directory).unwrap();
        fs::set_permissions(&directory, fs::Permissions::from_mode(0o700)).unwrap();
        let runtime = Runtime::start(Config {
            version: 1,
            runtime_id: "native-test".into(),
            token: "a".repeat(32),
            directory: directory.clone(),
            command: "/bin/sh".into(),
            args: vec!["-i".into()],
            cwd: directory.clone(),
        })
        .unwrap();
        let fixture = Fixture { runtime, directory };
        let request = |method: &str, path: &str, query: Vec<(&str, &str)>, body: Value| {
            fixture.runtime.request(Request {
                method: method.into(),
                path: path.into(),
                query: query
                    .into_iter()
                    .map(|(a, b)| (a.into(), b.into()))
                    .collect(),
                body,
            })
        };
        let read = || {
            request(
                "GET",
                "/read",
                vec![("client", "human"), ("after", "-1")],
                json!({}),
            )
            .unwrap()
        };
        let command = |path: &str, id: &str, data: &str| {
            request(
                "POST",
                path,
                vec![],
                json!({"runtimeId":"native-test", "client":"human", "commandId":id, "data":data}),
            )
        };
        assert_eq!(read()["control"], true);
        let monitor = request("GET", "/events", vec![("after", "0")], json!({})).unwrap();
        assert_eq!(monitor["control"], false);
        let other = request(
            "GET",
            "/read",
            vec![("client", "ai"), ("after", "-1")],
            json!({}),
        )
        .unwrap();
        assert_eq!(other["control"], false);
        command(
            "/write",
            "delayed",
            "sleep 0.1; printf 'AFTER_%s\\n' 'DETACH'\r",
        )
        .unwrap();
        command("/release", "release", "").unwrap();
        std::thread::sleep(Duration::from_millis(350));
        wait_until(|| {
            read()["snapshot"]
                .as_str()
                .unwrap()
                .contains("AFTER_DETACH")
        });
        command("/write", "once", "printf 'ONCE\\n' >> once.txt\r").unwrap();
        command("/write", "once", "printf 'ONCE\\n' >> once.txt\r").unwrap();
        assert!(command("/write", "once", "different").is_err());
        wait_until(|| {
            fs::read_to_string(fixture.directory.join("once.txt")).is_ok_and(|s| s == "ONCE\n")
        });
        assert_eq!(
            fs::read_to_string(fixture.directory.join("once.txt")).unwrap(),
            "ONCE\n"
        );
        request("POST", "/resize", vec![], json!({"runtimeId":"native-test", "client":"human", "commandId":"resize", "cols":81, "rows":24})).unwrap();
        assert_eq!(read()["cols"], 81);
        command("/stop", "stop", "").unwrap();
        wait_until(|| {
            fixture.runtime.poll_exit();
            read()["state"] == "exited"
        });
        assert_eq!(read()["state"], "exited");
    }
}
