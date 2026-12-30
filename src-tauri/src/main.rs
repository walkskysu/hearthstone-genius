#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]
mod game;
mod logs;
#[cfg(test)]
mod tests;

use game::{Game, View};
use logs::{log_root, Tail};
use serde::Serialize;
use std::sync::Mutex;
use std::time::Duration;
use tauri::{Manager, PhysicalPosition, PhysicalSize, State};

#[derive(Default)]
struct Monitor {
    game: Game,
    tail: Tail,
    revision: u64,
    match_id: u64,
    error: Option<String>,
}
#[derive(Serialize)]
struct Report {
    revision: u64,
    #[serde(rename = "matchId")]
    match_id: u64,
    path: String,
    connected: bool,
    error: Option<String>,
    game: View,
}

#[tauri::command]
fn snapshot(
    state: State<'_, Mutex<Monitor>>,
    revision: Option<u64>,
    seat: Option<u8>,
) -> Option<Report> {
    let m = state.lock().unwrap();
    if revision == Some(m.revision) {
        return None;
    }
    Some(Report {
        revision: m.revision,
        match_id: m.match_id,
        path: m
            .tail
            .path
            .clone()
            .unwrap_or_else(log_root)
            .display()
            .to_string(),
        connected: m.tail.path.is_some(),
        error: m.error.clone(),
        game: m.game.view(seat.filter(|p| matches!(p, 1 | 2))),
    })
}

#[tauri::command]
fn demo() -> View {
    let mut game = Game::default();
    for line in include_str!("../../fixtures/demo.power").lines() {
        game.line(line);
    }
    game.view(None)
}

#[cfg(windows)]
fn restore_overlay(window: &tauri::WebviewWindow) {
    use windows_sys::Win32::UI::WindowsAndMessaging::{ShowWindowAsync, SW_SHOWNOACTIVATE};
    if let Ok(handle) = window.hwnd() {
        // SAFETY: this is our own Tauri window. Ask its UI thread to restore
        // it without activating it or taking keyboard focus from the game.
        unsafe {
            ShowWindowAsync(handle.0, SW_SHOWNOACTIVATE);
        }
    }
}

#[cfg(not(windows))]
fn restore_overlay(window: &tauri::WebviewWindow) {
    let _ = window.unminimize();
}

fn watch(window: tauri::WebviewWindow) {
    let root = log_root();
    loop {
        let restore = {
            let state = window.state::<Mutex<Monitor>>();
            let mut m = state.lock().unwrap();
            let last = m.game.serial;
            let generation = m.tail.generation;
            let was_live = m.game.active();
            let Monitor { tail, game, .. } = &mut *m;
            let (changed, error) = match tail.poll(&root, game) {
                Ok(changed) => (changed, None),
                Err(err) => (false, Some(err.to_string())),
            };
            if changed || m.error != error {
                m.revision += 1;
                m.error = error;
            }
            let new_match = last != m.game.serial
                || generation != m.tail.generation
                || (!was_live && m.game.active());
            if new_match {
                m.match_id += 1;
            }
            m.game.active() && new_match
        };
        if restore && window.is_minimized().unwrap_or(false) {
            restore_overlay(&window);
        }
        std::thread::sleep(Duration::from_millis(200));
    }
}

fn main() {
    tauri::Builder::default()
        .manage(Mutex::new(Monitor::default()))
        .invoke_handler(tauri::generate_handler![snapshot, demo])
        .setup(|app| {
            let window = app.get_webview_window("main").unwrap();
            if let Some(screen) = window.primary_monitor()? {
                let area = screen.work_area();
                let scale = screen.scale_factor();
                let w = (364.0 * scale) as u32;
                let h = ((708.0 * scale) as u32).min(area.size.height.saturating_sub(32));
                window.set_size(PhysicalSize::new(w, h))?;
                let x = area.position.x + area.size.width.saturating_sub(w + 16) as i32;
                let y = area.position.y + (area.size.height - h) as i32 / 2;
                window.set_position(PhysicalPosition::new(x, y))?;
            }
            window.show()?;
            std::thread::spawn(move || watch(window));
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("启动悬浮窗失败");
}
