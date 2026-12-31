//! Windows security policy. All objects are private at creation, never after writing secrets.
use anyhow::{ensure, Context, Result};
use sha2::{Digest, Sha256};
use std::{
    ffi::{c_void, OsStr},
    fs::File,
    io::{self, Read, Write},
    mem::{size_of, zeroed},
    os::windows::{
        ffi::OsStrExt,
        io::{AsRawHandle, FromRawHandle, OwnedHandle},
    },
    path::Path,
    ptr::{null, null_mut},
    time::{Duration, Instant},
};
use windows_sys::Win32::{
    Foundation::*,
    Security::{Authorization::*, *},
    Storage::FileSystem::*,
    System::{
        JobObjects::*,
        Pipes::*,
        SystemServices::{JOB_OBJECT_QUERY, JOB_OBJECT_TERMINATE},
        Threading::*,
    },
};

fn wide(value: impl AsRef<OsStr>) -> Result<Vec<u16>> {
    let mut text: Vec<_> = value.as_ref().encode_wide().collect();
    ensure!(!text.contains(&0), "Windows paths cannot contain NUL");
    text.push(0);
    Ok(text)
}
fn check(value: i32) -> io::Result<()> {
    if value == 0 {
        Err(io::Error::last_os_error())
    } else {
        Ok(())
    }
}
fn handle(value: HANDLE) -> io::Result<OwnedHandle> {
    if value.is_null() || value == INVALID_HANDLE_VALUE {
        return Err(io::Error::last_os_error());
    }
    // SAFETY: caller passes a newly created handle; ownership is transferred exactly once.
    Ok(unsafe { OwnedHandle::from_raw_handle(value) })
}
struct Local(*mut c_void);
impl Drop for Local {
    fn drop(&mut self) {
        // SAFETY: these buffers are allocated by the security APIs with LocalAlloc.
        unsafe {
            LocalFree(self.0);
        }
    }
}
fn sid_text(sid: PSID) -> Result<String> {
    let mut text = null_mut();
    // SAFETY: sid comes from a live security descriptor or access token.
    check(unsafe { ConvertSidToStringSidW(sid, &mut text) })?;
    let allocation = Local(text.cast());
    let mut length = 0;
    // SAFETY: ConvertSidToStringSidW returns a NUL-terminated UTF-16 allocation.
    unsafe {
        while *text.add(length) != 0 {
            length += 1;
        }
        let result = String::from_utf16(std::slice::from_raw_parts(text, length))?;
        drop(allocation);
        Ok(result)
    }
}
fn current_sid() -> Result<String> {
    let mut token = null_mut();
    // SAFETY: the current process pseudo-handle is valid; token is an output parameter.
    check(unsafe { OpenProcessToken(GetCurrentProcess(), TOKEN_QUERY, &mut token) })?;
    let token = handle(token)?;
    let mut length = 0;
    // SAFETY: the first call queries the required length without dereferencing a buffer.
    unsafe {
        GetTokenInformation(token.as_raw_handle(), TokenUser, null_mut(), 0, &mut length);
    }
    ensure!(
        length >= size_of::<TOKEN_USER>() as u32,
        "Cannot query process identity"
    );
    // usize allocation keeps TOKEN_USER and its trailing SID correctly aligned.
    let mut buffer = vec![0usize; (length as usize).div_ceil(size_of::<usize>())];
    check(unsafe {
        GetTokenInformation(
            token.as_raw_handle(),
            TokenUser,
            buffer.as_mut_ptr().cast(),
            length,
            &mut length,
        )
    })?;
    // SAFETY: the successful API call initialized TOKEN_USER and the SID in buffer.
    sid_text(unsafe { (*(buffer.as_ptr().cast::<TOKEN_USER>())).User.Sid })
}
struct Security(Local);
impl Security {
    fn new(inherit: bool) -> Result<Self> {
        let sid = current_sid()?;
        let flags = if inherit { "OICI" } else { "" };
        let sddl = wide(format!(
            "O:{sid}D:P(A;{flags};GA;;;{sid})(A;{flags};GA;;;SY)"
        ))?;
        let mut descriptor = null_mut();
        check(unsafe {
            ConvertStringSecurityDescriptorToSecurityDescriptorW(
                sddl.as_ptr(),
                1,
                &mut descriptor,
                null_mut(),
            )
        })?;
        Ok(Self(Local(descriptor)))
    }
    fn attributes(&self) -> SECURITY_ATTRIBUTES {
        SECURITY_ATTRIBUTES {
            nLength: size_of::<SECURITY_ATTRIBUTES>() as u32,
            lpSecurityDescriptor: self.0 .0,
            bInheritHandle: 0,
        }
    }
}
fn validate_handle(file: &OwnedHandle, kind: SE_OBJECT_TYPE) -> Result<()> {
    let mut owner = null_mut();
    let mut acl = null_mut();
    let mut descriptor = null_mut();
    // SAFETY: handle remains owned for the call and all output pointers refer to local variables.
    let error = unsafe {
        GetSecurityInfo(
            file.as_raw_handle(),
            kind,
            OWNER_SECURITY_INFORMATION | DACL_SECURITY_INFORMATION,
            &mut owner,
            null_mut(),
            &mut acl,
            null_mut(),
            &mut descriptor,
        )
    };
    ensure!(
        error == 0,
        "Cannot inspect object permissions: {}",
        io::Error::from_raw_os_error(error as i32)
    );
    let _allocation = Local(descriptor);
    let user = current_sid()?;
    ensure!(
        !owner.is_null() && sid_text(owner)? == user,
        "Private object is not owned by this user"
    );
    ensure!(!acl.is_null(), "Private object has an unrestricted DACL");
    // Reject all unexpected ACE types as well as broad grants. Never treat deny rules
    // as proof that a broad allow is safe; the generated ACL needs only two allow ACEs.
    for index in 0..unsafe { (*acl).AceCount } {
        let mut ace = null_mut();
        check(unsafe { GetAce(acl, index as u32, &mut ace) })?;
        ensure!(
            unsafe { (*ace.cast::<ACE_HEADER>()).AceType } == 0,
            "Unsupported private-object access rule"
        );
        let entry = unsafe { &*ace.cast::<ACCESS_ALLOWED_ACE>() };
        let sid = sid_text((&raw const entry.SidStart).cast_mut().cast())?;
        ensure!(
            sid == user || sid == "S-1-5-18",
            "Private object grants another identity access"
        );
    }
    Ok(())
}
fn open_path(path: &Path) -> Result<OwnedHandle> {
    let path = wide(path)?;
    handle(unsafe {
        CreateFileW(
            path.as_ptr(),
            READ_CONTROL | FILE_READ_ATTRIBUTES,
            FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE,
            null(),
            OPEN_EXISTING,
            FILE_FLAG_OPEN_REPARSE_POINT | FILE_FLAG_BACKUP_SEMANTICS,
            null_mut(),
        )
    })
    .map_err(Into::into)
}
pub fn validate_private(path: &Path, directory: bool) -> Result<()> {
    let file = open_path(path)?;
    let mut info: BY_HANDLE_FILE_INFORMATION = unsafe { zeroed() };
    check(unsafe { GetFileInformationByHandle(file.as_raw_handle(), &mut info) })?;
    ensure!(
        info.dwFileAttributes & FILE_ATTRIBUTE_REPARSE_POINT == 0,
        "Private paths cannot be links or junctions"
    );
    ensure!(
        (info.dwFileAttributes & FILE_ATTRIBUTE_DIRECTORY != 0) == directory,
        "Unexpected private path type"
    );
    validate_handle(&file, SE_FILE_OBJECT)
}
pub fn ensure_directory(path: &Path) -> Result<()> {
    ensure!(path.is_absolute(), "Private directory must be absolute");
    if path.try_exists()? {
        return validate_private(path, true);
    }
    let parent = path.parent().context("Missing private directory parent")?;
    // Create missing parents privately too, but do not change the ACL of an existing parent.
    if !parent.try_exists()? {
        ensure_directory(parent)?;
    }
    let security = Security::new(true)?;
    let path_wide = wide(path)?;
    if unsafe { CreateDirectoryW(path_wide.as_ptr(), &security.attributes()) } == 0 {
        let error = io::Error::last_os_error();
        if error.raw_os_error() != Some(ERROR_ALREADY_EXISTS as i32) {
            return Err(error.into());
        }
    }
    validate_private(path, true)
}
pub fn private_file(path: &Path, exclusive: bool) -> io::Result<File> {
    fn create(path: &Path, exclusive: bool) -> Result<File> {
        validate_private(path.parent().context("Missing private file parent")?, true)?;
        let security = Security::new(false)?;
        let name = wide(path)?;
        let owned = handle(unsafe {
            CreateFileW(
                name.as_ptr(),
                GENERIC_WRITE | READ_CONTROL | FILE_READ_ATTRIBUTES,
                FILE_SHARE_READ | FILE_SHARE_DELETE,
                &security.attributes(),
                if exclusive { CREATE_NEW } else { OPEN_ALWAYS },
                FILE_FLAG_OPEN_REPARSE_POINT,
                null_mut(),
            )
        })?;
        validate_handle(&owned, SE_FILE_OBJECT)?;
        let mut info: BY_HANDLE_FILE_INFORMATION = unsafe { zeroed() };
        check(unsafe { GetFileInformationByHandle(owned.as_raw_handle(), &mut info) })?;
        ensure!(
            info.dwFileAttributes & (FILE_ATTRIBUTE_REPARSE_POINT | FILE_ATTRIBUTE_DIRECTORY) == 0,
            "Expected a real private file"
        );
        let file = File::from(owned);
        if !exclusive {
            file.set_len(0)?;
        }
        Ok(file)
    }
    create(path, exclusive).map_err(io::Error::other)
}
pub fn atomic_json(path: &Path, bytes: &[u8]) -> Result<()> {
    let temporary = path.with_extension("tmp");
    let mut file = private_file(&temporary, false)?;
    file.write_all(bytes)?;
    file.sync_all()?;
    drop(file);
    let from = wide(&temporary)?;
    let to = wide(path)?;
    check(unsafe {
        MoveFileExW(
            from.as_ptr(),
            to.as_ptr(),
            MOVEFILE_REPLACE_EXISTING | MOVEFILE_WRITE_THROUGH,
        )
    })?;
    Ok(())
}

// The keeper joins its job before ConPTY or a shell is created. Descendants inherit
// containment without a spawn/assign race; no breakaway policy is enabled.
pub struct ProcessOwner(OwnedHandle);
fn job_name(token: &str) -> Result<Vec<u16>> {
    ensure!(
        token.len() >= 32
            && token
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || b == b'-'),
        "Invalid job identity"
    );
    wide(format!("Local\\viffr-runtime-{}", job_identity(token)))
}
pub fn job_identity(token: &str) -> String {
    format!("{:x}", Sha256::digest(token.as_bytes()))
}
impl ProcessOwner {
    pub fn create(token: &str) -> Result<Self> {
        let security = Security::new(false)?;
        let name = job_name(token)?;
        let job = unsafe { CreateJobObjectW(&security.attributes(), name.as_ptr()) };
        let existed = unsafe { GetLastError() } == ERROR_ALREADY_EXISTS;
        let job = handle(job)?;
        ensure!(
            !existed,
            "Runtime job already exists; refusing duplicate launch"
        );
        let mut limits: JOBOBJECT_EXTENDED_LIMIT_INFORMATION = unsafe { zeroed() };
        limits.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
        check(unsafe {
            SetInformationJobObject(
                job.as_raw_handle(),
                JobObjectExtendedLimitInformation,
                (&raw const limits).cast(),
                size_of::<JOBOBJECT_EXTENDED_LIMIT_INFORMATION>() as u32,
            )
        })?;
        check(unsafe { AssignProcessToJobObject(job.as_raw_handle(), GetCurrentProcess()) })
            .context("Cannot establish Windows process containment; no shell was launched")?;
        Ok(Self(job))
    }
}
impl Drop for ProcessOwner {
    fn drop(&mut self) {
        // Keep the handle alive until shutdown; closing it terminates all owned descendants.
        let _ = self.0.as_raw_handle();
    }
}
pub fn endpoint(directory: &Path) -> Result<String> {
    let path = directory
        .to_str()
        .context("Runtime directory must be Unicode")?;
    Ok(format!(
        "\\\\.\\pipe\\viffr-runtime-{:x}",
        Sha256::digest(path.as_bytes())
    ))
}
pub fn cleanup(token: &str, execute: bool) -> Result<()> {
    let name = job_name(token)?;
    let job = unsafe {
        OpenJobObjectW(
            JOB_OBJECT_QUERY | JOB_OBJECT_TERMINATE | READ_CONTROL,
            0,
            name.as_ptr(),
        )
    };
    if job.is_null() {
        let error = io::Error::last_os_error();
        if error.raw_os_error() == Some(ERROR_FILE_NOT_FOUND as i32) {
            return Ok(());
        }
        return Err(error.into());
    }
    let job = handle(job)?;
    validate_handle(&job, SE_KERNEL_OBJECT)?;
    let mut own_job = 0;
    check(unsafe { IsProcessInJob(GetCurrentProcess(), job.as_raw_handle(), &mut own_job) })?;
    ensure!(
        own_job == 0,
        "Refusing to terminate the cleanup process's job"
    );
    if !execute {
        return Ok(());
    }
    check(unsafe { TerminateJobObject(job.as_raw_handle(), 1) })?;
    let deadline = Instant::now() + Duration::from_secs(10);
    loop {
        let mut info: JOBOBJECT_BASIC_ACCOUNTING_INFORMATION = unsafe { zeroed() };
        check(unsafe {
            QueryInformationJobObject(
                job.as_raw_handle(),
                JobObjectBasicAccountingInformation,
                (&raw mut info).cast(),
                size_of::<JOBOBJECT_BASIC_ACCOUNTING_INFORMATION>() as u32,
                null_mut(),
            )
        })?;
        if info.ActiveProcesses == 0 {
            return Ok(());
        }
        ensure!(
            Instant::now() < deadline,
            "Terminal processes have not exited; files were preserved"
        );
        std::thread::sleep(Duration::from_millis(10));
    }
}

pub struct Listener {
    pipe: OwnedHandle,
    name: Vec<u16>,
    security: Security,
}
pub struct Stream {
    pipe: OwnedHandle,
    read_timeout: Duration,
}
impl Listener {
    pub fn bind(name: &str) -> Result<Self> {
        let security = Security::new(false)?;
        let name = wide(name)?;
        let pipe = Self::create(&name, &security, true)?;
        Ok(Self {
            pipe,
            name,
            security,
        })
    }
    fn create(name: &[u16], security: &Security, first: bool) -> io::Result<OwnedHandle> {
        // NOWAIT is used for bounded polling, not as an asynchronous completion API.
        handle(unsafe {
            CreateNamedPipeW(
                name.as_ptr(),
                PIPE_ACCESS_DUPLEX
                    | if first {
                        FILE_FLAG_FIRST_PIPE_INSTANCE
                    } else {
                        0
                    },
                PIPE_TYPE_BYTE | PIPE_READMODE_BYTE | PIPE_NOWAIT | PIPE_REJECT_REMOTE_CLIENTS,
                64,
                65536,
                65536,
                0,
                &security.attributes(),
            )
        })
    }
    pub fn accept(&mut self) -> io::Result<Stream> {
        let connected = unsafe { ConnectNamedPipe(self.pipe.as_raw_handle(), null_mut()) };
        if connected == 0 {
            let error = io::Error::last_os_error();
            match error.raw_os_error().map(|v| v as u32) {
                Some(ERROR_PIPE_CONNECTED) => (),
                Some(ERROR_PIPE_LISTENING) => return Err(io::ErrorKind::WouldBlock.into()),
                Some(ERROR_NO_DATA) => {
                    check(unsafe { DisconnectNamedPipe(self.pipe.as_raw_handle()) })?;
                    return Err(io::ErrorKind::WouldBlock.into());
                }
                _ => return Err(error),
            }
        }
        // In NOWAIT mode a successful first ConnectNamedPipe can mean only that
        // the instance started listening. Confirm a client before handing it off.
        let mut client = 0;
        if unsafe { GetNamedPipeClientProcessId(self.pipe.as_raw_handle(), &mut client) } == 0 {
            let error = io::Error::last_os_error();
            return match error.raw_os_error().map(|v| v as u32) {
                Some(ERROR_PIPE_NOT_CONNECTED | ERROR_PIPE_LISTENING) => {
                    Err(io::ErrorKind::WouldBlock.into())
                }
                _ => Err(error),
            };
        }
        // Always retain an instance so another process cannot take the endpoint name.
        let next = Self::create(&self.name, &self.security, false)?;
        Ok(Stream {
            pipe: std::mem::replace(&mut self.pipe, next),
            read_timeout: Duration::from_secs(2),
        })
    }
}
impl Stream {
    pub fn set_read_timeout(&mut self, timeout: Option<Duration>) -> io::Result<()> {
        self.read_timeout = timeout.unwrap_or(Duration::from_secs(2));
        Ok(())
    }
    pub fn set_write_timeout(&self, _timeout: Option<Duration>) -> io::Result<()> {
        Ok(())
    }
    pub fn set_nonblocking(&self, _value: bool) -> io::Result<()> {
        Ok(())
    }
    pub fn finish(&self) {
        // Closing a server pipe discards unread responses. Wait for the HTTP client
        // to close after Content-Length; unlike FlushFileBuffers this has a deadline.
        let deadline = Instant::now() + Duration::from_secs(2);
        while Instant::now() < deadline {
            if unsafe {
                PeekNamedPipe(
                    self.pipe.as_raw_handle(),
                    null_mut(),
                    0,
                    null_mut(),
                    null_mut(),
                    null_mut(),
                )
            } == 0
            {
                break;
            }
            std::thread::sleep(Duration::from_millis(5));
        }
    }
}
impl Read for Stream {
    fn read(&mut self, bytes: &mut [u8]) -> io::Result<usize> {
        if bytes.is_empty() {
            return Ok(0);
        }
        let deadline = Instant::now() + self.read_timeout;
        loop {
            let mut count = 0;
            let ok = unsafe {
                ReadFile(
                    self.pipe.as_raw_handle(),
                    bytes.as_mut_ptr(),
                    bytes.len().min(u32::MAX as usize) as u32,
                    &mut count,
                    null_mut(),
                )
            };
            if ok != 0 && count != 0 {
                return Ok(count as usize);
            }
            let error = io::Error::last_os_error();
            if ok == 0 && error.raw_os_error() == Some(ERROR_BROKEN_PIPE as i32) {
                return Ok(0);
            }
            if ok == 0 && error.raw_os_error() != Some(ERROR_NO_DATA as i32) {
                return Err(error);
            }
            if Instant::now() >= deadline {
                return Err(io::ErrorKind::TimedOut.into());
            }
            std::thread::sleep(Duration::from_millis(5));
        }
    }
}
impl Write for Stream {
    fn write(&mut self, bytes: &[u8]) -> io::Result<usize> {
        let mut count = 0;
        check(unsafe {
            WriteFile(
                self.pipe.as_raw_handle(),
                bytes.as_ptr(),
                bytes.len().min(u32::MAX as usize) as u32,
                &mut count,
                null_mut(),
            )
        })?;
        if count == 0 && !bytes.is_empty() {
            return Err(io::ErrorKind::WouldBlock.into());
        }
        Ok(count as usize)
    }
    fn flush(&mut self) -> io::Result<()> {
        Ok(())
    }
}

/// Installed `viffr.exe` forwards argv and stdio without cmd.exe/npm shim parsing.
/// The registration is private and the helper is copied only from a verified runtime.
pub fn forward_launcher(args: &[std::ffi::OsString]) -> Result<Option<i32>> {
    let executable = std::env::current_exe()?;
    if !executable
        .file_name()
        .and_then(|name| name.to_str())
        .is_some_and(|name| name.eq_ignore_ascii_case("viffr.exe"))
    {
        return Ok(None);
    }
    let root = executable
        .parent()
        .and_then(Path::parent)
        .context("Missing launcher directory")?;
    let registration = root.join("launcher").join("installation.json");
    validate_private(registration.parent().unwrap(), true)?;
    validate_private(&registration, false)?;
    #[derive(serde::Deserialize)]
    #[serde(rename_all = "camelCase")]
    struct Registration {
        version: u32,
        node: std::path::PathBuf,
        launcher: std::path::PathBuf,
        config_file: std::path::PathBuf,
        windows_preview: bool,
    }
    let registration: Registration = serde_json::from_slice(&std::fs::read(registration)?)?;
    ensure!(
        registration.version == 1
            && registration.node.is_absolute()
            && registration.launcher.is_absolute()
            && registration.config_file.is_absolute(),
        "Invalid installed launcher registration"
    );
    let mut command = std::process::Command::new(registration.node);
    command
        .arg(registration.launcher)
        .args(&args[1..])
        .arg("--config")
        .arg(registration.config_file);
    if registration.windows_preview {
        command.env("VIFFR_WINDOWS_PREVIEW", "1");
    }
    Ok(Some(command.status()?.code().unwrap_or(1)))
}
