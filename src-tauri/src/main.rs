#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]
mod game;
mod logs;
#[cfg(test)]
mod tests;

use game::{Game, View};
use logs::{locate, logs_in, Tail};
use serde::Serialize;
use std::path::PathBuf;
use std::sync::Mutex;
use std::time::{Duration, Instant};
use tauri::{Manager, PhysicalPosition, PhysicalSize, State, WebviewWindow};

/// Window size in logical pixels at scale 1. The stage in `ui/app.js` fills it.
const SIZE: (f64, f64) = (300.0, 340.0);

#[derive(Default)]
struct Monitor {
    game: Game,
    tail: Tail,
    /// Log folder chosen in the menu. The UI remembers it.
    picked: Option<PathBuf>,
    root: Option<PathBuf>,
    error: Option<String>,
}
#[derive(Serialize)]
struct Report {
    path: String,
    /// The log folder exists.
    found: bool,
    /// It has a Power.log.
    connected: bool,
    error: Option<String>,
    #[serde(flatten)]
    game: View,
}

/// Parts of the window that take the mouse, as fractions of its size
/// `[left, top, right, bottom]`. Everywhere else clicks go to the game.
#[derive(Default)]
struct Hotspots(Mutex<Vec<[f64; 4]>>);

#[tauri::command]
fn snapshot(state: State<'_, Mutex<Monitor>>, since: u64, seat: Option<u8>) -> Report {
    let m = state.lock().unwrap();
    Report {
        path: m
            .tail
            .path
            .as_ref()
            .or(m.root.as_ref())
            .map(|p| p.display().to_string())
            .unwrap_or_default(),
        found: m.root.as_ref().is_some_and(|p| p.exists()),
        connected: m.tail.path.is_some(),
        error: m.error.clone(),
        game: m.game.view(seat.filter(|p| matches!(p, 1 | 2)), since),
    }
}

/// Read this log folder, or find it automatically. Returns the folder in use.
#[tauri::command]
fn use_logs(state: State<'_, Mutex<Monitor>>, path: Option<PathBuf>) -> Option<PathBuf> {
    let mut m = state.lock().unwrap();
    m.picked = path;
    m.root = locate(m.picked.as_deref());
    m.root.clone()
}

/// Ask for a log folder. `None` if the dialog was cancelled.
/// Async, so that the dialog does not run on (and freeze) the UI thread.
#[tauri::command]
async fn pick_logs(window: WebviewWindow) -> Result<Option<PathBuf>, String> {
    let root = window
        .state::<Mutex<Monitor>>()
        .lock()
        .unwrap()
        .root
        .clone();
    match ask_folder(&window, root) {
        Some(dir) => Ok(Some(logs_in(&dir)?)),
        None => Ok(None),
    }
}

#[cfg(windows)]
fn ask_folder(window: &WebviewWindow, start: Option<PathBuf>) -> Option<PathBuf> {
    let dialog = rfd::FileDialog::new()
        .set_title("选择炉石的安装文件夹，或其中的 Logs 文件夹")
        .set_parent(window);
    match start.filter(|p| p.is_dir()) {
        Some(dir) => dialog.set_directory(dir),
        None => dialog,
    }
    .pick_folder()
}

#[cfg(not(windows))]
fn ask_folder(_: &WebviewWindow, _: Option<PathBuf>) -> Option<PathBuf> {
    None
}

#[tauri::command]
fn hotspots(state: State<'_, Hotspots>, areas: Vec<[f64; 4]>) {
    *state.0.lock().unwrap() = areas;
}

/// Size and position the window, then show it. Without a position it goes to the
/// lower right corner. It always ends up fully inside a monitor.
#[tauri::command]
fn place(window: WebviewWindow, scale: f64, at: Option<(i32, i32)>) -> tauri::Result<()> {
    let monitors = window.available_monitors()?;
    let holds = |m: &&tauri::Monitor| {
        let (p, s) = (m.position(), m.size());
        at.is_some_and(|(x, y)| {
            (p.x..p.x + s.width as i32).contains(&x) && (p.y..p.y + s.height as i32).contains(&y)
        })
    };
    let found = monitors.iter().find(holds).cloned();
    let at = at.filter(|_| found.is_some());
    if let Some(screen) = found.or(window.primary_monitor()?) {
        let area = screen.work_area();
        let factor = screen.scale_factor() * scale.clamp(0.5, 2.0);
        let (w, h) = ((SIZE.0 * factor) as i32, (SIZE.1 * factor) as i32);
        let (left, top) = (area.position.x, area.position.y);
        let right = (left + area.size.width as i32 - w).max(left);
        let bottom = (top + area.size.height as i32 - h).max(top);
        let (x, y) = at.unwrap_or((right, bottom));
        window.set_size(PhysicalSize::new(w as u32, h as u32))?;
        window.set_position(PhysicalPosition::new(
            x.clamp(left, right),
            y.clamp(top, bottom),
        ))?;
    }
    window.show()
}

#[cfg(windows)]
fn restore_overlay(window: &WebviewWindow) {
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
fn restore_overlay(window: &WebviewWindow) {
    let _ = window.unminimize();
}

fn watch(window: WebviewWindow) {
    let mut located: Option<Instant> = None;
    loop {
        let restore = {
            let state = window.state::<Mutex<Monitor>>();
            let mut m = state.lock().unwrap();
            let last = m.game.serial;
            let generation = m.tail.generation;
            let was_live = m.game.active();
            // The game can be installed or moved while we are running.
            if located.is_none_or(|t| t.elapsed() >= Duration::from_secs(2)) {
                m.root = locate(m.picked.as_deref());
                located = Some(Instant::now());
            }
            let Monitor {
                tail, game, root, ..
            } = &mut *m;
            let error = root
                .as_ref()
                .and_then(|root| tail.poll(root, game).err())
                .map(|e| e.to_string());
            m.error = error;
            m.game.active()
                && (last != m.game.serial || generation != m.tail.generation || !was_live)
        };
        if restore && window.is_minimized().unwrap_or(false) {
            restore_overlay(&window);
        }
        std::thread::sleep(Duration::from_millis(200));
    }
}

/// Is the mouse over one of the areas of a window at `origin` with this `size`?
fn touches(areas: &[[f64; 4]], mouse: (f64, f64), origin: (f64, f64), size: (f64, f64)) -> bool {
    let x = (mouse.0 - origin.0) / size.0.max(1.0);
    let y = (mouse.1 - origin.1) / size.1.max(1.0);
    areas
        .iter()
        .any(|[l, t, r, b]| (*l..*r).contains(&x) && (*t..*b).contains(&y))
}

/// Let the mouse through to the game unless it is over the character. A window
/// that ignores the mouse gets no events, so its position has to be polled.
fn pass_clicks(window: WebviewWindow) {
    let mut ignoring = false;
    loop {
        let look = || -> tauri::Result<bool> {
            let mouse = window.cursor_position()?;
            let origin = window.inner_position()?;
            let size = window.inner_size()?;
            Ok(touches(
                &window.state::<Hotspots>().0.lock().unwrap(),
                (mouse.x, mouse.y),
                (origin.x.into(), origin.y.into()),
                (size.width.into(), size.height.into()),
            ))
        };
        // The position is unavailable on the lock screen. Never block the game.
        let over = look().unwrap_or(false);
        if over == ignoring && window.set_ignore_cursor_events(!over).is_ok() {
            ignoring = !over;
        }
        std::thread::sleep(Duration::from_millis(40));
    }
}

fn main() {
    tauri::Builder::default()
        .manage(Mutex::new(Monitor::default()))
        .manage(Hotspots::default())
        .invoke_handler(tauri::generate_handler![
            snapshot, use_logs, pick_logs, hotspots, place
        ])
        .setup(|app| {
            let window = app.get_webview_window("main").unwrap();
            let overlay = window.clone();
            std::thread::spawn(move || watch(overlay));
            std::thread::spawn(move || pass_clicks(window));
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("启动桌面伴侣失败");
}
