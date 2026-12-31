use crate::game::Game;
use std::fs::{self, File};
use std::io::{self, Read, Seek, SeekFrom};
use std::path::{Path, PathBuf};
use std::time::{Duration, Instant, SystemTime};

/// Where to read logs: the folder picked in the menu, else `HEARTHSTONE_LOGS`,
/// else the installed game.
pub fn locate(picked: Option<&Path>) -> Option<PathBuf> {
    if let Some(dir) = picked.filter(|p| p.is_dir()) {
        return Some(dir.to_owned());
    }
    if let Some(path) = std::env::var_os("HEARTHSTONE_LOGS") {
        return Some(path.into());
    }
    let base =
        std::env::var_os("ProgramFiles(x86)").unwrap_or_else(|| r"C:\Program Files (x86)".into());
    let mut installs = registered();
    installs.push(PathBuf::from(base).join("Hearthstone"));
    in_use(installs)
}

/// The log folder that was written to last. Moving the game leaves the old
/// folder behind, logs included. Session folders are compared, not Power.log:
/// deck trackers rename that one when the game exits.
pub fn in_use(installs: Vec<PathBuf>) -> Option<PathBuf> {
    let written = |dir: &PathBuf| {
        fs::read_dir(dir)
            .into_iter()
            .flatten()
            .filter_map(|entry| entry.ok()?.metadata().ok()?.modified().ok())
            .max()
    };
    installs
        .into_iter()
        .map(|install| install.join("Logs"))
        .filter(|logs| logs.is_dir())
        .max_by_key(written)
}

/// Install folders that Battle.net entered in the Windows list of programs.
#[cfg(windows)]
fn registered() -> Vec<PathBuf> {
    use std::os::windows::ffi::OsStringExt;
    use windows_sys::{w, Win32::System::Registry::*};
    let places = [
        (HKEY_LOCAL_MACHINE, RRF_SUBKEY_WOW6432KEY),
        (HKEY_LOCAL_MACHINE, RRF_SUBKEY_WOW6464KEY),
        (HKEY_CURRENT_USER, 0),
    ];
    let read = |(root, view)| {
        let mut text = [0u16; 1024];
        let mut bytes = size_of_val(&text) as u32;
        // SAFETY: the strings are constant and `bytes` is the size of `text`.
        let status = unsafe {
            RegGetValueW(
                root,
                w!(r"SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\Hearthstone"),
                w!("InstallLocation"),
                RRF_RT_REG_SZ | view,
                std::ptr::null_mut(),
                text.as_mut_ptr().cast(),
                &mut bytes,
            )
        };
        let end = text.iter().position(|&c| c == 0)?;
        (status == 0 && end > 0).then(|| std::ffi::OsString::from_wide(&text[..end]).into())
    };
    places.into_iter().filter_map(read).collect()
}
#[cfg(not(windows))]
fn registered() -> Vec<PathBuf> {
    Vec::new()
}

/// Find the log folder from whatever folder was picked: the game, its parent,
/// the logs or a single session.
pub fn logs_in(picked: &Path) -> Result<PathBuf, &'static str> {
    let named = |p: &Path, start: &str| {
        p.file_name()
            .is_some_and(|n| n.to_string_lossy().starts_with(start))
    };
    let is_game = |p: &Path| p.join("Hearthstone.exe").is_file();
    let is_logs = |p: &Path| {
        p.is_dir()
            && (p.join("Power.log").is_file()
                || (named(p, "Logs") && p.parent().is_some_and(is_game))
                || fs::read_dir(p)
                    .into_iter()
                    .flatten()
                    .flatten()
                    .any(|e| named(&e.path(), "Hearthstone_") && e.path().is_dir()))
    };
    // A session folder is only good until the game restarts, so use its parent.
    if let Some(parent) = picked.parent().filter(|_| named(picked, "Hearthstone_")) {
        if is_logs(parent) {
            return Ok(parent.to_owned());
        }
    }
    let game = picked.join("Hearthstone");
    [picked.join("Logs"), game.join("Logs"), picked.to_owned()]
        .into_iter()
        .find(|p| is_logs(p))
        .ok_or(if is_game(picked) || is_game(&game) {
            "这里还没有日志，先启动一次炉石再选"
        } else {
            "这个文件夹里没有炉石日志"
        })
}

fn newest(root: &Path) -> io::Result<Option<PathBuf>> {
    if root.is_file() {
        return Ok(Some(root.to_owned()));
    }
    let mut candidates = vec![root.join("Power.log")];
    for entry in fs::read_dir(root)? {
        let dir = entry?.path();
        if dir.is_dir() {
            candidates.push(dir.join("Power.log"));
        }
    }
    let mut latest = None;
    for path in candidates {
        match path.metadata() {
            Ok(meta) if meta.is_file() => {
                let key = (meta.modified()?, path);
                if latest.as_ref().is_none_or(|old| *old < key) {
                    latest = Some(key);
                }
            }
            Err(err) if err.kind() != io::ErrorKind::NotFound => return Err(err),
            _ => {}
        }
    }
    Ok(latest.map(|(_, path)| path))
}

const BATCH: u64 = 4 * 1024 * 1024;

// Skip earlier matches in long sessions when starting the overlay mid-game.
// Windows overlap so a CREATE_GAME packet can straddle the read boundary.
fn latest_game_start(file: &mut File, len: u64) -> io::Result<u64> {
    let mut end = len;
    let mut buf = vec![0; 256 * 1024];
    while end > 0 {
        let start = end.saturating_sub(buf.len() as u64);
        let block = &mut buf[..(end - start) as usize];
        file.seek(SeekFrom::Start(start))?;
        file.read_exact(block)?;
        let mut offset = block.len();
        for line in block.rsplit(|&b| b == b'\n') {
            offset -= line.len();
            if line.trim_ascii_end().ends_with(b"CREATE_GAME") {
                if let Ok(text) = std::str::from_utf8(line) {
                    if text
                        .split_once("GameState.DebugPrintPower() - ")
                        .is_some_and(|(_, s)| s.trim() == "CREATE_GAME")
                    {
                        return Ok(start + offset as u64);
                    }
                }
            }
            offset = offset.saturating_sub(1);
        }
        if start == 0 {
            break;
        }
        end = start + 256;
    }
    Ok(0)
}

#[derive(Default)]
pub struct Tail {
    pub path: Option<PathBuf>,
    pub generation: u64,
    /// False while catching up with what was already in the log.
    live: bool,
    offset: u64,
    created: Option<SystemTime>,
    partial: Vec<u8>,
    scan: Option<Instant>,
    // Match the last bytes on each read to detect in-place truncation and refill.
    suffix: Vec<u8>,
}

impl Tail {
    pub fn poll(&mut self, root: &Path, game: &mut Game) -> io::Result<bool> {
        let mut changed = false;
        if self
            .scan
            .is_none_or(|t| t.elapsed() >= Duration::from_secs(1))
        {
            let path = newest(root)?;
            if self.path != path {
                *self = Self {
                    path,
                    generation: self.generation + 1,
                    ..Default::default()
                };
                game.reset();
                changed = true;
            }
            self.scan = Some(Instant::now());
        }
        let Some(path) = &self.path else {
            return Ok(changed);
        };
        let mut file = File::open(path)?;
        let meta = file.metadata()?;
        let created = meta.created().ok();
        let mut reset = meta.len() < self.offset || created != self.created;
        if !reset && self.offset > 0 {
            file.seek(SeekFrom::Start(self.offset - self.suffix.len() as u64))?;
            let mut check = [0; 64];
            file.read_exact(&mut check[..self.suffix.len()])?;
            reset = check[..self.suffix.len()] != self.suffix;
        }
        if reset {
            self.generation += 1;
            self.offset = 0;
            self.created = created;
            self.live = false;
            self.partial.clear();
            self.suffix.clear();
            game.reset();
            file.rewind()?;
            changed = true;
        }
        if self.offset == meta.len() {
            self.live = true;
            return Ok(changed);
        }
        if self.offset == 0 && meta.len() > BATCH {
            let start = latest_game_start(&mut file, meta.len())?;
            file.seek(SeekFrom::Start(start))?;
            self.offset = start;
        }
        let mut bytes = Vec::new();
        file.take(BATCH).read_to_end(&mut bytes)?;
        self.offset += bytes.len() as u64;
        self.suffix
            .extend_from_slice(&bytes[bytes.len().saturating_sub(64)..]);
        self.suffix.drain(..self.suffix.len().saturating_sub(64));
        self.partial.extend_from_slice(&bytes);
        if let Some(end) = self.partial.iter().rposition(|&b| b == b'\n') {
            for line in String::from_utf8_lossy(&self.partial[..=end]).lines() {
                game.line(line);
            }
            self.partial.drain(..=end);
            changed = true;
        }
        if !self.live {
            // Old news: keep the resulting state, but do not react to it.
            game.skip_signals();
            self.live = self.offset >= meta.len();
        }
        if self.partial.len() > 1024 * 1024 {
            self.partial.clear();
        }
        Ok(changed)
    }
}
