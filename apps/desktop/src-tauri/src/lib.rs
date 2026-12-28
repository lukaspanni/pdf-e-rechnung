mod sidecar;

use tauri::{Manager, RunEvent};

#[tauri::command]
fn open_devtools(window: tauri::WebviewWindow) {
    window.open_devtools();
}

#[tauri::command]
async fn generate_einvoice(
    app: tauri::AppHandle,
    pdf: Vec<u8>,
    invoice: String,
) -> Result<Vec<u8>, String> {
    let resource = app
        .path()
        .resource_dir()
        .map_err(|_| sidecar::UNAVAILABLE.to_string())?;
    let processes = app.state::<sidecar::Processes>().inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        sidecar::generate(processes, resource, pdf, invoice)
    })
    .await
    .map_err(|_| sidecar::UNAVAILABLE.to_string())?
}

#[tauri::command]
fn pdfa_validation_available(app: tauri::AppHandle) -> Result<bool, String> {
    let resource = app
        .path()
        .resource_dir()
        .map_err(|_| sidecar::UNAVAILABLE.to_string())?;
    sidecar::pdfa_validation_enabled(&resource).map_err(|_| sidecar::UNAVAILABLE.to_string())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let app = tauri::Builder::default()
        .manage(sidecar::Processes::default())
        .invoke_handler(tauri::generate_handler![
            open_devtools,
            generate_einvoice,
            pdfa_validation_available
        ])
        .build(tauri::generate_context!())
        .expect("error while building Tauri application");

    app.run(|handle, event| {
        if let RunEvent::Exit = event {
            handle.state::<sidecar::Processes>().shutdown();
        }
    });
}
