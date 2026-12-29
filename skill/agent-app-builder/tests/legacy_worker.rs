//! Replace measure() with the app's resident task. Keep the status/stop protocol.
use std::env;
use std::fs;
use std::io::{self, BufRead, BufReader, Read, Write};
use std::os::unix::{fs::PermissionsExt, net::UnixListener};
use std::time::{Duration, Instant};

fn measure(text: &str) -> String {
    format!(
        r#"{{"characters":{},"words":{}}}"#,
        text.chars().count(),
        text.split_whitespace().count()
    )
}

fn main() -> io::Result<()> {
    let path = env::var("AGENT_APP_SOCKET").expect("Missing private socket");
    let key = env::var("AGENT_APP_TOKEN").expect("Missing session key");
    let socket = UnixListener::bind(&path)?;
    fs::set_permissions(&path, fs::Permissions::from_mode(0o600))?;
    let started = Instant::now();
    let mut tasks = 0_u64;
    for connection in socket.incoming() {
        let Ok(mut stream) = connection else { continue };
        let limit = Some(Duration::from_secs(2));
        stream.set_read_timeout(limit)?;
        stream.set_write_timeout(limit)?;
        let mut line = String::new();
        if BufReader::new(&stream).take(16384).read_line(&mut line).is_err() || !line.ends_with('\n') {
            continue;
        }
        let Some((token, action)) = line.trim_end_matches('\n').split_once(' ') else { continue };
        if token != key { continue; }
        match action {
            "status" => {
                let _ = writeln!(stream,
                    r#"{{"protocol":1,"version":"{}","pid":{},"uptime":{},"tasks":{}}}"#,
                    env!("CARGO_PKG_VERSION"), std::process::id(), started.elapsed().as_secs(), tasks);
            }
            "stop" => {
                let _ = writeln!(stream, r#"{{"stopping":true}}"#);
                break;
            }
            _ => if let Some(text) = action.strip_prefix("measure ") {
                tasks += 1;
                let _ = writeln!(stream, "{}", measure(text));
            },
        }
    }
    fs::remove_file(path)
}
