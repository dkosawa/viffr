//! Native policy and private RPC adapters; version-1 POSIX endpoints remain unchanged.
#[cfg(windows)]
pub use crate::windows::Stream as RpcStream;
#[cfg(windows)]
pub use crate::windows::{atomic_json, private_file, validate_private};
use anyhow::Result;
#[cfg(unix)]
use anyhow::{ensure, Context};
#[cfg(unix)]
use std::fs::{self, File, OpenOptions};
#[cfg(unix)]
pub use std::os::unix::net::UnixStream as RpcStream;
use std::{
    io::{self, Write},
    path::Path,
};

pub fn prepare_process_owner() -> Result<()> {
    #[cfg(target_os = "linux")]
    // SAFETY: prctl changes only this process's child adoption policy; no pointers are passed.
    ensure!(
        unsafe { libc::prctl(libc::PR_SET_CHILD_SUBREAPER, 1, 0, 0, 0) } == 0,
        "Cannot establish terminal child ownership"
    );
    Ok(())
}

/// The PID of an exited child that has not been reaped yet, without reaping it.
#[cfg(target_os = "linux")]
fn exited_child() -> Option<libc::pid_t> {
    // SAFETY: siginfo_t is plain data; WNOWAIT only inspects, and nothing is signalled.
    let mut info: libc::siginfo_t = unsafe { std::mem::zeroed() };
    let found = unsafe {
        libc::waitid(
            libc::P_ALL,
            0,
            &mut info,
            libc::WEXITED | libc::WNOHANG | libc::WNOWAIT,
        )
    } == 0;
    // SAFETY: waitid filled a child-status siginfo; si_pid stays 0 when no child has exited.
    let pid = unsafe { info.si_pid() };
    (found && pid > 0).then_some(pid)
}

/// Reaps exited processes adopted as subreaper while the terminal keeps running.
/// The owned root child is left for `Child::try_wait`, which reports its exit code.
pub fn reap_adopted_children(root: Option<u32>) {
    #[cfg(target_os = "linux")]
    while let Some(pid) = exited_child() {
        if root.is_some_and(|root| root == pid as u32) {
            // waitid reports one child at a time; the rest are reaped after the root's status is read.
            break;
        }
        // SAFETY: pid is this process's exited, unreaped child, so it cannot be reused before this reaps it.
        unsafe { libc::waitpid(pid, std::ptr::null_mut(), libc::WNOHANG) };
    }
    #[cfg(not(target_os = "linux"))]
    let _ = root;
}

#[cfg(unix)]
pub fn validate_private(path: &Path, directory: bool) -> Result<()> {
    use std::os::unix::fs::MetadataExt;
    let metadata = fs::symlink_metadata(path)?;
    ensure!(
        !metadata.file_type().is_symlink()
            && if directory {
                metadata.is_dir()
            } else {
                metadata.is_file()
            },
        "Expected a real private {}",
        path.display()
    );
    // SAFETY: geteuid has no arguments or memory access requirements.
    ensure!(
        metadata.uid() == unsafe { libc::geteuid() } && metadata.mode() & 0o077 == 0,
        "Runtime path must be owned by this user and private: {}",
        path.display()
    );
    Ok(())
}

#[cfg(unix)]
pub fn private_file(path: &Path, exclusive: bool) -> io::Result<File> {
    use std::os::unix::fs::OpenOptionsExt;
    OpenOptions::new()
        .write(true)
        .create(true)
        .create_new(exclusive)
        .truncate(!exclusive)
        .mode(0o600)
        .custom_flags(libc::O_NOFOLLOW | libc::O_CLOEXEC)
        .open(path)
}

#[cfg(unix)]
pub fn atomic_json(path: &Path, bytes: &[u8]) -> Result<()> {
    let temporary = path.with_extension("tmp");
    let mut file = private_file(&temporary, false)?;
    file.write_all(bytes)?;
    file.sync_all()?;
    fs::rename(&temporary, path)?;
    File::open(path.parent().context("Missing parent")?)?.sync_all()?;
    Ok(())
}

#[cfg(unix)]
pub fn nonblocking(master: &dyn portable_pty::MasterPty) -> Result<()> {
    let fd = master.as_raw_fd().context("PTY has no native descriptor")?;
    // SAFETY: the borrowed master owns this descriptor for the entire call.
    let flags = unsafe { libc::fcntl(fd, libc::F_GETFL) };
    ensure!(flags >= 0, "Cannot inspect PTY flags");
    ensure!(
        unsafe { libc::fcntl(fd, libc::F_SETFL, flags | libc::O_NONBLOCK) } >= 0,
        "Cannot make PTY nonblocking"
    );
    Ok(())
}

#[cfg(unix)]
pub fn prepare_rpc_reader(stream: &std::os::unix::net::UnixStream) -> io::Result<()> {
    // Unlike Linux, BSD accept can inherit O_NONBLOCK from the listener. Request
    // reads use SO_RCVTIMEO with an absolute deadline, which requires blocking IO.
    stream.set_nonblocking(false)
}

pub fn write_bounded(writer: &mut dyn Write, bytes: &[u8]) -> io::Result<()> {
    let deadline = std::time::Instant::now() + std::time::Duration::from_secs(2);
    let mut offset = 0;
    while offset < bytes.len() {
        if std::time::Instant::now() >= deadline {
            return Err(io::ErrorKind::TimedOut.into());
        }
        match writer.write(&bytes[offset..]) {
            Ok(0) => return Err(io::ErrorKind::WriteZero.into()),
            Ok(n) => offset += n,
            Err(error) if error.kind() == io::ErrorKind::Interrupted => (),
            Err(error) if error.kind() == io::ErrorKind::WouldBlock => {
                if std::time::Instant::now() >= deadline {
                    return Err(io::ErrorKind::TimedOut.into());
                }
                std::thread::sleep(std::time::Duration::from_millis(5));
            }
            Err(error) => return Err(error),
        }
    }
    Ok(())
}

#[cfg(unix)]
pub struct Listener {
    inner: std::os::unix::net::UnixListener,
    path: std::path::PathBuf,
}
#[cfg(windows)]
pub struct Listener(crate::windows::Listener);
impl Listener {
    pub fn bind(directory: &Path) -> Result<Self> {
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let path = directory.join("control.sock");
            let inner = std::os::unix::net::UnixListener::bind(&path).context(
                "Cannot bind runtime endpoint (already running or Unix socket path too long)",
            )?;
            fs::set_permissions(&path, fs::Permissions::from_mode(0o600))?;
            inner.set_nonblocking(true)?;
            Ok(Self { inner, path })
        }
        #[cfg(windows)]
        {
            Ok(Self(crate::windows::Listener::bind(
                &crate::windows::endpoint(directory)?,
            )?))
        }
    }
    pub fn accept(&mut self) -> io::Result<RpcStream> {
        #[cfg(unix)]
        {
            self.inner.accept().map(|(stream, _)| stream)
        }
        #[cfg(windows)]
        {
            self.0.accept()
        }
    }
    pub fn close(&mut self) -> Result<()> {
        #[cfg(unix)]
        fs::remove_file(&self.path)?;
        Ok(())
    }
}
#[cfg(windows)]
pub fn prepare_rpc_reader(_stream: &RpcStream) -> io::Result<()> {
    Ok(())
}
pub fn finish_rpc(stream: &RpcStream) {
    #[cfg(windows)]
    stream.finish();
    #[cfg(unix)]
    let _ = stream;
}
#[cfg(windows)]
pub fn nonblocking(_master: &dyn portable_pty::MasterPty) -> Result<()> {
    // ConPTY uses blocking anonymous pipes on dedicated IO threads. The bounded
    // input queue times out callers; neither output draining nor RPC holds it.
    Ok(())
}
pub fn pty_eof(error: &io::Error) -> bool {
    #[cfg(unix)]
    {
        error.raw_os_error() == Some(libc::EIO)
    }
    #[cfg(windows)]
    {
        error.raw_os_error() == Some(windows_sys::Win32::Foundation::ERROR_BROKEN_PIPE as i32)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn partial_writes_and_interrupts_preserve_bytes() {
        struct Partial {
            output: Vec<u8>,
            interrupted: bool,
        }
        impl Write for Partial {
            fn write(&mut self, bytes: &[u8]) -> io::Result<usize> {
                if !self.interrupted {
                    self.interrupted = true;
                    return Err(io::ErrorKind::Interrupted.into());
                }
                let n = bytes.len().min(2);
                self.output.extend_from_slice(&bytes[..n]);
                Ok(n)
            }
            fn flush(&mut self) -> io::Result<()> {
                Ok(())
            }
        }
        let mut writer = Partial {
            output: Vec::new(),
            interrupted: false,
        };
        write_bounded(&mut writer, "input 🦀".as_bytes()).unwrap();
        assert_eq!(writer.output, "input 🦀".as_bytes());
        assert!(write_bounded(&mut io::Cursor::new(&mut [0u8; 0][..]), b"x").is_err());
    }

    #[cfg(target_os = "linux")]
    #[test]
    #[ignore = "Native PTY/process test; run cargo test -- --ignored on a supported host"]
    fn adopted_orphans_are_reaped_while_the_root_keeps_its_status() {
        use std::{
            process::Command,
            time::{Duration, Instant},
        };
        prepare_process_owner().unwrap();
        let wait_for = |condition: &dyn Fn() -> bool| {
            let deadline = Instant::now() + Duration::from_secs(5);
            while !condition() {
                assert!(Instant::now() < deadline, "timed out");
                std::thread::sleep(Duration::from_millis(10));
            }
        };
        // The subshell exits at once, so its background child is adopted and then exits too.
        let mut root = Command::new("/bin/sh")
            .args(["-c", "(/bin/sh -c 'sleep 0.1' &); exec sleep 30"])
            .spawn()
            .unwrap();
        let root_pid = root.id() as libc::pid_t;
        wait_for(&|| exited_child().is_some_and(|pid| pid != root_pid));
        reap_adopted_children(Some(root.id()));
        assert_eq!(exited_child(), None, "the adopted zombie was reaped");
        assert!(root.try_wait().unwrap().is_none(), "the root is untouched");
        root.kill().unwrap();
        wait_for(&|| exited_child() == Some(root_pid));
        reap_adopted_children(Some(root.id()));
        assert!(
            root.try_wait().unwrap().is_some(),
            "the root's exit status is still available"
        );
    }

    #[cfg(unix)]
    #[test]
    #[ignore = "POSIX shell fixture; Windows ConPTY is exercised by native Windows integration"]
    fn native_pty_resize_output_and_exit() {
        use portable_pty::{native_pty_system, CommandBuilder, PtySize};
        use std::{
            io::Read,
            time::{Duration, Instant},
        };
        let pair = native_pty_system()
            .openpty(PtySize {
                rows: 28,
                cols: 100,
                pixel_width: 0,
                pixel_height: 0,
            })
            .unwrap();
        nonblocking(pair.master.as_ref()).unwrap();
        pair.master
            .resize(PtySize {
                rows: 24,
                cols: 80,
                pixel_width: 0,
                pixel_height: 0,
            })
            .unwrap();
        assert_eq!(pair.master.get_size().unwrap().cols, 80);
        let mut command = CommandBuilder::new("/bin/sh");
        command.args(["-c", "printf VIF_FR_NATIVE_OK"]);
        let mut child = pair.slave.spawn_command(command).unwrap();
        drop(pair.slave);
        let mut reader = pair.master.try_clone_reader().unwrap();
        let mut output = Vec::new();
        let mut bytes = [0; 1024];
        let deadline = Instant::now() + Duration::from_secs(5);
        loop {
            if Instant::now() >= deadline {
                let _ = child.kill();
                let _ = child.wait();
                panic!("PTY did not finish");
            }
            match reader.read(&mut bytes) {
                Ok(0) => break,
                Ok(n) => output.extend_from_slice(&bytes[..n]),
                Err(e) if e.kind() == io::ErrorKind::WouldBlock => {
                    std::thread::sleep(Duration::from_millis(5))
                }
                Err(e) => {
                    let _ = child.kill();
                    let _ = child.wait();
                    panic!("PTY read: {e}");
                }
            }
        }
        assert!(child.wait().unwrap().success());
        assert!(String::from_utf8_lossy(&output).contains("VIF_FR_NATIVE_OK"));
    }
}
