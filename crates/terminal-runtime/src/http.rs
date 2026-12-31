//! Deliberately small HTTP/1.1 subset for the private local RPC client.
//! Fixed workers, bounded requests and deadlines; socket IO never holds terminal locks.
use crate::platform::RpcStream;
use anyhow::{bail, ensure, Context, Result};
use serde_json::{json, Value};
use std::{
    io::{BufRead, BufReader, Read},
    time::Duration,
};

#[derive(Debug)]
pub struct Request {
    pub method: String,
    pub path: String,
    pub query: Vec<(String, String)>,
    pub body: Value,
}
impl Request {
    pub fn query(&self, name: &str) -> Option<&str> {
        self.query
            .iter()
            .find(|p| p.0 == name)
            .map(|p| p.1.as_str())
    }
}

fn parse(reader: &mut impl BufRead, token: &str) -> Result<Request> {
    let mut header = Vec::new();
    loop {
        let mut line = Vec::new();
        (&mut *reader).take(8193).read_until(b'\n', &mut line)?;
        ensure!(
            !line.is_empty() && line.ends_with(b"\r\n"),
            "Invalid HTTP framing"
        );
        header.extend_from_slice(&line);
        ensure!(header.len() <= 8192, "HTTP headers too large");
        if line == b"\r\n" {
            break;
        }
    }
    let header = std::str::from_utf8(&header)?;
    let mut lines = header.split("\r\n");
    let first: Vec<_> = lines.next().unwrap().split(' ').collect();
    ensure!(
        first.len() == 3 && first[2] == "HTTP/1.1",
        "Unsupported HTTP version"
    );
    let mut authorization = None;
    let mut length = None;
    for line in lines.filter(|line| !line.is_empty()) {
        let (name, value) = line.split_once(':').context("Invalid header")?;
        let value = value.trim();
        match name.to_ascii_lowercase().as_str() {
            "authorization" => {
                ensure!(authorization.is_none(), "Duplicate authorization");
                authorization = Some(value);
            }
            "content-length" => {
                ensure!(length.is_none(), "Duplicate content length");
                length = Some(value.parse::<usize>()?);
            }
            "transfer-encoding" => bail!("Transfer encoding is not supported; send Content-Length"),
            _ => (),
        }
    }
    ensure!(
        authorization == Some(format!("Bearer {token}").as_str()),
        "Unauthorized"
    );
    let length = length.unwrap_or(0);
    ensure!(length <= 65536, "Request too large");
    let mut body = vec![0; length];
    reader.read_exact(&mut body)?;
    let body: Value = if length == 0 {
        json!({})
    } else {
        serde_json::from_slice(&body)?
    };
    ensure!(body.is_object(), "Invalid request body");
    let (path, query) = first[1].split_once('?').unwrap_or((first[1], ""));
    // Resource IDs contain only ASCII URL-safe characters. No path decoding is needed.
    let query = query
        .split('&')
        .filter_map(|p| p.split_once('='))
        .map(|(k, v)| (k.into(), v.into()))
        .collect();
    Ok(Request {
        method: first[0].into(),
        path: path.into(),
        query,
        body,
    })
}

struct DeadlineReader<'a> {
    stream: &'a mut RpcStream,
    deadline: std::time::Instant,
}
impl Read for DeadlineReader<'_> {
    fn read(&mut self, buffer: &mut [u8]) -> std::io::Result<usize> {
        let remaining = self
            .deadline
            .checked_duration_since(std::time::Instant::now())
            .filter(|v| !v.is_zero())
            .ok_or(std::io::ErrorKind::TimedOut)?;
        self.stream.set_read_timeout(Some(remaining))?;
        self.stream.read(buffer)
    }
}

pub fn serve(mut stream: RpcStream, token: &str, handler: impl FnOnce(Request) -> Result<Value>) {
    let timeout = Some(Duration::from_secs(2));
    if crate::platform::prepare_rpc_reader(&stream).is_err()
        || stream.set_read_timeout(timeout).is_err()
        || stream.set_write_timeout(timeout).is_err()
    {
        return;
    }
    let reader = DeadlineReader {
        stream: &mut stream,
        deadline: std::time::Instant::now() + Duration::from_secs(2),
    };
    let result = parse(&mut BufReader::new(reader), token).and_then(handler);
    let (status, value) = match result {
        Ok(value) => (200, value),
        Err(error) => {
            let message = error.to_string();
            (
                if message == "Unauthorized" { 401 } else { 409 },
                json!({ "error": message }),
            )
        }
    };
    let bytes = serde_json::to_vec(&value).unwrap();
    let header = format!("HTTP/1.1 {status} {}\r\nContent-Type: application/json\r\nCache-Control: no-store\r\nConnection: close\r\nContent-Length: {}\r\n\r\n", if status == 200 { "OK" } else { "Error" }, bytes.len());
    if stream.set_nonblocking(true).is_err() {
        return;
    }
    let mut response = header.into_bytes();
    response.extend(bytes);
    let _ = crate::platform::write_bounded(&mut stream, &response);
    crate::platform::finish_rpc(&stream);
}

#[cfg(test)]
mod tests {
    use super::*;
    #[cfg(unix)]
    #[test]
    fn nonblocking_accepted_socket_waits_for_the_request() {
        use std::io::Write;
        let (server, mut client) = RpcStream::pair().unwrap();
        // BSD sockets can inherit O_NONBLOCK from the listening socket.
        server.set_nonblocking(true).unwrap();
        client
            .set_read_timeout(Some(Duration::from_secs(3)))
            .unwrap();
        let worker = std::thread::spawn(move || {
            serve(server, "secret", |request| {
                assert_eq!(request.path, "/status");
                Ok(json!({"ready": true}))
            });
        });
        // A connected client need not have written its headers when accept returns.
        std::thread::sleep(Duration::from_millis(100));
        let sent =
            client.write_all(b"GET /status HTTP/1.1\r\nAuthorization: Bearer secret\r\n\r\n");
        let mut response = String::new();
        let received = client.read_to_string(&mut response);
        worker.join().unwrap();
        sent.unwrap();
        received.unwrap();
        assert!(response.starts_with("HTTP/1.1 200 OK\r\n"), "{response}");
        assert!(response.ends_with(r#"{"ready":true}"#));
    }

    fn request(headers: &str, body: &str) -> Result<Request> {
        parse(
            &mut std::io::Cursor::new(format!("POST /write HTTP/1.1\r\n{headers}\r\n{body}")),
            "secret",
        )
    }
    #[test]
    fn auth_and_framing_fail_before_dispatch() {
        assert!(request("Authorization: Bearer wrong\r\n", "")
            .unwrap_err()
            .to_string()
            .contains("Unauthorized"));
        for headers in [
            "Content-Length: 0\r\nContent-Length: 0\r\n",
            "Transfer-Encoding: chunked\r\n",
            "Content-Length: 65537\r\n",
        ] {
            assert!(request(&format!("Authorization: Bearer secret\r\n{headers}"), "").is_err());
        }
        assert!(request(
            "Authorization: Bearer secret\r\nContent-Length: 10\r\n",
            "{}"
        )
        .is_err());
        assert!(request(
            "Authorization: Bearer secret\r\nContent-Length: 2\r\n",
            "[]"
        )
        .is_err());
        assert!(request(
            &format!(
                "Authorization: Bearer secret\r\nX-Large: {}\r\n",
                "a".repeat(8192)
            ),
            ""
        )
        .is_err());
    }
    #[test]
    fn valid_request_has_no_unbounded_body_or_implicit_decoding() {
        let request = request(
            "Authorization: Bearer secret\r\nContent-Length: 2\r\n",
            "{}",
        )
        .unwrap();
        assert_eq!(request.path, "/write");
        assert_eq!(request.body, json!({}));
    }
}
