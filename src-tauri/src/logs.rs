use crate::game::Game;
use std::fs::{self, File};
use std::io::{self, Read, Seek, SeekFrom};
use std::path::{Path, PathBuf};
use std::time::{Duration, Instant, SystemTime};

pub fn log_root() -> PathBuf {
    std::env::var_os("HEARTHSTONE_LOGS")
        .map(PathBuf::from)
        .unwrap_or_else(|| {
            let base = std::env::var_os("ProgramFiles(x86)")
                .unwrap_or_else(|| r"C:\Program Files (x86)".into());
            PathBuf::from(base).join("Hearthstone").join("Logs")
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
                *game = Game::default();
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
            self.partial.clear();
            self.suffix.clear();
            *game = Game::default();
            file.rewind()?;
            changed = true;
        }
        if self.offset == meta.len() {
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
        if self.partial.len() > 1024 * 1024 {
            self.partial.clear();
        }
        Ok(changed)
    }
}
