#![forbid(unsafe_code)]
//! Command implementations. `init`/`status` only; everything else is a
//! parse-time rejection (see `args`), so no code path pretends to do work
//! it does not do.
//!
//! Layering: public `init`/`status` gate untrusted input (single relative
//! segment, traversal-free) then delegate to `init_at`/`status_at`, which
//! take absolute paths and hold the testable logic. Tests call the `_at`
//! cores with unique scratch dirs — never `set_current_dir` (process-global
//! and racy under parallel tests).
//!
//! Config format (scaffold, versioned): a `kestrel.json` file holding
//! `{"kestrel":1,"project":"<name>"}`. No JSON parser dependency yet
//! (SEC-SC-01): `status` validates the marker structurally (size cap,
//! exact-field match on the gated project name) and reports honestly that
//! full schema validation arrives with the settings work. Marker checks
//! fail closed — a hand-edited or foreign file is an error, not a guess.

use std::path::{Path, PathBuf};

/// Config file name created by `init` and read by `status`.
pub const CONFIG_FILE: &str = "kestrel.json";
/// Marker the scaffold config must contain (schema version 1).
const CONFIG_MARKER: &str = "\"kestrel\":1";
/// Scaffold schema version written by `init`.
const CONFIG_VERSION: u32 = 1;
/// Cap on config bytes read (SEC-CODE-07: never slurp unbounded files).
const MAX_CONFIG_BYTES: u64 = 65_536;
/// Project names: lowercase, digits, `-`/`_`, bounded. The gate doubles as
/// output safety: gated names cannot break the JSON envelope below.
const MAX_PROJECT_LEN: usize = 63;

/// Command failure. All messages are static text (never paths, keys, or
/// config content — SEC-LOG-01). Filesystem failures collapse to
/// [`CliError::Io`] with no payload: the OS message often embeds paths,
/// and this scaffold has no redacting log sink yet.
#[derive(Debug)]
pub enum CliError {
    /// `init` target already holds a config (never overwrite silently).
    AlreadyInitialized,
    /// No config found (run `init` first).
    NotInitialized,
    /// Directory/project name fails the gate.
    BadName,
    /// Config present but not ours (marker missing, oversized, unreadable).
    BadConfig,
    /// Filesystem failure (no payload by design — see above).
    Io,
}

impl CliError {
    /// Stable machine-readable code for `--json` output.
    pub fn code(&self) -> &'static str {
        match self {
            CliError::AlreadyInitialized => "cli.already_initialized",
            CliError::NotInitialized => "cli.not_initialized",
            CliError::BadName => "cli.bad_name",
            CliError::BadConfig => "cli.bad_config",
            CliError::Io => "cli.io_error",
        }
    }
}

impl std::fmt::Display for CliError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            CliError::AlreadyInitialized => {
                write!(f, "already initialized (refusing to overwrite)")
            }
            CliError::NotInitialized => write!(f, "not initialized (run: kestrel init)"),
            CliError::BadName => write!(f, "invalid project name"),
            CliError::BadConfig => write!(f, "config is missing or unrecognized"),
            CliError::Io => write!(f, "filesystem error"),
        }
    }
}

impl std::error::Error for CliError {}

/// Successful command outcome. `project` is gate-safe for JSON envelopes.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Report {
    pub project: String,
    pub detail: String,
}

/// Identifier gate for project names (see module docs).
pub fn is_valid_project_name(name: &str) -> bool {
    if name.is_empty() || name.len() > MAX_PROJECT_LEN {
        return false;
    }
    let mut chars = name.chars();
    match chars.next() {
        Some(c) if c.is_ascii_lowercase() || c.is_ascii_digit() => {}
        _ => return false,
    }
    name.chars()
        .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-' || c == '_')
}

fn io_error(_error: std::io::Error) -> CliError {
    CliError::Io
}

fn resolve_dir(dir: &Option<String>) -> Result<PathBuf, CliError> {
    match dir {
        Some(raw) => {
            if raw.is_empty() || raw.len() > 1024 {
                return Err(CliError::BadName);
            }
            // Fail closed on traversal and separators: the target must be a
            // single gated path segment, resolved under the current dir.
            if raw.contains("..") || raw.contains('/') || raw.contains('\\') {
                return Err(CliError::BadName);
            }
            if !is_valid_project_name(raw) {
                return Err(CliError::BadName);
            }
            Ok(PathBuf::from(raw))
        }
        None => Ok(PathBuf::from(".")),
    }
}

fn project_of(dir: &Path) -> Result<String, CliError> {
    let name = dir
        .file_name()
        .and_then(|s| s.to_str())
        .filter(|s| is_valid_project_name(s))
        .ok_or(CliError::BadName)?;
    Ok(name.to_string())
}

fn config_template(project: &str) -> String {
    // `project` is gated above: no quotes or backslashes can reach this.
    format!("{{\"kestrel\":{CONFIG_VERSION},\"project\":\"{project}\"}}\n")
}

/// Create the project directory (if needed) and write `kestrel.json`.
/// Refuses when a config already exists — never overwrites.
pub fn init(dir: &Option<String>) -> Result<Report, CliError> {
    let dir = resolve_dir(dir)?;
    init_at(&dir)
}

/// `init` core over an explicit path (tests call this with scratch dirs).
pub fn init_at(path: &Path) -> Result<Report, CliError> {
    let project = if path.as_os_str() == "." {
        project_of(&std::env::current_dir().map_err(io_error)?)?
    } else {
        project_of(path)?
    };
    std::fs::create_dir_all(path).map_err(io_error)?;
    let config = path.join(CONFIG_FILE);
    if config.exists() {
        return Err(CliError::AlreadyInitialized);
    }
    // Existence-checked, never overwritten: a rerun is an explicit error,
    // not a silent rewrite.
    std::fs::write(&config, config_template(&project)).map_err(io_error)?;
    Ok(Report {
        project,
        detail: "initialized".to_string(),
    })
}

/// Read back `kestrel.json` and report the project it declares.
pub fn status(dir: &Option<String>) -> Result<Report, CliError> {
    let dir = resolve_dir(dir)?;
    status_at(&dir)
}

/// `status` core over an explicit path (tests call this with scratch dirs).
/// Missing files read as [`CliError::NotInitialized`]; present-but-foreign
/// files read as [`CliError::BadConfig`] — absence and tampering are
/// different facts and get different codes.
pub fn status_at(path: &Path) -> Result<Report, CliError> {
    let config = path.join(CONFIG_FILE);
    let meta = std::fs::metadata(&config).map_err(|_| CliError::NotInitialized)?;
    if !meta.is_file() || meta.len() > MAX_CONFIG_BYTES {
        return Err(CliError::BadConfig);
    }
    let text = std::fs::read_to_string(&config).map_err(|_| CliError::BadConfig)?;
    if !text.contains(CONFIG_MARKER) {
        return Err(CliError::BadConfig);
    }
    // Extract `"project":"<value>"` with a bounded scan (no JSON parser yet).
    // The value must pass the project gate; anything else is BadConfig.
    let project = project_field(&text).ok_or(CliError::BadConfig)?;
    Ok(Report {
        project,
        detail: "ok".to_string(),
    })
}

/// Find `"project":"<value>"` and return `<value>` iff gated. `None` for
/// any deviation (missing key, bad quoting, hostile value).
fn project_field(text: &str) -> Option<String> {
    const KEY: &str = "\"project\":\"";
    let start = text.find(KEY)? + KEY.len();
    let rest = text.get(start..)?;
    let end = rest.find('"')?;
    // No escapes allowed in scaffold values: a quote ends the value, and a
    // backslash anywhere before it invalidates the field.
    let value = rest.get(..end)?;
    if value.contains('\\') || !is_valid_project_name(value) {
        return None;
    }
    Some(value.to_string())
}

#[cfg(test)]
#[allow(non_snake_case)] // TESTING.md §2: test names embed requirement IDs (e.g. `fr_db_003__...`)
mod tests {
    use super::*;

    /// Unique scratch dir per test (pid + thread + name): parallel-safe,
    /// no `set_current_dir` (process-global and racy under parallel tests).
    fn scratch(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!(
            "kestrel-cli-test-{}-{:?}-{name}",
            std::process::id(),
            std::thread::current().id()
        ));
        let _ = std::fs::remove_dir_all(&dir);
        dir
    }

    #[test]
    fn fr_dx_001__init_creates_config_then_status_reads_it() {
        let base = scratch("init-status");
        let target = base.join("myproj");
        let report = init_at(&target).expect("init ok");
        assert_eq!(report.project, "myproj");
        assert_eq!(report.detail, "initialized");
        assert!(target.join(CONFIG_FILE).exists());
        let status_report = status_at(&target).expect("status ok");
        assert_eq!(status_report.project, "myproj");
        assert_eq!(status_report.detail, "ok");
        let _ = std::fs::remove_dir_all(&base);
    }

    #[test]
    fn fr_dx_001__second_init_refuses_to_overwrite() {
        let base = scratch("no-overwrite");
        let target = base.join("proj");
        init_at(&target).expect("first init ok");
        let again = init_at(&target);
        assert!(matches!(again, Err(CliError::AlreadyInitialized)));
        let _ = std::fs::remove_dir_all(&base);
    }

    #[test]
    fn fr_dx_001__status_without_config_is_not_initialized() {
        let base = scratch("missing");
        let target = base.join("ghost");
        // Absent path (never created): NotInitialized, not BadConfig —
        // absence and tampering are different facts.
        assert!(matches!(status_at(&target), Err(CliError::NotInitialized)));
        let _ = std::fs::remove_dir_all(&base);
    }

    #[test]
    fn fr_dx_001__hostile_names_rejected_before_io() {
        for bad in [
            "",
            "..",
            "a/b",
            "a\\b",
            "C:\\abs",
            "HasUpper",
            "has space",
            "semi;colon",
            "quote\"q",
            "-abc",
            "9-lives-ok?",
        ] {
            assert!(
                matches!(init(&Some(bad.to_string())), Err(CliError::BadName)),
                "{bad}"
            );
        }
        assert!(is_valid_project_name("a-1_b2"));
        assert!(!is_valid_project_name("x".repeat(64).as_str()));
    }

    #[test]
    fn fr_dx_001__foreign_config_rejected_not_guessed() {
        let base = scratch("foreign");
        let target = base.join("proj");
        std::fs::create_dir_all(&target).expect("scratch dir");
        std::fs::write(target.join(CONFIG_FILE), "{\"other\":true}\n").expect("write foreign");
        assert!(matches!(status_at(&target), Err(CliError::BadConfig)));
        // Hostile project value inside an otherwise-marked file.
        std::fs::write(
            target.join(CONFIG_FILE),
            "{\"kestrel\":1,\"project\":\"a\\\"; evil\"}\n",
        )
        .expect("write hostile");
        assert!(matches!(status_at(&target), Err(CliError::BadConfig)));
        let _ = std::fs::remove_dir_all(&base);
    }

    #[test]
    fn fr_dx_009__json_codes_are_stable() {
        assert_eq!(
            CliError::AlreadyInitialized.code(),
            "cli.already_initialized"
        );
        assert_eq!(CliError::NotInitialized.code(), "cli.not_initialized");
        assert_eq!(CliError::BadName.code(), "cli.bad_name");
        assert_eq!(CliError::BadConfig.code(), "cli.bad_config");
        assert_eq!(CliError::Io.code(), "cli.io_error");
    }

    #[test]
    fn sec_log_01__error_text_carries_no_paths_or_content() {
        // Display impls never interpolate paths, config bytes, or keys:
        // static text, plus the OS message alone for Io.
        for error in [
            CliError::NotInitialized,
            CliError::BadConfig,
            CliError::AlreadyInitialized,
            CliError::BadName,
        ] {
            let text = format!("{error}");
            assert!(!text.contains("kestrel.json"), "{text}");
            assert!(!text.contains('/'), "{text}");
        }
        let io = format!("{}", CliError::Io);
        assert_eq!(io, "filesystem error");
    }
}
