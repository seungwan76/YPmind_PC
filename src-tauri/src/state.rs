use base64::{engine::general_purpose::STANDARD as BASE64, Engine as _};
use chrono::Utc;
use regex::Regex;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex, OnceLock, RwLock};
use tokio::sync::oneshot;

pub const ENV_KEY: &str = "GEMINI_API_KEY";
pub const APP_VERSION: &str = env!("CARGO_PKG_VERSION");

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PersistedMindmap {
    pub markdown: String,
    pub document_title: String,
    #[serde(default)]
    pub saved_at: String,
}

#[derive(Debug, Clone)]
struct YpimgEntry {
    file_path: PathBuf,
    mime: String,
    data_url: Option<String>,
}

struct YpimgInner {
    dir_exists_confirmed: bool,
    dir_scanned: bool,
    index: HashMap<String, YpimgEntry>,
}

struct MindmapCache {
    in_memory: Option<PersistedMindmap>,
    disk_hydrated: bool,
    dirty: bool,
    last_disk_payload_key: String,
}

pub struct AppState {
    pub data_dir: PathBuf,
    pub persist_debounce_ms: u64,
    api_key: RwLock<String>,
    api_base_url: RwLock<String>,
    ypimg: Mutex<YpimgInner>,
    mindmap: Mutex<MindmapCache>,
    flush_generation: AtomicU64,
    pub http_client: reqwest::Client,
    pub key_dialog_waiter: Mutex<Option<oneshot::Sender<Option<String>>>>,
    last_save_dir: Mutex<Option<PathBuf>>,
}

fn data_url_regex() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r"^data:image/([a-zA-Z0-9+.-]+);base64,(.+)$").unwrap())
}

fn env_line_regex() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r"(?m)^\s*(export\s+)?GEMINI_API_KEY\s*=.*$").unwrap())
}

pub fn mime_from_ext(ext: &str) -> Option<&'static str> {
    match ext.to_ascii_lowercase().as_str() {
        ".png" => Some("image/png"),
        ".jpg" | ".jpeg" => Some("image/jpeg"),
        ".webp" => Some("image/webp"),
        ".gif" => Some("image/gif"),
        ".svg" => Some("image/svg+xml"),
        _ => None,
    }
}

pub fn sanitize_ypimg_id(raw: &str) -> String {
    let mut s = raw.trim().to_string();
    // Strip ypimg:// prefix (case-insensitive)
    if s.len() >= 8 && s[..8].eq_ignore_ascii_case("ypimg://") {
        s = s[8..].to_string();
    } else if s.len() >= 8
        && s[..2] == *"./"
        && s[2..8].eq_ignore_ascii_case("ypimg/")
    {
        s = s[8..].to_string();
    } else if s.len() >= 8
        && s[..2] == *".\\"
        && s[2..8].eq_ignore_ascii_case("ypimg\\")
    {
        s = s[8..].to_string();
    } else if s.len() >= 6
        && (s[..6].eq_ignore_ascii_case("ypimg/") || s[..6].eq_ignore_ascii_case("ypimg\\"))
    {
        s = s[6..].to_string();
    }

    // Strip known image extensions
    let lower = s.to_ascii_lowercase();
    for ext in [".png", ".jpeg", ".jpg", ".gif", ".webp", ".svg"] {
        if lower.ends_with(ext) {
            s.truncate(s.len() - ext.len());
            break;
        }
    }

    s.chars()
        .filter(|c| c.is_ascii_alphanumeric() || *c == '_' || *c == '-')
        .collect()
}

fn make_payload_key(title: &str, markdown: &str) -> String {
    format!("{title}\0{markdown}")
}

impl AppState {
    pub fn new(data_dir: PathBuf, persist_debounce_ms: u64) -> Arc<Self> {
        let http_client = reqwest::Client::builder()
            .user_agent("aistudio-build")
            .timeout(std::time::Duration::from_secs(600))
            .build()
            .expect("failed to build reqwest client");

        let state = Arc::new(Self {
            data_dir,
            persist_debounce_ms,
            api_key: RwLock::new(String::new()),
            api_base_url: RwLock::new(String::new()),
            ypimg: Mutex::new(YpimgInner {
                dir_exists_confirmed: false,
                dir_scanned: false,
                index: HashMap::new(),
            }),
            mindmap: Mutex::new(MindmapCache {
                in_memory: None,
                disk_hydrated: false,
                dirty: false,
                last_disk_payload_key: String::new(),
            }),
            flush_generation: AtomicU64::new(0),
            http_client,
            key_dialog_waiter: Mutex::new(None),
            last_save_dir: Mutex::new(None),
        });

        // Pre-load API key from .env next to executable
        let initial_key = state.read_key_from_env_file();
        if !initial_key.is_empty() {
            if let Ok(mut guard) = state.api_key.write() {
                *guard = initial_key;
            }
        }

        // Ensure ypimg directory exists lazily without scanning all files yet
        state.ensure_ypimg_dir();
        state
    }

    pub fn env_path(&self) -> PathBuf {
        self.data_dir.join(".env")
    }

    pub fn ypimg_dir(&self) -> PathBuf {
        self.data_dir.join("ypimg")
    }

    pub fn last_mindmap_path(&self) -> PathBuf {
        self.data_dir.join(".last_mindmap.json")
    }

    pub fn get_last_save_dir(&self) -> Option<PathBuf> {
        self.last_save_dir.lock().ok().and_then(|g| g.clone())
    }

    pub fn set_last_save_dir(&self, dir: PathBuf) {
        if dir.is_dir() {
            if let Ok(mut guard) = self.last_save_dir.lock() {
                *guard = Some(dir);
            }
        }
    }

    pub fn set_api_base_url(&self, url: String) {
        if let Ok(mut guard) = self.api_base_url.write() {
            *guard = url;
        }
    }

    pub fn get_api_base_url(&self) -> String {
        self.api_base_url
            .read()
            .map(|g| g.clone())
            .unwrap_or_default()
    }

    pub fn get_api_key(&self) -> String {
        if let Ok(guard) = self.api_key.read() {
            if !guard.trim().is_empty() {
                return guard.trim().to_string();
            }
        }
        let from_file = self.read_key_from_env_file();
        if !from_file.is_empty() {
            if let Ok(mut guard) = self.api_key.write() {
                *guard = from_file.clone();
            }
            return from_file;
        }
        std::env::var(ENV_KEY).unwrap_or_default().trim().to_string()
    }

    pub fn set_api_key(&self, key: &str) -> Result<PathBuf, String> {
        let trimmed = key.trim().trim_matches(|c| c == '"' || c == '\'').to_string();
        if let Ok(mut guard) = self.api_key.write() {
            *guard = trimmed.clone();
        }
        let path = self.save_key_to_env_file(&trimmed)?;
        Ok(path)
    }

    pub fn read_key_from_env_file(&self) -> String {
        let file = self.env_path();
        let Ok(raw) = fs::read_to_string(&file) else {
            return String::new();
        };
        let cleaned = raw.strip_prefix('\u{FEFF}').unwrap_or(&raw);
        for line in cleaned.lines() {
            let trimmed = line.trim();
            if trimmed.is_empty() || trimmed.starts_with('#') {
                continue;
            }
            let without_export = trimmed
                .strip_prefix("export ")
                .unwrap_or(trimmed)
                .trim_start();
            if let Some(rest) = without_export.strip_prefix(ENV_KEY) {
                let rest = rest.trim_start();
                if let Some(val) = rest.strip_prefix('=') {
                    let val = val.trim();
                    let unquoted = if (val.starts_with('"') && val.ends_with('"') && val.len() >= 2)
                        || (val.starts_with('\'') && val.ends_with('\'') && val.len() >= 2)
                    {
                        val[1..val.len() - 1].replace("\\\"", "\"")
                    } else {
                        val.to_string()
                    };
                    return unquoted.trim().to_string();
                }
            }
        }
        String::new()
    }

    pub fn save_key_to_env_file(&self, key: &str) -> Result<PathBuf, String> {
        let file = self.env_path();
        let escaped = key.replace('"', "\\\"");
        let line = format!("{ENV_KEY}=\"{escaped}\"");

        if file.exists() {
            let raw = fs::read_to_string(&file).map_err(|e| format!("Failed to read .env: {e}"))?;
            let cleaned = raw.strip_prefix('\u{FEFF}').unwrap_or(&raw);
            let next = if env_line_regex().is_match(cleaned) {
                env_line_regex().replace(cleaned, line.as_str()).into_owned()
            } else {
                let sep = if !cleaned.is_empty() && !cleaned.ends_with('\n') {
                    "\n"
                } else {
                    ""
                };
                format!("{cleaned}{sep}{line}\n")
            };
            fs::write(&file, next).map_err(|e| format!("Failed to write .env: {e}"))?;
        } else {
            if let Some(parent) = file.parent() {
                let _ = fs::create_dir_all(parent);
            }
            fs::write(&file, format!("{line}\n")).map_err(|e| format!("Failed to write .env: {e}"))?;
        }
        Ok(file)
    }

    // -------------------------------------------------------------------------
    // ypimg storage
    // -------------------------------------------------------------------------

    fn ensure_ypimg_dir(&self) {
        let mut guard = self.ypimg.lock().unwrap();
        Self::ensure_ypimg_dir_locked(&self.ypimg_dir(), &mut guard);
    }

    fn ensure_ypimg_dir_locked(ypimg_dir: &Path, inner: &mut YpimgInner) {
        if inner.dir_exists_confirmed {
            return;
        }
        if !ypimg_dir.exists() {
            let _ = fs::create_dir_all(ypimg_dir);
        }
        if ypimg_dir.exists() {
            inner.dir_exists_confirmed = true;
        }
    }

    fn ensure_dir_scanned_locked(ypimg_dir: &Path, inner: &mut YpimgInner) {
        if inner.dir_scanned {
            return;
        }
        inner.dir_scanned = true;
        Self::ensure_ypimg_dir_locked(ypimg_dir, inner);
        let Ok(entries) = fs::read_dir(ypimg_dir) else {
            return;
        };
        for entry in entries.flatten() {
            let path = entry.path();
            if !path.is_file() {
                continue;
            }
            let Some(ext_os) = path.extension().and_then(|s| s.to_str()) else {
                continue;
            };
            let ext_dot = format!(".{}", ext_os.to_ascii_lowercase());
            let Some(mime) = mime_from_ext(&ext_dot) else {
                continue;
            };
            let Some(stem) = path.file_stem().and_then(|s| s.to_str()) else {
                continue;
            };
            let safe_id = sanitize_ypimg_id(stem);
            if safe_id.is_empty() || inner.index.contains_key(&safe_id) {
                continue;
            }
            inner.index.insert(
                safe_id,
                YpimgEntry {
                    file_path: path,
                    mime: mime.to_string(),
                    data_url: None,
                },
            );
        }
    }

    pub fn save_single_image(&self, token_or_id: &str, data_url: &str) -> bool {
        let safe_id = sanitize_ypimg_id(token_or_id);
        if safe_id.is_empty() {
            return false;
        }
        let trimmed = data_url.trim();
        let ypimg_dir = self.ypimg_dir();

        let mut inner = self.ypimg.lock().unwrap();
        Self::ensure_dir_scanned_locked(&ypimg_dir, &mut inner);

        if let Some(existing) = inner.index.get_mut(&safe_id) {
            if existing.data_url.is_none() && trimmed.starts_with("data:image/") {
                existing.data_url = Some(trimmed.to_string());
            }
            return true;
        }

        let Some(caps) = data_url_regex().captures(trimmed) else {
            return false;
        };
        let mime_subtype = caps.get(1).map(|m| m.as_str().to_ascii_lowercase()).unwrap_or_default();
        let base64_data = caps.get(2).map(|m| m.as_str()).unwrap_or_default();

        let ext = if mime_subtype == "jpeg" || mime_subtype == "jpg" {
            ".jpg"
        } else if mime_subtype == "webp" {
            ".webp"
        } else if mime_subtype == "gif" {
            ".gif"
        } else if mime_subtype.contains("svg") {
            ".svg"
        } else {
            ".png"
        };
        let mime = mime_from_ext(ext).unwrap_or("image/png").to_string();

        inner.dir_exists_confirmed = false;
        Self::ensure_ypimg_dir_locked(&ypimg_dir, &mut inner);

        let file_path = ypimg_dir.join(format!("{safe_id}{ext}"));
        if !file_path.exists() {
            let Ok(bytes) = BASE64.decode(base64_data) else {
                return false;
            };
            if fs::write(&file_path, bytes).is_err() {
                return false;
            }
        }

        inner.index.insert(
            safe_id,
            YpimgEntry {
                file_path,
                mime,
                data_url: Some(trimmed.to_string()),
            },
        );
        true
    }

    pub fn save_image_store(&self, image_store: &HashMap<String, String>) -> usize {
        let mut count = 0;
        for (token, data_url) in image_store {
            if data_url.starts_with("data:image/") && self.save_single_image(token, data_url) {
                count += 1;
            }
        }
        count
    }

    pub fn read_images_from_dir(&self) -> HashMap<String, String> {
        let ypimg_dir = self.ypimg_dir();
        let mut inner = self.ypimg.lock().unwrap();
        Self::ensure_dir_scanned_locked(&ypimg_dir, &mut inner);

        let mut store = HashMap::new();
        let mut dead_keys = Vec::new();

        for (safe_id, entry) in inner.index.iter_mut() {
            if entry.data_url.is_none() {
                match fs::read(&entry.file_path) {
                    Ok(bytes) => {
                        let b64 = BASE64.encode(bytes);
                        entry.data_url = Some(format!("data:{};base64,{b64}", entry.mime));
                    }
                    Err(_) => {
                        dead_keys.push(safe_id.clone());
                        continue;
                    }
                }
            }
            if let Some(ref url) = entry.data_url {
                store.insert(format!("ypimg://{safe_id}"), url.clone());
            }
        }

        for k in dead_keys {
            inner.index.remove(&k);
        }

        store
    }

    pub fn find_ypimg_file_by_id(&self, raw_id: &str) -> Option<(PathBuf, String)> {
        let safe_id = sanitize_ypimg_id(raw_id);
        if safe_id.is_empty() {
            return None;
        }
        let ypimg_dir = self.ypimg_dir();
        let mut inner = self.ypimg.lock().unwrap();
        Self::ensure_dir_scanned_locked(&ypimg_dir, &mut inner);

        if let Some(entry) = inner.index.get(&safe_id) {
            return Some((entry.file_path.clone(), entry.mime.clone()));
        }

        // Fallback lookup in case a file was added externally at runtime
        for ext in [".png", ".jpg", ".jpeg", ".webp", ".gif", ".svg"] {
            let candidate = ypimg_dir.join(format!("{safe_id}{ext}"));
            if candidate.is_file() {
                let mime = mime_from_ext(ext).unwrap_or("image/png").to_string();
                inner.index.insert(
                    safe_id,
                    YpimgEntry {
                        file_path: candidate.clone(),
                        mime: mime.clone(),
                        data_url: None,
                    },
                );
                return Some((candidate, mime));
            }
        }
        None
    }

    // -------------------------------------------------------------------------
    // .last_mindmap.json cache & deferred persistence
    // -------------------------------------------------------------------------

    pub fn hydrate_mindmap_from_disk_once(&self) {
        {
            let guard = self.mindmap.lock().unwrap();
            if guard.disk_hydrated {
                return;
            }
        }

        let path = self.last_mindmap_path();
        let mut loaded_mindmap: Option<PersistedMindmap> = None;
        let mut loaded_key = String::new();
        let mut legacy_images: Option<HashMap<String, String>> = None;
        let mut should_slim_legacy = false;

        if path.exists() {
            if let Ok(raw) = fs::read_to_string(&path) {
                if let Ok(val) = serde_json::from_str::<serde_json::Value>(&raw) {
                    if let Some(img_obj) = val.get("imageStore").and_then(|v| v.as_object()) {
                        if !img_obj.is_empty() {
                            let mut map = HashMap::new();
                            for (k, v) in img_obj {
                                if let Some(s) = v.as_str() {
                                    map.insert(k.clone(), s.to_string());
                                }
                            }
                            if !map.is_empty() {
                                legacy_images = Some(map);
                                should_slim_legacy = true;
                            }
                        }
                    }

                    if let Some(md) = val.get("markdown").and_then(|v| v.as_str()) {
                        if !md.trim().is_empty() {
                            let title = val
                                .get("documentTitle")
                                .and_then(|v| v.as_str())
                                .filter(|s| !s.is_empty())
                                .unwrap_or("마인드맵")
                                .to_string();
                            let saved_at = val
                                .get("savedAt")
                                .and_then(|v| v.as_str())
                                .map(|s| s.to_string())
                                .unwrap_or_else(|| Utc::now().to_rfc3339());
                            loaded_key = make_payload_key(&title, md);
                            loaded_mindmap = Some(PersistedMindmap {
                                markdown: md.to_string(),
                                document_title: title,
                                saved_at,
                            });
                        }
                    }
                }
            }
        }

        if let Some(imgs) = legacy_images {
            self.save_image_store(&imgs);
        }

        let slim_snapshot = {
            let mut guard = self.mindmap.lock().unwrap();
            if guard.disk_hydrated {
                return;
            }
            guard.disk_hydrated = true;
            if let Some(mm) = loaded_mindmap {
                guard.in_memory = Some(mm.clone());
                guard.last_disk_payload_key = loaded_key;
                if should_slim_legacy {
                    Some(mm)
                } else {
                    None
                }
            } else {
                None
            }
        };

        if let Some(mm) = slim_snapshot {
            if let Ok(json) = serde_json::to_string_pretty(&mm) {
                let _ = fs::write(&path, json);
            }
        }
    }

    pub fn read_persisted_mindmap(
        &self,
        include_images: bool,
    ) -> Option<(String, String, Option<HashMap<String, String>>)> {
        self.hydrate_mindmap_from_disk_once();
        let mm = {
            let guard = self.mindmap.lock().unwrap();
            guard.in_memory.clone()
        }?;
        if mm.markdown.trim().is_empty() {
            return None;
        }
        let images = if include_images {
            Some(self.read_images_from_dir())
        } else {
            None
        };
        Some((mm.markdown, mm.document_title, images))
    }

    pub fn flush_mindmap_sync(&self) {
        self.flush_generation.fetch_add(1, Ordering::SeqCst);
        let (snapshot, key) = {
            let mut guard = self.mindmap.lock().unwrap();
            if !guard.dirty {
                return;
            }
            let Some(ref mm) = guard.in_memory else {
                return;
            };
            let key = make_payload_key(&mm.document_title, &mm.markdown);
            if key == guard.last_disk_payload_key {
                guard.dirty = false;
                return;
            }
            (mm.clone(), key)
        };

        let path = self.last_mindmap_path();
        if let Ok(json) = serde_json::to_string_pretty(&snapshot) {
            if fs::write(&path, json).is_ok() {
                let mut guard = self.mindmap.lock().unwrap();
                guard.last_disk_payload_key = key.clone();
                if let Some(ref cur) = guard.in_memory {
                    if make_payload_key(&cur.document_title, &cur.markdown) == key {
                        guard.dirty = false;
                    }
                }
            }
        }
    }

    pub async fn flush_mindmap_async(&self) {
        self.flush_generation.fetch_add(1, Ordering::SeqCst);
        let (snapshot, key) = {
            let mut guard = self.mindmap.lock().unwrap();
            if !guard.dirty {
                return;
            }
            let Some(ref mm) = guard.in_memory else {
                return;
            };
            let key = make_payload_key(&mm.document_title, &mm.markdown);
            if key == guard.last_disk_payload_key {
                guard.dirty = false;
                return;
            }
            (mm.clone(), key)
        };

        let path = self.last_mindmap_path();
        if let Ok(json) = serde_json::to_string_pretty(&snapshot) {
            if tokio::fs::write(&path, json).await.is_ok() {
                let mut guard = self.mindmap.lock().unwrap();
                guard.last_disk_payload_key = key.clone();
                if let Some(ref cur) = guard.in_memory {
                    if make_payload_key(&cur.document_title, &cur.markdown) == key {
                        guard.dirty = false;
                    }
                }
            }
        }
    }

    pub async fn update_persisted_mindmap(
        self: &Arc<Self>,
        markdown: String,
        document_title: String,
        immediate_flush: bool,
    ) {
        self.hydrate_mindmap_from_disk_once();
        let doc_title = if document_title.trim().is_empty() {
            "마인드맵".to_string()
        } else {
            document_title
        };
        let next_key = make_payload_key(&doc_title, &markdown);

        let needs_flush = {
            let mut guard = self.mindmap.lock().unwrap();
            guard.in_memory = Some(PersistedMindmap {
                markdown,
                document_title: doc_title,
                saved_at: Utc::now().to_rfc3339(),
            });
            if next_key == guard.last_disk_payload_key {
                guard.dirty = false;
                self.flush_generation.fetch_add(1, Ordering::SeqCst);
                false
            } else {
                guard.dirty = true;
                true
            }
        };

        if !needs_flush {
            return;
        }

        if immediate_flush || self.persist_debounce_ms == 0 {
            self.flush_mindmap_async().await;
            return;
        }

        let gen = self.flush_generation.fetch_add(1, Ordering::SeqCst) + 1;
        let state_clone = Arc::clone(self);
        let delay = self.persist_debounce_ms;
        tokio::spawn(async move {
            tokio::time::sleep(std::time::Duration::from_millis(delay)).await;
            if state_clone.flush_generation.load(Ordering::SeqCst) == gen {
                state_clone.flush_mindmap_async().await;
            }
        });
    }
}
