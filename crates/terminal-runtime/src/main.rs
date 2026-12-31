mod core;
#[cfg(any(unix, windows))]
mod http;
#[cfg(any(unix, windows))]
mod input;
#[cfg(any(unix, windows))]
mod journal;
#[cfg(any(unix, windows))]
mod platform;
#[cfg(any(unix, windows))]
mod runtime;
mod screen;
mod ssh_askpass;
#[cfg(windows)]
mod windows;

fn main() {
    let args: Vec<_> = std::env::args_os().collect();
    if std::env::var_os("VIFFR_SSH_ASKPASS").is_some() {
        // Never enter terminal ownership or launcher dispatch for an SSH prompt.
        std::process::exit(if ssh_askpass::run(&args).is_ok() {
            0
        } else {
            1
        });
    }
    #[cfg(windows)]
    match windows::forward_launcher(&args) {
        Ok(Some(code)) => std::process::exit(code),
        Ok(None) => (),
        Err(error) => {
            eprintln!("viffr: {error:#}");
            std::process::exit(1);
        }
    }
    if args.len() == 2 && args[1] == "--describe" {
        println!(
            "{}",
            serde_json::json!({ "engine": "rust", "version": env!("CARGO_PKG_VERSION"), "protocol": 1, "configVersion": 1,
            "staticCrt": cfg!(target_feature = "crt-static"),
            "capabilities": { "sshAskpass": true, "persistentPty": cfg!(any(unix, windows)), "monitoring": cfg!(any(unix, windows)), "windowsHosting": cfg!(windows) } })
        );
        return;
    }
    #[cfg(any(unix, windows))]
    {
        if let Err(error) = run(&args) {
            eprintln!("viffr-runtime: {error:#}");
            std::process::exit(1);
        }
    }
    #[cfg(not(any(unix, windows)))]
    {
        eprintln!("Native hosting requires private IPC and verified process containment on this platform; connect to a supported host.");
        std::process::exit(1);
    }
}

#[cfg(any(unix, windows))]
fn run(args: &[std::ffi::OsString]) -> anyhow::Result<()> {
    use anyhow::ensure;
    use std::path::Path;
    #[cfg(windows)]
    if args.len() == 3 {
        let path = Path::new(&args[2]);
        match args[1].to_str() {
            Some("--ensure-private-directory") => return windows::ensure_directory(path),
            Some("--validate-private-directory") => return windows::validate_private(path, true),
            Some("--validate-private-file") => return windows::validate_private(path, false),
            Some("--create-private-file") => {
                use std::io::{Read, Write};
                let mut bytes = Vec::new();
                std::io::stdin().take(65537).read_to_end(&mut bytes)?;
                ensure!(bytes.len() <= 65536, "Private file input too large");
                let mut file = windows::private_file(path, true)?;
                file.write_all(&bytes)?;
                file.sync_all()?;
                return Ok(());
            }
            Some("--cleanup-runtime") | Some("--check-cleanup-runtime") => {
                let config = runtime::Config::read(path)?;
                let started = config.directory.join("started.json");
                if started.try_exists()? {
                    windows::validate_private(&started, false)?;
                    let value: serde_json::Value =
                        serde_json::from_slice(&std::fs::read(&started)?)?;
                    ensure!(
                        value["version"] == 1
                            && value["runtimeId"] == config.runtime_id
                            && value["engine"] == "rust"
                            && value["windowsJob"] == windows::job_identity(&config.token),
                        "Runtime containment identity changed; files were preserved"
                    );
                }
                let execute = args[1] == "--cleanup-runtime";
                if execute {
                    use std::io::Write;
                    let mut marker = windows::private_file(
                        &config.directory.join("cleanup-started.json"),
                        false,
                    )?;
                    marker.write_all(b"{\"version\":1}")?;
                    marker.sync_all()?;
                }
                return windows::cleanup(&config.token, execute);
            }
            _ => (),
        }
    }
    ensure!(
        args.len() == 3 && args[1] == "--config",
        "Usage: viffr-runtime --config /absolute/runtime/config.json | --describe"
    );
    let config = runtime::Config::read(Path::new(&args[2]))?;
    // Bind first, never unlink someone else's endpoint. Duplicate launches leave live work alone.
    let listener = platform::Listener::bind(&config.directory)?;
    #[cfg(windows)]
    let _containment = windows::ProcessOwner::create(&config.token)?;
    let result = serve(config, listener);
    #[cfg(windows)]
    if let Err(error) = &result {
        // Closing a job containing this process can terminate us with code 0.
        // Report failure and choose its exit code before the owning handle drops.
        eprintln!("viffr-runtime: {error:#}");
        std::process::exit(1);
    }
    result
}

#[cfg(any(unix, windows))]
fn serve(config: runtime::Config, mut listener: platform::Listener) -> anyhow::Result<()> {
    #[cfg(windows)]
    use anyhow::ensure;
    use std::{
        sync::{
            atomic::{AtomicBool, Ordering},
            mpsc, Arc, Mutex,
        },
        time::{Duration, Instant},
    };
    #[cfg(windows)]
    ensure!(
        !config.directory.join("cleanup-started.json").try_exists()?,
        "Runtime cleanup has started; refusing to launch"
    );
    let token = Arc::new(config.token.clone());
    let owner = runtime::Runtime::start(config)?;
    let shutdown = Arc::new(AtomicBool::new(false));
    #[cfg(unix)]
    signal_hook::flag::register(signal_hook::consts::SIGTERM, shutdown.clone())?;
    #[cfg(unix)]
    signal_hook::flag::register(signal_hook::consts::SIGINT, shutdown.clone())?;
    let (sender, receiver) = mpsc::sync_channel(32);
    let receiver = Arc::new(Mutex::new(receiver));
    for _ in 0..4 {
        let receiver = receiver.clone();
        let owner = owner.clone();
        let token = token.clone();
        std::thread::spawn(move || loop {
            let request = receiver.lock().unwrap().recv();
            match request {
                Ok(stream) => http::serve(stream, &token, |request| owner.request(request)),
                Err(_) => break,
            }
        });
    }
    let mut checkpoint = Instant::now();
    while !shutdown.load(Ordering::Relaxed) {
        match listener.accept() {
            Ok(stream) => {
                let _ = sender.try_send(stream);
            } // Overloaded clients reconnect; PTY output is independent.
            Err(error) if error.kind() == std::io::ErrorKind::WouldBlock => {
                std::thread::sleep(Duration::from_millis(5))
            }
            Err(error) if error.kind() == std::io::ErrorKind::Interrupted => (),
            Err(error) => return Err(error.into()),
        }
        owner.poll_exit();
        if checkpoint.elapsed() >= Duration::from_secs(2) {
            owner.checkpoint();
            checkpoint = Instant::now();
        }
    }
    owner.stop()?;
    for _ in 0..20 {
        owner.poll_exit();
        std::thread::sleep(Duration::from_millis(10));
    }
    owner.checkpoint();
    if !owner.flush_history() {
        eprintln!("Final terminal history checkpoint could not be confirmed");
    }
    listener.close()?;
    Ok(())
}
