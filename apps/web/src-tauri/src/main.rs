mod sidecar;

use sidecar::{Health, Sidecar};
use tauri::Manager;

#[tauri::command]
async fn health(state: tauri::State<'_, Sidecar>) -> Result<Health, &'static str> {
    state.health().await
}

fn main() {
    // Exercise the actual packaged executable and its sibling without opening a WebView.
    if std::env::args_os().nth(1).as_deref() == Some(std::ffi::OsStr::new("--check-sidecar")) {
        let result = tauri::async_runtime::block_on(async {
            let sidecar = Sidecar::default();
            let result = sidecar.health().await;
            sidecar.shutdown().await;
            result
        });
        match result {
            Ok(health) => println!("{}", serde_json::to_string(&health).unwrap()),
            Err(code) => {
                eprintln!("{code}");
                std::process::exit(1);
            }
        }
        return;
    }

    tauri::Builder::default()
        .manage(Sidecar::default())
        .invoke_handler(tauri::generate_handler![health])
        .build(tauri::generate_context!())
        .expect("Unable to initialize ALDER")
        .run(|app, event| {
            if matches!(event, tauri::RunEvent::Exit) {
                tauri::async_runtime::block_on(app.state::<Sidecar>().shutdown());
            }
        });
}
