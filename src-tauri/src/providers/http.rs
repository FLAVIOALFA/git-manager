use std::collections::HashMap;
use std::io::Write;
use std::process::{Command, Stdio};

use crate::error::AppError;

pub struct HttpResponse {
    pub status: u16,
    pub headers: HashMap<String, String>,
    pub body: String,
}

pub fn hidden_cmd(program: &str) -> Command {
    let mut cmd = Command::new(program);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x08000000);
    }
    cmd
}

/// Executes an HTTP request using the system `curl` binary and returns status,
/// lowercased response headers, and response body.
pub fn request_json(
    method: &str,
    url: &str,
    headers: &[(&str, String)],
    body: Option<&str>,
) -> Result<HttpResponse, AppError> {
    request_json_with_timeout(method, url, headers, body, 30)
}

/// Executes an HTTP request using the system `curl` binary with a custom max timeout in seconds.
pub fn request_json_with_timeout(
    method: &str,
    url: &str,
    headers: &[(&str, String)],
    body: Option<&str>,
    max_time_secs: u32,
) -> Result<HttpResponse, AppError> {
    let max_time = max_time_secs.to_string();
    let mut cmd = hidden_cmd("curl");
    cmd.args([
        "-sS",
        "-i",
        "--connect-timeout",
        "15",
        "--max-time",
        &max_time,
        "-X",
        method,
        url,
    ]);
    for (k, v) in headers {
        cmd.arg("-H").arg(format!("{k}: {v}"));
    }
    if body.is_some() {
        cmd.args(["-H", "Content-Type: application/json", "--data-binary", "@-"]);
    }

    let mut child = cmd
        .stdin(if body.is_some() { Stdio::piped() } else { Stdio::null() })
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| AppError::GitFailed {
            stderr: format!("Failed to invoke curl: {e}"),
        })?;

    if let (Some(b), Some(mut stdin)) = (body, child.stdin.take()) {
        stdin.write_all(b.as_bytes()).map_err(|e| AppError::GitFailed {
            stderr: format!("Failed to send request body: {e}"),
        })?;
    }

    let output = child.wait_with_output().map_err(|e| AppError::GitFailed {
        stderr: format!("HTTP request failed: {e}"),
    })?;

    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
        return Err(AppError::GitFailed {
            stderr: if stderr.is_empty() {
                "Network request failed".into()
            } else {
                stderr
            },
        });
    }

    let raw = String::from_utf8_lossy(&output.stdout);
    parse_raw_http_response(&raw)
}

/// Parses curl `-i` output, handling potential `100 Continue` or proxy `200 Connection established`
/// header blocks before the final HTTP response headers and body.
pub fn parse_raw_http_response(raw: &str) -> Result<HttpResponse, AppError> {
    let mut remaining = raw;
    let (header_block, body) = loop {
        if let Some((h, rest)) = split_headers_and_body(remaining) {
            let trimmed_h = h.trim_start();
            // Skip intermediate 1xx / proxy CONNECT header blocks if another HTTP/ block follows
            if (trimmed_h.starts_with("HTTP/1.1 100")
                || trimmed_h.starts_with("HTTP/1.1 200 Connection established")
                || trimmed_h.starts_with("HTTP/1.0 200 Connection established"))
                && rest.trim_start().starts_with("HTTP/")
            {
                remaining = rest;
                continue;
            }
            break (h, rest);
        } else {
            return Err(AppError::GitFailed {
                stderr: "Malformed HTTP response from provider".into(),
            });
        }
    };

    let mut lines = header_block.lines();
    let status_line = lines.next().unwrap_or("");
    let status = status_line
        .split_whitespace()
        .nth(1)
        .and_then(|code| code.parse::<u16>().ok())
        .unwrap_or(0);

    let mut headers = HashMap::new();
    for line in lines {
        if let Some((k, v)) = line.split_once(':') {
            headers.insert(k.trim().to_ascii_lowercase(), v.trim().to_string());
        }
    }

    Ok(HttpResponse {
        status,
        headers,
        body: body.to_string(),
    })
}

fn split_headers_and_body(s: &str) -> Option<(&str, &str)> {
    if let Some(idx) = s.find("\r\n\r\n") {
        Some((&s[..idx], &s[idx + 4..]))
    } else if let Some(idx) = s.find("\n\n") {
        Some((&s[..idx], &s[idx + 2..]))
    } else {
        None
    }
}

pub fn extract_api_error(status: u16, body: &str, fallback: &str) -> String {
    if let Ok(v) = serde_json::from_str::<serde_json::Value>(body) {
        if let Some(msg) = v["error_description"]
            .as_str()
            .or_else(|| v["message"].as_str())
            .or_else(|| v["error"].as_str())
        {
            if !msg.trim().is_empty() {
                return format!("{msg} (HTTP {status})");
            }
        }
    }
    format!("{fallback} (HTTP {status})")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_standard_http_response() {
        let raw = "HTTP/2 200\r\ncontent-type: application/json\r\nx-oauth-scopes: repo, read:user\r\n\r\n{\"login\":\"octocat\"}";
        let resp = parse_raw_http_response(raw).unwrap();
        assert_eq!(resp.status, 200);
        assert_eq!(resp.headers.get("x-oauth-scopes").map(String::as_str), Some("repo, read:user"));
        assert_eq!(resp.body, "{\"login\":\"octocat\"}");
    }

    #[test]
    fn skips_proxy_connect_header_block() {
        let raw = "HTTP/1.1 200 Connection established\r\n\r\nHTTP/2 401\r\ncontent-type: application/json\r\n\r\n{\"message\":\"Bad credentials\"}";
        let resp = parse_raw_http_response(raw).unwrap();
        assert_eq!(resp.status, 401);
        assert_eq!(
            extract_api_error(resp.status, &resp.body, "Auth failed"),
            "Bad credentials (HTTP 401)"
        );
    }
}
