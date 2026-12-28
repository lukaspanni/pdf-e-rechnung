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
const BUSY: &str =
    "Eine Rechnung wird bereits erstellt. Bitte versuchen Sie es nach Abschluss erneut.";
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
    let command = sidecar_command(&executable, &resource)?;
    run_sidecar(
        processes,
        command,
        pdf,
        invoice,
        Duration::from_secs(15),
        Duration::from_secs(180),
    )
}

pub fn pdfa_validation_enabled(resource: &Path) -> std::io::Result<bool> {
    let marker = resource.join("pdfa/validation-enabled.txt");
    match std::fs::metadata(marker) {
        Ok(metadata) => Ok(metadata.is_file()),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(false),
        Err(error) => Err(error),
    }
}

fn sidecar_command(executable: &Path, resource: &Path) -> Result<Command, String> {
    let pdfa_enabled = pdfa_validation_enabled(resource).map_err(|_| UNAVAILABLE.to_string())?;
    let mut command = Command::new(executable);
    command
        .arg("--desktop-ipc")
        .env("EINVOICE_PDFA_ENABLED", pdfa_enabled.to_string())
        .env("EINVOICE_DESKTOP_RESOURCE_DIR", resource)
        .env(
            "EINVOICE_JAVA_EXECUTABLE",
            resource
                .join("pdfa/runtime/bin")
                .join(format!("java{}", std::env::consts::EXE_SUFFIX)),
        )
        .env(
            "EINVOICE_VERAPDF_JAR",
            resource.join("pdfa/verapdf/bin/cli-1.30.4.jar"),
        );
    Ok(command)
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
    let mut list = processes.0.lock().map_err(|_| UNAVAILABLE.to_string())?;
    if list.stopping {
        return Err(UNAVAILABLE.into());
    }
    if !list.children.is_empty() {
        return Err(BUSY.into());
    }
    let temp = tempfile::Builder::new()
        .prefix("einvoice-desktop-")
        .tempdir()
        .map_err(|_| UNAVAILABLE.to_string())?;
    command.env("EINVOICE_PDFA_TEMP_PARENT", temp.path());
    let mut child = command.spawn().map_err(|_| UNAVAILABLE.to_string())?;
    #[cfg(windows)]
    let _job = match process_job::attach(&child) {
        Ok(job) => job,
        Err(_) => {
            let _ = child.kill();
            let _ = child.wait();
            return Err(UNAVAILABLE.into());
        }
    };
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
    list.children.insert(id, child.clone());
    drop(list);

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
    #[cfg(windows)]
    drop(_job);
    if temp.close().is_err() {
        return Err(UNAVAILABLE.into());
    }
    if !status.is_some_and(|status| status.success()) {
        return Err(UNAVAILABLE.into());
    }
    result
}

#[cfg(windows)]
mod process_job {
    use std::{
        io,
        os::windows::io::{AsRawHandle, FromRawHandle, OwnedHandle},
        process::Child,
        ptr,
    };
    use windows_sys::Win32::System::JobObjects::{
        AssignProcessToJobObject, CreateJobObjectW, JobObjectExtendedLimitInformation,
        SetInformationJobObject, JOBOBJECT_EXTENDED_LIMIT_INFORMATION,
        JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE,
    };

    pub fn attach(child: &Child) -> io::Result<OwnedHandle> {
        // The job owns the child and its Java descendants; closing the handle kills them.
        let handle = unsafe { CreateJobObjectW(ptr::null(), ptr::null()) };
        if handle.is_null() {
            return Err(io::Error::last_os_error());
        }
        // SAFETY: CreateJobObjectW returned a new, non-null owned handle.
        let job = unsafe { OwnedHandle::from_raw_handle(handle) };
        let mut limits = JOBOBJECT_EXTENDED_LIMIT_INFORMATION::default();
        limits.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
        // SAFETY: the handle and limits structure remain valid during both calls.
        let configured = unsafe {
            SetInformationJobObject(
                job.as_raw_handle(),
                JobObjectExtendedLimitInformation,
                (&limits as *const JOBOBJECT_EXTENDED_LIMIT_INFORMATION).cast(),
                std::mem::size_of::<JOBOBJECT_EXTENDED_LIMIT_INFORMATION>() as u32,
            )
        };
        if configured == 0 {
            return Err(io::Error::last_os_error());
        }
        // SAFETY: both handles are live and owned by this process.
        if unsafe { AssignProcessToJobObject(job.as_raw_handle(), child.as_raw_handle()) } == 0 {
            return Err(io::Error::last_os_error());
        }
        Ok(job)
    }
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
        let resource = tempfile::tempdir().unwrap();
        let command = sidecar_command(Path::new("sidecar"), resource.path()).unwrap();
        assert_eq!(command.get_args().collect::<Vec<_>>(), ["--desktop-ipc"]);
        assert!(command.get_envs().any(|(key, value)| {
            key == "EINVOICE_DESKTOP_RESOURCE_DIR"
                && value.is_some_and(|value| value == resource.path())
        }));
        assert!(command.get_envs().any(|(key, value)| {
            key == "EINVOICE_VERAPDF_JAR"
                && value.is_some_and(|value| {
                    value == resource.path().join("pdfa/verapdf/bin/cli-1.30.4.jar")
                })
        }));
        assert!(command.get_envs().any(|(key, value)| {
            key == "EINVOICE_PDFA_ENABLED" && value.is_some_and(|value| value == "false")
        }));
    }

    #[test]
    fn marker_is_the_shared_pdfa_capability_source() {
        let resource = tempfile::tempdir().unwrap();
        assert!(!pdfa_validation_enabled(resource.path()).unwrap());

        let pdfa = resource.path().join("pdfa");
        std::fs::create_dir(&pdfa).unwrap();
        std::fs::write(pdfa.join("validation-enabled.txt"), "").unwrap();
        assert!(pdfa_validation_enabled(resource.path()).unwrap());

        let command = sidecar_command(Path::new("sidecar"), resource.path()).unwrap();
        assert!(command.get_envs().any(|(key, value)| {
            key == "EINVOICE_PDFA_ENABLED" && value.is_some_and(|value| value == "true")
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
    fn removes_private_files_when_sidecar_stalls() {
        let capture = tempfile::tempdir().unwrap();
        let path = capture.path().join("path");
        let mut command = node("const fs=require('node:fs');const path=require('node:path');const dir=process.env.EINVOICE_PDFA_TEMP_PARENT;fs.writeFileSync(process.env.EINV_TEST_CAPTURE,dir);fs.writeFileSync(path.join(dir,'synthetic'),'test');process.stdout.write('EINV1\\n');process.stdin.resume();setInterval(()=>{},1000);");
        command.env("EINV_TEST_CAPTURE", &path);
        let result = run_sidecar(
            Processes::default(),
            command,
            b"pdf".to_vec(),
            "{}".into(),
            Duration::from_secs(2),
            Duration::from_millis(300),
        );
        assert!(result.is_err());
        let directory = std::fs::read_to_string(path).unwrap();
        assert!(!Path::new(&directory).exists());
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

    #[test]
    fn limits_concurrent_exports() {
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
        assert_eq!(
            run_sidecar(
                processes.clone(),
                Command::new("missing-einvoice-test-executable"),
                b"pdf".to_vec(),
                "{}".into(),
                Duration::from_secs(2),
                Duration::from_secs(2),
            ),
            Err(BUSY.into())
        );
        processes.shutdown();
        assert!(worker.join().unwrap().is_err());
    }

    #[cfg(windows)]
    #[test]
    fn closing_job_stops_descendant_processes() {
        use std::{io::BufRead, time::SystemTime};
        let unique = SystemTime::now()
            .duration_since(SystemTime::UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let directory =
            std::env::temp_dir().join(format!("einvoice-job-test-{}-{unique}", std::process::id()));
        std::fs::create_dir(&directory).unwrap();
        let marker = directory.join("unexpected");
        let mut command = node("const {spawn}=require('node:child_process'); const c=spawn(process.execPath,['-e',`console.log('ready');setTimeout(()=>require('node:fs').writeFileSync(process.env.EINV_TEST_MARKER,'x'),800)`],{stdio:['ignore','pipe','ignore']});c.stdout.pipe(process.stdout);setTimeout(()=>process.exit(1),3000);");
        command
            .env("EINV_TEST_MARKER", &marker)
            .stdout(Stdio::piped());
        let mut child = command.spawn().unwrap();
        let job = process_job::attach(&child).unwrap();
        let mut output = std::io::BufReader::new(child.stdout.take().unwrap());
        let mut ready = String::new();
        output.read_line(&mut ready).unwrap();
        assert_eq!(ready.trim(), "ready");
        drop(job);
        child.wait().unwrap();
        thread::sleep(Duration::from_millis(1200));
        assert!(!marker.exists());
        std::fs::remove_dir(directory).unwrap();
    }
}
