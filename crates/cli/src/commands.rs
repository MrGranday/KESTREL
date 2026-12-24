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

use kestrel_cli::login;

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
    /// Migration planning failure (unreadable names, too many files,
    /// invalid manifest). Detail stays out of the message; rerun against
    /// a clean tree or fix the flagged files.
    Migrate,
    /// The command exists but its service is not available in this build
    /// (e.g. `login` needs the auth service — ADR-012). Fails closed rather
    /// than pretending to succeed.
    NotImplemented,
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
            CliError::Migrate => "cli.migrate_error",
            CliError::NotImplemented => "cli.not_implemented",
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
            CliError::Migrate => write!(f, "migration planning failed"),
            CliError::NotImplemented => write!(f, "not available in this build"),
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

/// Cap on directory entries scanned for migrations (SEC-CODE-07).
pub const MAX_MIGRATION_FILES: usize = 4096;

/// One risk-matched file in a [`PlanReport`]. Filenames passed manifest
/// validation (gated charset), reasons are static lib text — both JSON-safe.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PlanFinding {
    pub file: String,
    pub level: &'static str,
    pub reason: &'static str,
    pub rollback: &'static str,
}

/// Dry-run migration plan: ordered files, gaps, and risk findings.
/// Planning only — nothing is applied (apply arrives with the runner).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PlanReport {
    pub files: usize,
    pub skipped: usize,
    pub gaps: Vec<u32>,
    pub dangers: usize,
    pub cautions: usize,
    pub findings: Vec<PlanFinding>,
}

/// Plan migrations in `dir` (multi-segment relative paths allowed, e.g.
/// `db/migrations`; absolute paths and `..` rejected — cwd-scoped tool).
pub fn migrate_plan(dir: &Option<String>) -> Result<PlanReport, CliError> {
    let dir = resolve_migrate_dir(dir)?;
    migrate_plan_at(&dir)
}

/// `migrate plan` core over an explicit path (tests use scratch dirs).
pub fn migrate_plan_at(path: &Path) -> Result<PlanReport, CliError> {
    let entries = std::fs::read_dir(path).map_err(|_| CliError::Io)?;
    let mut names: Vec<String> = Vec::new();
    let mut skipped = 0usize;
    for entry in entries {
        let entry = entry.map_err(|_| CliError::Io)?;
        if names.len() + skipped >= MAX_MIGRATION_FILES {
            return Err(CliError::Migrate);
        }
        let name = entry.file_name();
        let Some(text) = name.to_str() else {
            return Err(CliError::Migrate);
        };
        if text.ends_with(".sql") {
            names.push(text.to_string());
        } else {
            skipped += 1;
        }
    }
    names.sort();
    let borrowed: Vec<&str> = names.iter().map(String::as_str).collect();
    let manifest = kestrel_migrate::validate_manifest(&borrowed).map_err(|_| CliError::Migrate)?;
    let mut findings: Vec<PlanFinding> = Vec::new();
    let mut dangers = 0usize;
    let mut cautions = 0usize;
    // Iterate the ORIGINAL sorted names (never reconstructed: `1_x.sql`
    // and `0001_x.sql` are different files sharing version 1 — the latter
    // fails as a duplicate above, the former reads exactly as listed).
    for name in &names {
        let _migration = kestrel_migrate::parse_filename(name).map_err(|_| CliError::Migrate)?;
        let file = path.join(name);
        let meta = std::fs::metadata(&file).map_err(|_| CliError::Migrate)?;
        if !meta.is_file() || meta.len() > kestrel_migrate::MAX_SQL_BYTES as u64 {
            return Err(CliError::Migrate);
        }
        let sql = std::fs::read_to_string(&file).map_err(|_| CliError::Migrate)?;
        let risks = kestrel_migrate::assess_risk(&sql).map_err(|_| CliError::Migrate)?;
        for risk in risks {
            let (level, counter) = match risk.level {
                kestrel_migrate::RiskLevel::Danger => ("danger", &mut dangers),
                kestrel_migrate::RiskLevel::Caution => ("caution", &mut cautions),
            };
            *counter += 1;
            findings.push(PlanFinding {
                file: name.clone(),
                level,
                reason: risk.reason,
                rollback: risk.rollback,
            });
        }
    }
    Ok(PlanReport {
        files: manifest.migrations.len(),
        skipped,
        gaps: manifest.gaps,
        dangers,
        cautions,
        findings,
    })
}

/// Drift report returned by `kestrel migrate drift`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct DriftReport {
    pub pending: Vec<u32>,
    pub unknown: Vec<u32>,
    pub out_of_order: Vec<u32>,
    pub is_synced: bool,
}

/// Check migration drift in `dir` against `applied` versions (FR-DX-004).
pub fn migrate_drift(dir: &Option<String>, applied: &[u32]) -> Result<DriftReport, CliError> {
    let dir = resolve_migrate_dir(dir)?;
    migrate_drift_at(&dir, applied)
}

/// `migrate drift` core over an explicit path (tests use scratch dirs).
pub fn migrate_drift_at(path: &Path, applied: &[u32]) -> Result<DriftReport, CliError> {
    let entries = std::fs::read_dir(path).map_err(|_| CliError::Io)?;
    let mut names: Vec<String> = Vec::new();
    let mut skipped = 0usize;
    for entry in entries {
        let entry = entry.map_err(|_| CliError::Io)?;
        if names.len() + skipped >= MAX_MIGRATION_FILES {
            return Err(CliError::Migrate);
        }
        let name = entry.file_name();
        let Some(text) = name.to_str() else {
            return Err(CliError::Migrate);
        };
        if text.ends_with(".sql") {
            names.push(text.to_string());
        } else {
            skipped += 1;
        }
    }
    names.sort();
    let borrowed: Vec<&str> = names.iter().map(String::as_str).collect();
    let manifest = kestrel_migrate::validate_manifest(&borrowed).map_err(|_| CliError::Migrate)?;
    let drift = kestrel_migrate::diff_applied(&manifest, applied).map_err(|_| CliError::Migrate)?;
    let is_synced = drift.is_synced();
    Ok(DriftReport {
        pending: drift.pending,
        unknown: drift.unknown,
        out_of_order: drift.out_of_order,
        is_synced,
    })
}

/// Migration directories are cwd-scoped multi-segment relative paths:
/// separators allowed, `..` and absolute paths rejected (fail closed).
/// Note: a leading `/` is rejected explicitly — Rust's `is_absolute` does
/// not flag it on Windows, yet it resolves outside the working directory.
fn resolve_migrate_dir(dir: &Option<String>) -> Result<PathBuf, CliError> {
    match dir {
        Some(raw) => {
            if raw.is_empty()
                || raw.len() > 1024
                || raw.contains("..")
                || raw.starts_with('/')
                || raw.starts_with('\\')
                || raw.contains(':')
            {
                return Err(CliError::BadName);
            }
            let path = PathBuf::from(raw);
            if path.is_absolute() {
                return Err(CliError::BadName);
            }
            Ok(path)
        }
        None => Ok(PathBuf::from(".")),
    }
}

/// Real transport for the device flow. The auth service (ADR-012) is not
/// wired yet and this build makes no network calls, so it always fails
/// closed — `login` then reports [`CliError::NotImplemented`] rather than
/// pretending to authenticate.
struct UnavailableTransport;

impl login::Transport for UnavailableTransport {
    fn device_grant(&self) -> Result<login::DeviceGrant, login::LoginError> {
        Err(login::LoginError::Unavailable)
    }

    fn poll(&self, _device_code: &str) -> Result<login::VerifyResult, login::LoginError> {
        Err(login::LoginError::Unavailable)
    }
}

/// `login` — RFC 8628 device-authorization flow (FR-DX-001: `init`/`login`/
/// `link`). The pure flow machine ([`login::LoginFlow`]) and its driver
/// ([`login::run_login`]) are complete and unit-tested; only the network
/// transport is missing, so this fails closed until the auth service lands.
pub fn login() -> Result<login::LoginOutcome, CliError> {
    match login::run_login(&UnavailableTransport) {
        Ok(outcome) => Ok(outcome),
        Err(_) => Err(CliError::NotImplemented),
    }
}

#[cfg(test)]
#[allow(non_snake_case)] // docs/standards/TESTING.md §2: test names embed requirement IDs (e.g. `fr_db_003__...`)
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
        assert_eq!(CliError::NotImplemented.code(), "cli.not_implemented");
    }

    #[test]
    fn fr_dx_001__login_fails_closed_without_transport() {
        assert!(matches!(login(), Err(CliError::NotImplemented)));
    }

    #[test]
    fn sec_log_01__error_text_carries_no_paths_or_content() {
        // Display impls never interpolate paths, config bytes, or keys:
        // static text only (`Io` carries no payload by design).
        for error in [
            CliError::NotInitialized,
            CliError::BadConfig,
            CliError::AlreadyInitialized,
            CliError::BadName,
            CliError::Migrate,
            CliError::NotImplemented,
        ] {
            let text = format!("{error}");
            assert!(!text.contains("kestrel.json"), "{text}");
            assert!(!text.contains('/'), "{text}");
        }
        let io = format!("{}", CliError::Io);
        assert_eq!(io, "filesystem error");
        assert_eq!(CliError::Migrate.code(), "cli.migrate_error");
    }

    fn write_migration(dir: &Path, name: &str, sql: &str) {
        std::fs::create_dir_all(dir).expect("scratch dir");
        std::fs::write(dir.join(name), sql).expect("write migration");
    }

    #[test]
    fn fr_db_005__plan_happy_path_with_skipped_non_sql() {
        let base = scratch("plan-happy");
        let dir = base.join("migrations");
        write_migration(
            &dir,
            "0001_create_users.sql",
            "CREATE TABLE users (id uuid);\n",
        );
        write_migration(
            &dir,
            "0002_add_index.sql",
            "CREATE INDEX idx ON users (id);\n",
        );
        std::fs::write(dir.join("README.md"), "# migrations\n").expect("write readme");
        let report = migrate_plan_at(&dir).expect("plan ok");
        assert_eq!(report.files, 2);
        assert_eq!(report.skipped, 1);
        assert!(report.gaps.is_empty());
        assert_eq!(report.dangers, 0);
        assert_eq!(report.cautions, 1);
        assert_eq!(report.findings.len(), 1);
        assert_eq!(report.findings[0].file, "0002_add_index.sql");
        assert_eq!(report.findings[0].level, "caution");
        assert!(report.findings[0].rollback.starts_with("Rollback:"));
        let _ = std::fs::remove_dir_all(&base);
    }

    #[test]
    fn fr_db_005__plan_surfaces_danger_and_gaps() {
        let base = scratch("plan-danger");
        let dir = base.join("migrations");
        write_migration(&dir, "0001_base.sql", "CREATE TABLE t (id int);\n");
        write_migration(&dir, "0003_wipe.sql", "TRUNCATE t;\n");
        let report = migrate_plan_at(&dir).expect("plan ok");
        assert_eq!(report.files, 2);
        assert_eq!(report.gaps, vec![2]);
        assert_eq!(report.dangers, 1);
        assert_eq!(report.findings[0].file, "0003_wipe.sql");
        assert_eq!(report.findings[0].level, "danger");
        assert!(report.findings[0].rollback.contains("restore point"));
        let _ = std::fs::remove_dir_all(&base);
    }

    #[test]
    fn fr_db_005__plan_rejects_bad_manifests_fail_closed() {
        let base = scratch("plan-bad");
        let dir = base.join("migrations");
        write_migration(&dir, "0001_a.sql", "SELECT 1;\n");
        write_migration(&dir, "0001_b.sql", "SELECT 2;\n");
        assert!(matches!(migrate_plan_at(&dir), Err(CliError::Migrate)));
        let _ = std::fs::remove_dir_all(&base);
    }

    #[test]
    fn fr_db_005__plan_missing_dir_is_io_not_found() {
        let base = scratch("plan-missing");
        let target = base.join("ghost");
        assert!(matches!(migrate_plan_at(&target), Err(CliError::Io)));
        let _ = std::fs::remove_dir_all(&base);
    }

    #[test]
    fn fr_db_005__migrate_dir_gate_rejects_traversal() {
        for bad in [
            "..",
            "../escape",
            "a/../b",
            "/abs",
            "\\abs",
            "C:\\win",
            "C:relative",
            "",
            &"x".repeat(1025),
        ] {
            assert!(
                matches!(migrate_plan(&Some(bad.to_string())), Err(CliError::BadName)),
                "{bad}"
            );
        }
        // Nested relative paths are the legitimate case.
        assert!(resolve_migrate_dir(&Some("db/migrations".to_string())).is_ok());
    }

    #[test]
    fn fr_dx_004__migrate_drift_detects_pending_and_unknown_versions() {
        let base = scratch("drift");
        std::fs::create_dir_all(&base).unwrap();
        std::fs::write(base.join("0001_init.sql"), "CREATE TABLE t (id int);").unwrap();
        std::fs::write(base.join("0002_items.sql"), "CREATE TABLE items (id int);").unwrap();

        let synced = migrate_drift_at(&base, &[1, 2]).expect("synced");
        assert!(synced.is_synced);
        assert!(synced.pending.is_empty());
        assert!(synced.unknown.is_empty());

        let drifted = migrate_drift_at(&base, &[1, 99]).expect("drifted");
        assert!(!drifted.is_synced);
        assert_eq!(drifted.pending, vec![2]);
        assert_eq!(drifted.unknown, vec![99]);
        let _ = std::fs::remove_dir_all(&base);
    }
}
