//! OpenSSH invokes this executable directly, including on Windows. Credentials
//! travel only over an authenticated loopback connection and OpenSSH's stdout pipe.
use anyhow::{ensure, Context};
use std::io::{BufRead, BufReader, Read, Write};
use std::net::{Ipv4Addr, SocketAddr, TcpStream};
use std::time::Duration;

pub fn run(args: &[std::ffi::OsString]) -> anyhow::Result<()> {
    ensure!(args.len() == 2, "Invalid SSH prompt invocation");
    let port: u16 = std::env::var("VIFFR_ASKPASS_PORT")?.parse()?;
    let token = std::env::var("VIFFR_ASKPASS_TOKEN")?;
    ensure!(
        port >= 1024 && token.len() == 64,
        "Invalid SSH prompt endpoint"
    );
    let message = args[1].to_str().context("Invalid SSH prompt")?;
    ensure!(message.len() <= 8192, "SSH prompt is too long");
    let mut stream = TcpStream::connect_timeout(
        &SocketAddr::from((Ipv4Addr::LOCALHOST, port)),
        Duration::from_secs(5),
    )?;
    stream.set_read_timeout(Some(Duration::from_secs(185)))?;
    stream.set_write_timeout(Some(Duration::from_secs(5)))?;
    let request = serde_json::json!({
        "token": token, "message": message,
        "hint": std::env::var("SSH_ASKPASS_PROMPT").unwrap_or_default()
    });
    writeln!(stream, "{request}")?;
    let mut response = String::new();
    BufReader::new(stream).take(8193).read_line(&mut response)?;
    ensure!(
        response.len() <= 8192 && response.ends_with('\n'),
        "Invalid SSH prompt response"
    );
    let value: serde_json::Value = serde_json::from_str(&response)?;
    let answer = value["answer"].as_str().context("SSH prompt cancelled")?;
    ensure!(
        answer.len() <= 1023 && !answer.contains(['\n', '\r', '\0']),
        "Invalid SSH answer"
    );
    println!("{answer}");
    Ok(())
}
