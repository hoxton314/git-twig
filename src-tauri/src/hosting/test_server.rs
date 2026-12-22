//! A tiny HTTP server for testing the provider clients: answers from a
//! closure and records what was asked.

use std::sync::{Arc, Mutex};

use serde_json::Value;
use tokio::io::{AsyncReadExt, AsyncWriteExt};

#[derive(Debug, Clone)]
pub struct Request {
    pub method: String,
    /// Path with query.
    pub path: String,
    pub headers: String,
    pub body: Value,
}

impl Request {
    /// `POST /path`, without the query.
    pub fn route(&self) -> String {
        format!("{} {}", self.method, self.path.split('?').next().unwrap_or_default())
    }
}

pub struct TestServer {
    pub base: String,
    seen: Arc<Mutex<Vec<Request>>>,
}

impl TestServer {
    pub fn requests(&self) -> Vec<Request> {
        self.seen.lock().unwrap().clone()
    }

    /// Requests other than GET, as `METHOD /path`.
    pub fn writes(&self) -> Vec<String> {
        self.requests().iter().filter(|r| r.method != "GET").map(Request::route).collect()
    }

    pub fn body_of(&self, route: &str) -> Value {
        self.requests().into_iter().find(|r| r.route() == route).map(|r| r.body).unwrap_or(Value::Null)
    }
}

/// `answer` returns status, extra header lines and body.
pub async fn serve<F>(answer: F) -> TestServer
where
    F: Fn(&Request) -> (u16, &'static str, Value) + Send + Sync + 'static,
{
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let base = format!("http://{}", listener.local_addr().unwrap());
    let seen = Arc::new(Mutex::new(Vec::new()));
    let (log, answer) = (seen.clone(), Arc::new(answer));
    tokio::spawn(async move {
        while let Ok((mut sock, _)) = listener.accept().await {
            let (log, answer) = (log.clone(), answer.clone());
            tokio::spawn(async move {
                let mut buf = Vec::new();
                let mut chunk = [0u8; 4096];
                let head_end = loop {
                    if let Some(i) = buf.windows(4).position(|w| w == b"\r\n\r\n") {
                        break i + 4;
                    }
                    match sock.read(&mut chunk).await {
                        Ok(n) if n > 0 => buf.extend_from_slice(&chunk[..n]),
                        _ => return,
                    }
                };
                let headers = String::from_utf8_lossy(&buf[..head_end]).to_ascii_lowercase();
                let length = headers
                    .lines()
                    .find_map(|l| l.strip_prefix("content-length:"))
                    .and_then(|v| v.trim().parse::<usize>().ok())
                    .unwrap_or(0);
                while buf.len() < head_end + length {
                    match sock.read(&mut chunk).await {
                        Ok(n) if n > 0 => buf.extend_from_slice(&chunk[..n]),
                        _ => return,
                    }
                }
                let first = String::from_utf8_lossy(&buf[..head_end]).lines().next().unwrap_or_default().to_string();
                let mut parts = first.split(' ');
                let request = Request {
                    method: parts.next().unwrap_or_default().into(),
                    path: parts.next().unwrap_or_default().into(),
                    headers,
                    body: serde_json::from_slice(&buf[head_end..]).unwrap_or(Value::Null),
                };
                let (status, extra, body) = answer(&request);
                log.lock().unwrap().push(request);
                let body = if body.is_null() { String::new() } else { body.to_string() };
                let _ = sock
                    .write_all(
                        format!(
                            "HTTP/1.1 {status} X\r\nContent-Type: application/json\r\nContent-Length: {}\r\n{extra}Connection: close\r\n\r\n{body}",
                            body.len()
                        )
                        .as_bytes(),
                    )
                    .await;
            });
        }
    });
    TestServer { base, seen }
}
