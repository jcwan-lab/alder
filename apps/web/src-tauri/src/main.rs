mod commands;
mod desktop_store;
mod feishu_personal;
mod profiles;
mod sidecar;
use commands::*;
use profiles::{
    forget_model_profile, get_model_profile, import_model_profile, list_model_profiles,
    set_model_effort, test_connection, ProfileStore,
};

use sidecar::{Answer, Disconnected, Health, Message, SampleReport, Sidecar};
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
        .setup(|app| {
            app.manage(ProfileStore::new(&app.config().identifier));
            app.manage(desktop_store::Store(app.path().app_data_dir()?));
            app.manage(feishu_personal::Personal::new(app.handle())?);
            app.manage(feishu_personal::polling::Polling::new(
                app.path().app_data_dir()?,
            ));
            app.manage(Sidecar::new(app.path().app_data_dir()?));
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            health,
            desktop_store::load_desktop,
            desktop_store::save_desktop,
            inspect_sample,
            choose_folder_label,
            test_connection,
            profiles::restore_connection,
            list_models,
            send_message,
            coordinate,
            feishu_personal::personal_feishu,
            feishu_personal::sources::personal_sources,
            feishu_personal::polling::feishu_polling,
            work_sessions,
            disconnect_model,
            start_run,
            get_run,
            list_runs,
            subscribe_run,
            get_artifact_page,
            pause_run,
            resume_run,
            cancel_run,
            desk_action,
            inspect_workspace,
            discard_workspace,
            delete_workspace,
            save_workspace,
            list_workspaces,
            save_project,
            delete_project,
            list_projects,
            suggest_memory,
            preview_memory,
            resolve_memory,
            list_preferences,
            save_preference,
            update_preference,
            forget_preference,
            set_memory_enabled,
            authorize_root,
            start_file_run,
            get_file_run,
            subscribe_file_run,
            resolve_decision,
            revise_plan,
            approve_plan,
            rollback_run,
            revoke_root,
            list_conversations,
            get_conversation,
            rename_conversation,
            delete_conversation,
            get_model_profile,
            list_model_profiles,
            import_model_profile,
            set_model_effort,
            forget_model_profile
        ])
        .build(tauri::generate_context!())
        .expect("Unable to initialize ALDER")
        .run(|app, event| {
            if matches!(event, tauri::RunEvent::Exit) {
                tauri::async_runtime::block_on(app.state::<Sidecar>().shutdown());
            }
        });
}

#[tauri::command]
async fn list_models(
    state: tauri::State<'_, Sidecar>,
    payload: sidecar::CatalogQuery,
) -> Result<sidecar::ModelCatalog, &'static str> {
    state.list_models(&payload).await
}

#[tauri::command]
async fn send_message(
    state: tauri::State<'_, Sidecar>,
    payload: Message,
    on_event: tauri::ipc::Channel<sidecar::StreamEvent>,
) -> Result<Answer, &'static str> {
    state
        .send_stream(&payload, move |event| {
            let _ = on_event.send(event);
        })
        .await
}

#[tauri::command]
async fn disconnect_model(
    state: tauri::State<'_, Sidecar>,
    payload: Option<sidecar::CatalogQuery>,
) -> Result<Disconnected, &'static str> {
    if let Some(q) = payload {
        state.disconnect_provider(&q).await
    } else {
        state.disconnect().await
    }
}

#[tauri::command]
async fn inspect_sample(state: tauri::State<'_, Sidecar>) -> Result<SampleReport, &'static str> {
    state.inspect_sample().await
}

/// Preview only. No path is retained, granted to Python, or sent to a model.
#[tauri::command]
fn choose_folder_label() -> Result<Option<String>, &'static str> {
    #[cfg(target_os = "macos")]
    {
        use objc2::MainThreadMarker;
        use objc2_app_kit::{NSModalResponseOK, NSOpenPanel};
        let panel = NSOpenPanel::openPanel(MainThreadMarker::new().ok_or("not_main_thread")?);
        panel.setCanChooseDirectories(true);
        panel.setCanChooseFiles(false);
        panel.setCanCreateDirectories(false);
        panel.setResolvesAliases(false);
        if panel.runModal() != NSModalResponseOK {
            return Ok(None);
        }
        Ok(panel
            .URL()
            .and_then(|url| url.lastPathComponent())
            .map(|name| name.to_string()))
    }
    #[cfg(not(target_os = "macos"))]
    Err("unsupported")
}

fn pick_folder() -> Result<Option<sidecar::filing::HostSelection>, &'static str> {
    #[cfg(target_os = "macos")]
    {
        use objc2::MainThreadMarker;
        use objc2_app_kit::{NSModalResponseOK, NSOpenPanel};
        let panel = NSOpenPanel::openPanel(MainThreadMarker::new().ok_or("not_main_thread")?);
        panel.setCanChooseDirectories(true);
        panel.setCanChooseFiles(false);
        panel.setCanCreateDirectories(false);
        panel.setResolvesAliases(false);
        if panel.runModal() != NSModalResponseOK {
            return Ok(None);
        }
        let path = panel
            .URL()
            .and_then(|u| u.path())
            .ok_or("invalid_folder")?
            .to_string();
        Ok(Some(sidecar::filing::HostSelection { path }))
    }
    #[cfg(not(target_os = "macos"))]
    Err("unsupported")
}

async fn pick_folder_async(
    app: &tauri::AppHandle,
) -> Result<Option<sidecar::filing::HostSelection>, &'static str> {
    let (tx, rx) = tokio::sync::oneshot::channel();
    app.run_on_main_thread(move || {
        let _ = tx.send(pick_folder());
    })
    .map_err(|_| "not_main_thread")?;
    rx.await.map_err(|_| "not_main_thread")?
}

/// Only an explicit native selection can mint a one-use folder reference.
#[tauri::command]
async fn authorize_root(
    app: tauri::AppHandle,
    state: tauri::State<'_, Sidecar>,
) -> Result<Option<sidecar::filing::Grant>, &'static str> {
    let Some(input) = pick_folder_async(&app).await? else {
        return Ok(None);
    };
    match state
        .request(sidecar::CommandKind::AuthorizeRoot(&input))
        .await?
    {
        sidecar::Response::Grant(grant) => Ok(Some(grant)),
        _ => Err("invalid_reply"),
    }
}

#[tauri::command]
async fn inspect_workspace(
    app: tauri::AppHandle,
    state: tauri::State<'_, Sidecar>,
) -> Result<Option<sidecar::workspaces::FolderPreview>, &'static str> {
    let Some(input) = pick_folder_async(&app).await? else {
        return Ok(None);
    };
    match state
        .request(sidecar::CommandKind::InspectWorkspace(&input))
        .await?
    {
        sidecar::Response::FolderPreview(preview) => Ok(Some(preview)),
        _ => Err("invalid_reply"),
    }
}

#[tauri::command]
async fn desk_action(
    app: tauri::AppHandle,
    state: tauri::State<'_, Sidecar>,
    mut payload: sidecar::desk::DeskRequest,
) -> Result<sidecar::desk::DeskResult, &'static str> {
    if matches!(payload.op.as_str(), "open" | "enable_auto") {
        payload.path = Some(pick_folder_async(&app).await?.ok_or("cancelled")?.path);
    }
    match state
        .request(sidecar::CommandKind::DeskAction(&payload))
        .await?
    {
        sidecar::Response::DeskResult(result) => Ok(result),
        _ => Err("invalid_reply"),
    }
}
