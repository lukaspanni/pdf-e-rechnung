use std::{
    collections::HashMap,
    io::{Read, Write},
    path::{Path, PathBuf},
    process::{Child, Command, Stdio},
    sync::{mpsc, Arc, Mutex},
    thread,
    time::Duration,
};

pub const UNAVAILABLE: &str = "Der lokale Rechnungsdienst ist nicht verfügbar. Bitte starten Sie die Desktop-App neu und versuchen Sie es erneut.";
const MAX_PDF: usize = 25 * 1024 * 1024;
const MAX_INVOICE: usize = 2 * 1024 * 1024;
const MAX_RESPONSE: u64 = 64 * 1024 * 1024;
const READY: &[u8; 6] = b"EINV1\n";

#[derive(Default)]
struct ProcessList {
    stopping: bool,
    children: HashMap<u32, Arc<Mutex<Child>>>,
}

#[derive(Clone, Default)]
pub struct Processes(Arc<Mutex<ProcessList>>);

impl Processes {
    pub fn shutdown(&self) {
        if let Ok(mut list) = self.0.lock() {
            list.stopping = true;
            for child in list.children.values() {
                if let Ok(mut child) = child.lock() {
                    let _ = child.kill();
                }
            }
        }
    }
}

pub fn generate(
    processes: Processes,
    resource: PathBuf,
    pdf: Vec<u8>,
    invoice: String,
) -> Result<Vec<u8>, String> {
    if pdf.len() > MAX_PDF || invoice.len() > MAX_INVOICE {
        return Err("Die Rechnung oder PDF-Datei ist zu groß. Bitte verkleinern Sie die Datei und versuchen Sie es erneut.".into());
    }
    let executable = std::env::current_exe()
        .ok()
        .and_then(|path| path.parent().map(Path::to_path_buf))
        .map(|dir| dir.join(format!("einvoice-api{}", std::env::consts::EXE_SUFFIX)))
        .ok_or_else(|| UNAVAILABLE.to_string())?;
    run_sidecar(
        processes,
        sidecar_command(&executable, &resource),
        pdf,
        invoice,
        Duration::from_secs(15),
        Duration::from_secs(180),
    )
}

fn sidecar_command(executable: &Path, resource: &Path) -> Command {
    let mut command = Command::new(executable);
    command
        .arg("--desktop-ipc")
        .env("EINVOICE_DESKTOP_RESOURCE_DIR", resource);
    command
}

fn run_sidecar(
    processes: Processes,
    mut command: Command,
    pdf: Vec<u8>,
    invoice: String,
    ready_timeout: Duration,
    generation_timeout: Duration,
) -> Result<Vec<u8>, String> {
    command
        .env_remove("NODE_OPTIONS")
        .env_remove("NODE_PATH")
        .env_remove("BUN_OPTIONS")
        .env_remove("BUN_BE_BUN")
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(0x08000000); // CREATE_NO_WINDOW
    }
    let mut child = command.spawn().map_err(|_| UNAVAILABLE.to_string())?;
    let (stdin, stdout) = match (child.stdin.take(), child.stdout.take()) {
        (Some(stdin), Some(stdout)) => (stdin, stdout),
        _ => {
            let _ = child.kill();
            let _ = child.wait();
            return Err(UNAVAILABLE.into());
        }
    };
    let id = child.id();
    let child = Arc::new(Mutex::new(child));
    {
        let mut list = match processes.0.lock() {
            Ok(list) => list,
            Err(_) => {
                if let Ok(mut child) = child.lock() {
                    let _ = child.kill();
                    let _ = child.wait();
                }
                return Err(UNAVAILABLE.into());
            }
        };
        if list.stopping {
            if let Ok(mut child) = child.lock() {
                let _ = child.kill();
                let _ = child.wait();
            }
            return Err(UNAVAILABLE.into());
        }
        list.children.insert(id, child.clone());
    }

    // Kill stalled startup or generation, also unblocking pipe reads/writes.
    let (signal, events) = mpsc::channel();
    let monitored = child.clone();
    thread::spawn(move || {
        if events.recv_timeout(ready_timeout).is_ok()
            && events.recv_timeout(generation_timeout).is_ok()
        {
            return;
        }
        if let Ok(mut child) = monitored.lock() {
            let _ = child.kill();
        }
    });
    let result = exchange(stdin, stdout, &pdf, invoice.as_bytes(), &signal);
    if result.is_err() {
        let _ = child.lock().map(|mut child| child.kill());
    }
    // Do not hold the mutex while waiting; the watchdog and shutdown must be able to kill it.
    let status = loop {
        match child
            .lock()
            .ok()
            .and_then(|mut child| child.try_wait().ok())
        {
            Some(Some(status)) => break Some(status),
            Some(None) => thread::sleep(Duration::from_millis(25)),
            None => break None,
        }
    };
    let _ = signal.send(());
    if let Ok(mut list) = processes.0.lock() {
        list.children.remove(&id);
    }
    if !status.is_some_and(|status| status.success()) {
        return Err(UNAVAILABLE.into());
    }
    result
}

fn exchange(
    mut stdin: impl Write,
    mut stdout: impl Read,
    pdf: &[u8],
    invoice: &[u8],
    signal: &mpsc::Sender<()>,
) -> Result<Vec<u8>, String> {
    let mut ready = [0; 6];
    stdout
        .read_exact(&mut ready)
        .map_err(|_| UNAVAILABLE.to_string())?;
    if &ready != READY {
        return Err(UNAVAILABLE.into());
    }
    signal.send(()).map_err(|_| UNAVAILABLE.to_string())?;
    stdin
        .write_all(&(invoice.len() as u32).to_be_bytes())
        .map_err(|_| UNAVAILABLE.to_string())?;
    stdin
        .write_all(&(pdf.len() as u32).to_be_bytes())
        .map_err(|_| UNAVAILABLE.to_string())?;
    stdin
        .write_all(invoice)
        .map_err(|_| UNAVAILABLE.to_string())?;
    stdin.write_all(pdf).map_err(|_| UNAVAILABLE.to_string())?;
    drop(stdin);
    let mut response = Vec::new();
    stdout
        .take(MAX_RESPONSE + 1)
        .read_to_end(&mut response)
        .map_err(|_| UNAVAILABLE.to_string())?;
    if response.len() < 2 || response.len() as u64 > MAX_RESPONSE {
        return Err(UNAVAILABLE.into());
    }
    Ok(response)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn node(script: &str) -> Command {
        let mut command = Command::new("node");
        command.args(["-e", script]);
        command
    }

    #[test]
    fn configures_standalone_sidecar_and_schema_directory() {
        let command = sidecar_command(Path::new("sidecar"), Path::new("resources"));
        assert_eq!(command.get_args().collect::<Vec<_>>(), ["--desktop-ipc"]);
        assert!(command.get_envs().any(|(key, value)| {
            key == "EINVOICE_DESKTOP_RESOURCE_DIR"
                && value.is_some_and(|value| value == "resources")
        }));
    }

    fn run_test_process(processes: Processes, script: &str) -> Result<Vec<u8>, String> {
        run_sidecar(
            processes,
            node(script),
            b"pdf".to_vec(),
            "{}".into(),
            Duration::from_secs(2),
            Duration::from_millis(300),
        )
    }

    #[test]
    fn sends_nothing_until_ready_and_frames_request() {
        let (signal, _events) = mpsc::channel();
        let mut input = Vec::new();
        assert!(exchange(&mut input, &b"unexpected"[..], b"pdf", b"{}", &signal).is_err());
        assert!(input.is_empty());
        let mut output = &b"EINV1\n\0\xc8PDF"[..];
        let response = exchange(&mut input, &mut output, b"pdf", b"{}", &signal).unwrap();
        assert_eq!(input, b"\0\0\0\x02\0\0\0\x03{}pdf");
        assert_eq!(response, b"\0\xc8PDF");
    }

    #[test]
    fn handles_success_and_process_failure() {
        let processes = Processes::default();
        let result = run_test_process(
            processes.clone(),
            "process.stdout.write('EINV1\\n'); process.stdin.resume(); process.stdin.on('end', () => process.stdout.write(Buffer.from([0,200,37,80,68,70])));",
        );
        assert_eq!(result.unwrap(), b"\0\xc8%PDF");
        assert!(run_test_process(processes.clone(), "process.exit(1)").is_err());
        assert!(processes.0.lock().unwrap().children.is_empty());
    }

    #[test]
    fn removes_inherited_runtime_options() {
        let mut command = node(
            "if (['NODE_OPTIONS', 'NODE_PATH', 'BUN_OPTIONS', 'BUN_BE_BUN'].some(k => k in process.env)) process.exit(1); process.stdout.write('EINV1\\n'); process.stdin.resume(); process.stdin.on('end', () => process.stdout.write(Buffer.from([0,200,37,80,68,70])));",
        );
        for name in ["NODE_OPTIONS", "NODE_PATH", "BUN_OPTIONS", "BUN_BE_BUN"] {
            command.env(name, "unsafe-inherited-option");
        }
        let result = run_sidecar(
            Processes::default(),
            command,
            b"pdf".to_vec(),
            "{}".into(),
            Duration::from_secs(2),
            Duration::from_secs(2),
        );
        assert_eq!(result.unwrap(), b"\0\xc8%PDF");
    }

    #[test]
    fn times_out_and_reaps_stalled_processes() {
        let processes = Processes::default();
        let before_ready = run_sidecar(
            processes.clone(),
            node("setInterval(() => {}, 1000)"),
            b"pdf".to_vec(),
            "{}".into(),
            Duration::from_millis(300),
            Duration::from_secs(2),
        );
        assert!(before_ready.is_err());
        assert!(run_test_process(
            processes.clone(),
            "process.stdout.write('EINV1\\n'); process.stdin.resume(); setInterval(() => {}, 1000)"
        )
        .is_err());
        assert!(processes.0.lock().unwrap().children.is_empty());
    }

    #[test]
    fn shutdown_stops_running_and_future_exports() {
        let processes = Processes::default();
        let worker_processes = processes.clone();
        let worker = thread::spawn(move || {
            run_test_process(worker_processes, "setInterval(() => {}, 1000)")
        });
        for _ in 0..100 {
            if !processes.0.lock().unwrap().children.is_empty() {
                break;
            }
            thread::sleep(Duration::from_millis(10));
        }
        processes.shutdown();
        assert!(worker.join().unwrap().is_err());
        assert!(run_test_process(processes.clone(), "process.exit(0)").is_err());
        assert!(processes.0.lock().unwrap().children.is_empty());
    }
}
