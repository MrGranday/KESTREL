#![forbid(unsafe_code)]
//! Migration manifest + lock-risk scan — P1-E05-T02 (FR-DB-005/010 partial).
//!
//! Pure planning layer (docs/standards/CODING_STANDARDS.md §1: pure core). Filenames are the
//! manifest: `NNNN_name.sql` (1–6 digits, lowercase `[a-z0-9_]` name).
//! [`validate_manifest`] sorts, rejects duplicates and non-increasing
//! versions, and reports gaps. [`assess_risk`] scans statement text for
//! destructive/lock shapes and incompatible rollout-order shapes (FR-DB-010)
//! and classifies them, attaching a suggested rollback note to each — it is a
//! review aid, not a proof of safety (same honesty rule as the policy linter:
//! no findings means "nothing matched", never "safe to apply").
//!
//! [`diff_applied`] compares a manifest against the ordered versions a target
//! has applied and reports drift (FR-DX-004: pending / unknown / out-of-order).
//! [`assess_manifest_risk`] runs [`assess_risk`] over a whole manifest and
//! returns a [`RiskReport`] in apply order (risk report v1, FR-DB-010).
//!
//! Deferred (same task, later slices): SHA-256 checksums + manifest file
//! (needs a hash dependency via ADR + 14-day rule — invented none here),
//! apply/rollback runner with `lock_timeout`, checksum drift. No I/O, no DB,
//! no new dependencies (std-only, SEC-SC-01).

use std::collections::BTreeSet;

/// Max migrations per manifest (bounded scan, SEC-CODE-07).
pub const MAX_MIGRATIONS: usize = 1024;
/// Max filename bytes (single segment, micro-bounded).
pub const MAX_FILENAME_LEN: usize = 128;
/// Max statement bytes scanned per migration.
pub const MAX_SQL_BYTES: usize = 8_388_608;
/// Max digits in the version prefix.
const MAX_VERSION_DIGITS: usize = 6;
/// Max chars in the name segment.
const MAX_NAME_LEN: usize = 64;

/// One validated migration file.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Migration {
    pub version: u32,
    pub name: String,
}

/// Validated manifest: migrations in apply order plus any version gaps
/// (gaps are informational — renumbering history is worse than a hole).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Manifest {
    pub migrations: Vec<Migration>,
    pub gaps: Vec<u32>,
}

/// Manifest failure. Unit variants only: safe to log (SEC-LOG-01).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ManifestError {
    /// Filename is not `NNNN_name.sql` (charset, shape, or length).
    BadFilename,
    /// Two files claim the same version.
    DuplicateVersion,
    /// Versions are not strictly increasing in the given order.
    OutOfOrder,
    /// More than [`MAX_MIGRATIONS`] files.
    TooMany,
    /// Statement exceeds [`MAX_SQL_BYTES`].
    TooLarge,
    /// A manifest version had no statement text to scan (fail closed).
    MissingSql,
}

/// Risk level for one matched shape. `Danger` blocks unattended apply;
/// `Caution` needs a second pair of eyes; both travel with the PR.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum RiskLevel {
    Danger,
    Caution,
}

/// One matched risk shape. `reason` and `rollback` are static text
/// (SEC-LOG-01): `rollback` is the suggested roll-back/roll-forward note the
/// operator carries with the change (docs/standards/CODING_STANDARDS.md §1), not a promise
/// the change is reversible.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct RiskFinding {
    pub level: RiskLevel,
    pub reason: &'static str,
    pub rollback: &'static str,
}

/// Parse `NNNN_name.sql` into [`Migration`]. Lowercase canonical only —
/// the planner never case-folds (fail closed, same rule as identifiers).
pub fn parse_filename(file: &str) -> Result<Migration, ManifestError> {
    if file.is_empty() || file.len() > MAX_FILENAME_LEN {
        return Err(ManifestError::BadFilename);
    }
    let stem = file
        .strip_suffix(".sql")
        .ok_or(ManifestError::BadFilename)?;
    let (digits, name) = stem.split_once('_').ok_or(ManifestError::BadFilename)?;
    if digits.is_empty() || digits.len() > MAX_VERSION_DIGITS {
        return Err(ManifestError::BadFilename);
    }
    if !digits.bytes().all(|b| b.is_ascii_digit()) {
        return Err(ManifestError::BadFilename);
    }
    if name.is_empty() || name.len() > MAX_NAME_LEN {
        return Err(ManifestError::BadFilename);
    }
    if !name
        .bytes()
        .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'_')
    {
        return Err(ManifestError::BadFilename);
    }
    let version: u32 = digits.parse().map_err(|_| ManifestError::BadFilename)?;
    Ok(Migration {
        version,
        name: name.to_string(),
    })
}

/// Validate a filename list into an ordered [`Manifest`]. Input order is
/// significant: versions must already be strictly increasing (a shuffled
/// directory listing is an error, not something to silently repair).
pub fn validate_manifest(files: &[&str]) -> Result<Manifest, ManifestError> {
    if files.len() > MAX_MIGRATIONS {
        return Err(ManifestError::TooMany);
    }
    let mut migrations: Vec<Migration> = Vec::with_capacity(files.len());
    for file in files {
        let migration = parse_filename(file)?;
        if let Some(previous) = migrations.last() {
            if migration.version == previous.version {
                return Err(ManifestError::DuplicateVersion);
            }
            if migration.version < previous.version {
                return Err(ManifestError::OutOfOrder);
            }
        }
        migrations.push(migration);
    }
    let mut gaps: Vec<u32> = Vec::new();
    for pair in migrations.windows(2) {
        let (a, b) = (&pair[0], &pair[1]);
        let mut missing = a.version.saturating_add(1);
        while missing < b.version {
            gaps.push(missing);
            missing = missing.saturating_add(1);
        }
    }
    Ok(Manifest { migrations, gaps })
}

fn is_word_char(byte: u8) -> bool {
    byte.is_ascii_alphanumeric() || byte == b'_'
}

/// Lower-cased word-boundary match over raw bytes: linear, no regex, no
/// backtracking (ReDoS-proof by construction).
fn contains_word(lower: &str, word: &str) -> bool {
    let haystack = lower.as_bytes();
    let needle = word.as_bytes();
    if needle.is_empty() || haystack.len() < needle.len() {
        return false;
    }
    for start in 0..=haystack.len() - needle.len() {
        if &haystack[start..start + needle.len()] == needle {
            let before = if start == 0 {
                None
            } else {
                Some(haystack[start - 1])
            };
            let after = haystack.get(start + needle.len()).copied();
            let before_ok = before.is_none_or(|b| !is_word_char(b));
            let after_ok = after.is_none_or(|b| !is_word_char(b));
            if before_ok && after_ok {
                return true;
            }
        }
    }
    false
}

/// Word-boundary match for a multi-word phrase (single spaces, already
/// lower-cased). Linear for the same reason as [`contains_word`].
fn contains_phrase(lower: &str, phrase: &str) -> bool {
    let haystack = lower.as_bytes();
    let needle = phrase.as_bytes();
    if needle.is_empty() || haystack.len() < needle.len() {
        return false;
    }
    for start in 0..=haystack.len() - needle.len() {
        if &haystack[start..start + needle.len()] != needle {
            continue;
        }
        let before_ok = start == 0 || !is_word_char(haystack[start - 1]);
        let after_ok = haystack
            .get(start + needle.len())
            .is_none_or(|b| !is_word_char(*b));
        if before_ok && after_ok {
            return true;
        }
    }
    false
}

/// True when the token immediately before byte offset `pos` (skipping spaces) is
/// the word `on` — i.e. the `DELETE` at `pos` is the referential action of an
/// `ON DELETE ...` foreign-key clause, not a statement of its own.
fn preceded_by_on(haystack: &[u8], pos: usize) -> bool {
    let mut end = pos;
    while end > 0 && haystack[end - 1].is_ascii_whitespace() {
        end -= 1;
    }
    let mut start = end;
    while start > 0 && is_word_char(haystack[start - 1]) {
        start -= 1;
    }
    start < end && &haystack[start..end] == b"on"
}

/// Word-bounded `DELETE` that is a statement keyword, ignoring the
/// `ON DELETE <action>` referential clauses in foreign keys. A migration with
/// both a real `DELETE` and an FK is still flagged.
fn contains_destructive_delete(lower: &str) -> bool {
    let haystack = lower.as_bytes();
    let needle = b"delete";
    if haystack.len() < needle.len() {
        return false;
    }
    for start in 0..=haystack.len() - needle.len() {
        if &haystack[start..start + needle.len()] != needle {
            continue;
        }
        let before_ok = start == 0 || !is_word_char(haystack[start - 1]);
        let after_ok = haystack
            .get(start + needle.len())
            .is_none_or(|b| !is_word_char(*b));
        if before_ok && after_ok && !preceded_by_on(haystack, start) {
            return true;
        }
    }
    false
}

/// Scan one migration's SQL for lock/data-loss shapes and incompatible
/// rollout-order shapes (FR-DB-005/010 review aid), attaching a suggested
/// rollback note to each. Matching is word-bounded and case-insensitive;
/// findings are deduplicated by shape. Not exhaustive — unknown shapes fail
/// closed at human review, not here.
pub fn assess_risk(sql: &str) -> Result<Vec<RiskFinding>, ManifestError> {
    if sql.len() > MAX_SQL_BYTES {
        return Err(ManifestError::TooLarge);
    }
    let lower = sql.to_lowercase();
    let mut findings: Vec<RiskFinding> = Vec::new();
    let mut push = |level: RiskLevel, reason: &'static str, rollback: &'static str| {
        if !findings.iter().any(|f| f.reason == reason) {
            findings.push(RiskFinding {
                level,
                reason,
                rollback,
            });
        }
    };
    if contains_word(&lower, "truncate") {
        push(
            RiskLevel::Danger,
            "TRUNCATE takes ACCESS EXCLUSIVE and cannot roll back emptiness: needs a restore point plus approval.",
            "Rollback: restore from the pre-apply restore point; the truncated rows are not otherwise recoverable.",
        );
    }
    if contains_word(&lower, "drop") {
        push(
            RiskLevel::Danger,
            "DROP removes objects outright: needs a restore point plus approval.",
            "Rollback: restore from the pre-apply restore point, or recreate the object from source control when it was DDL-only.",
        );
    }
    if contains_destructive_delete(&lower) && !contains_word(&lower, "where") {
        push(
            RiskLevel::Danger,
            "DELETE without WHERE empties tables: scope it or back it up first.",
            "Rollback: restore from the pre-apply restore point; recover the rows there, not from the live table.",
        );
    }
    if contains_word(&lower, "alter") {
        push(
            RiskLevel::Caution,
            "ALTER TABLE takes locks that can block reads/writes: prefer online patterns and set lock_timeout.",
            "Rollback: capture the prior definition in the plan first, then apply the inverse ALTER.",
        );
    }
    if contains_word(&lower, "create")
        && contains_word(&lower, "index")
        && !contains_word(&lower, "concurrently")
    {
        push(
            RiskLevel::Caution,
            "CREATE INDEX without CONCURRENTLY blocks writes: add CONCURRENTLY.",
            "Rollback: DROP INDEX CONCURRENTLY the new index by name.",
        );
    }
    if contains_word(&lower, "constraint") {
        push(
            RiskLevel::Caution,
            "New constraints validate existing rows on write: prefer ADD CONSTRAINT NOT VALID then VALIDATE.",
            "Rollback: drop the constraint by name once the new release no longer relies on it.",
        );
    }
    // Incompatible rollout order (FR-DB-010): a shape that is fine on a
    // quiesced database but breaks the PREVIOUS release still running during
    // a rolling deploy. Distinct from lock/data-loss: the hazard is old code,
    // not the database.
    if contains_word(&lower, "rename") {
        push(
            RiskLevel::Caution,
            "RENAME breaks the previous release still using the old name: add the new name, backfill/dual-write, then drop the old once old code is gone.",
            "Rollback: apply the inverse RENAME while the old release is still deployed.",
        );
    }
    if contains_word(&lower, "alter")
        && contains_phrase(&lower, "not null")
        && !contains_word(&lower, "default")
    {
        push(
            RiskLevel::Caution,
            "NOT NULL without a default rejects writes from the previous release: add the column nullable (or with a default), backfill, then enforce NOT NULL in a later step.",
            "Rollback: ALTER COLUMN ... DROP NOT NULL, or restore the pre-apply restore point if writes already failed.",
        );
    }
    Ok(findings)
}

/// Schema drift between a validated manifest and the versions a target
/// database has recorded (FR-DX-004). `pending` is in manifest order; `unknown`
/// and `out_of_order` are in applied order. Checksum drift is not covered here:
/// no hash algorithm is chosen yet (FR-DB-005 names none).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Drift {
    /// Manifest versions not yet applied.
    pub pending: Vec<u32>,
    /// Applied versions absent from the manifest (hand-applied or removed file).
    pub unknown: Vec<u32>,
    /// Applied-known versions numbered earlier than an already-applied version.
    pub out_of_order: Vec<u32>,
}

impl Drift {
    /// True when the target has a migration the manifest lacks, or applied
    /// versions in a different order than the manifest implies.
    pub fn has_drift(&self) -> bool {
        !self.unknown.is_empty() || !self.out_of_order.is_empty()
    }

    /// True when the target is exactly the manifest (nothing pending, no drift).
    pub fn is_synced(&self) -> bool {
        self.pending.is_empty() && !self.has_drift()
    }
}

/// Compare a validated manifest against the ordered versions a target has
/// applied (e.g. `schema_migrations.version`, oldest first). Duplicates or an
/// oversized list are manifest errors; pending/unknown/out-of-order are drift.
/// Pure: no I/O, no DB — the applied list is the caller's snapshot.
pub fn diff_applied(manifest: &Manifest, applied: &[u32]) -> Result<Drift, ManifestError> {
    if applied.len() > MAX_MIGRATIONS {
        return Err(ManifestError::TooMany);
    }
    let known: Vec<u32> = manifest.migrations.iter().map(|m| m.version).collect();
    let mut seen: BTreeSet<u32> = BTreeSet::new();
    let mut unknown: Vec<u32> = Vec::new();
    let mut applied_known: Vec<u32> = Vec::new();
    let mut out_of_order: Vec<u32> = Vec::new();
    for &version in applied {
        if !seen.insert(version) {
            return Err(ManifestError::DuplicateVersion);
        }
        if known.binary_search(&version).is_ok() {
            if let Some(&previous) = applied_known.last() {
                if version < previous {
                    out_of_order.push(version);
                }
            }
            applied_known.push(version);
        } else {
            unknown.push(version);
        }
    }
    let pending: Vec<u32> = known
        .into_iter()
        .filter(|version| !seen.contains(version))
        .collect();
    Ok(Drift {
        pending,
        unknown,
        out_of_order,
    })
}

/// Per-migration risk: the file identity plus the shapes [`assess_risk`] matched
/// in its statement text.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct FileRisk {
    pub version: u32,
    pub name: String,
    pub findings: Vec<RiskFinding>,
}

/// Manifest-wide risk report v1 (FR-DB-010 review aid). Files are in manifest
/// (apply) order. A [`RiskLevel::Danger`] entry blocks unattended apply;
/// [`RiskLevel::Caution`] needs a second pair of eyes. An empty report means
/// "nothing matched", never "safe to apply" (same honesty rule as
/// [`assess_risk`] and the policy linter).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RiskReport {
    pub files: Vec<FileRisk>,
}

impl RiskReport {
    /// Highest severity present, if any. `Danger` outranks `Caution`.
    pub fn highest(&self) -> Option<RiskLevel> {
        let mut highest: Option<RiskLevel> = None;
        for file in &self.files {
            for finding in &file.findings {
                highest = match (highest, finding.level) {
                    (Some(RiskLevel::Danger), _) | (_, RiskLevel::Danger) => {
                        Some(RiskLevel::Danger)
                    }
                    _ => Some(RiskLevel::Caution),
                };
            }
        }
        highest
    }

    /// True when no file matched a risk shape.
    pub fn is_clean(&self) -> bool {
        self.files.iter().all(|file| file.findings.is_empty())
    }

    /// True when at least one file carries a [`RiskLevel::Danger`] finding.
    pub fn blocks_unattended(&self) -> bool {
        self.highest() == Some(RiskLevel::Danger)
    }

    /// Total findings across all files.
    pub fn total_findings(&self) -> usize {
        self.files.iter().map(|file| file.findings.len()).sum()
    }
}

/// Assess every migration in a validated [`Manifest`], in apply order, using
/// `sql_of` to supply each version's statement text. A version with no text —
/// or oversized text — fails closed (review cannot claim it saw the file). The
/// report is pure data; the caller renders it (CLI/PR comment).
pub fn assess_manifest_risk<F>(
    manifest: &Manifest,
    mut sql_of: F,
) -> Result<RiskReport, ManifestError>
where
    F: FnMut(u32) -> Option<String>,
{
    let mut files: Vec<FileRisk> = Vec::with_capacity(manifest.migrations.len());
    for migration in &manifest.migrations {
        let sql = sql_of(migration.version).ok_or(ManifestError::MissingSql)?;
        let findings = assess_risk(&sql)?;
        files.push(FileRisk {
            version: migration.version,
            name: migration.name.clone(),
            findings,
        });
    }
    Ok(RiskReport { files })
}

#[cfg(test)]
#[allow(non_snake_case)] // docs/standards/TESTING.md §2: test names embed requirement IDs (e.g. `fr_db_003__...`)
mod tests {
    use super::*;

    #[test]
    fn fr_db_005__filename_happy_path() {
        let migration = parse_filename("0001_create_users.sql").expect("valid name");
        assert_eq!(migration.version, 1);
        assert_eq!(migration.name, "create_users");
        let maxed = parse_filename("999999_seed.sql").expect("boundary valid");
        assert_eq!(maxed.version, 999999);
    }

    #[test]
    fn fr_db_005__bad_filenames_rejected_fail_closed() {
        for bad in [
            "",
            "0001.sql",
            "0001create_users.sql",
            "0001_create_users.SQL",
            "0001_Create_Users.sql",
            "0001_create-users.sql",
            "0001_create users.sql",
            "0000001_too_many_digits.sql",
            "no_digits_here.sql",
            "0001_.sql",
            "_0001.sql",
            "0001_a.sql.bak",
        ] {
            assert_eq!(
                parse_filename(bad),
                Err(ManifestError::BadFilename),
                "{bad}"
            );
        }
        let long = format!("0001_{}.sql", "a".repeat(MAX_NAME_LEN + 1));
        assert_eq!(parse_filename(&long), Err(ManifestError::BadFilename));
        let long_file = format!("{}.sql", "a".repeat(MAX_FILENAME_LEN));
        assert_eq!(parse_filename(&long_file), Err(ManifestError::BadFilename));
    }

    #[test]
    fn fr_db_005__manifest_sorts_nothing_but_validates_order() {
        let manifest =
            validate_manifest(&["0001_a.sql", "0002_b.sql", "0003_c.sql"]).expect("ordered ok");
        assert_eq!(manifest.migrations.len(), 3);
        assert!(manifest.gaps.is_empty());
    }

    #[test]
    fn fr_db_005__duplicates_and_shuffles_rejected() {
        assert_eq!(
            validate_manifest(&["0001_a.sql", "0001_b.sql"]),
            Err(ManifestError::DuplicateVersion)
        );
        assert_eq!(
            validate_manifest(&["0002_b.sql", "0001_a.sql"]),
            Err(ManifestError::OutOfOrder)
        );
        assert!(validate_manifest(&[])
            .expect("empty ok")
            .migrations
            .is_empty());
    }

    #[test]
    fn fr_db_005__gaps_reported_not_repaired() {
        let manifest =
            validate_manifest(&["0001_a.sql", "0003_c.sql", "0006_f.sql"]).expect("gaps ok");
        assert_eq!(manifest.gaps, vec![2, 4, 5]);
    }

    #[test]
    fn fr_db_005__danger_shapes_flagged() {
        let truncate = assess_risk("TRUNCATE audit_log;").expect("scanned");
        assert!(truncate.iter().any(|f| f.level == RiskLevel::Danger));
        let drop = assess_risk("alter table t drop column c;").expect("scanned");
        assert!(drop.iter().any(|f| f.level == RiskLevel::Danger));
        // `drop_column` as an identifier must NOT match the DROP word.
        let ident = assess_risk("select drop_column from t;").expect("scanned");
        assert!(!ident.iter().any(|f| f.level == RiskLevel::Danger));
        let wipe = assess_risk("DELETE FROM sessions;").expect("scanned");
        assert!(wipe.iter().any(|f| f.level == RiskLevel::Danger));
    }

    #[test]
    fn fr_db_005__scoped_writes_and_online_patterns_pass_quiet() {
        let scoped =
            assess_risk("DELETE FROM sessions WHERE expired_at < now();").expect("scanned");
        assert!(!scoped.iter().any(|f| f.level == RiskLevel::Danger));
        let concurrent = assess_risk("CREATE INDEX CONCURRENTLY idx ON t (c);").expect("scanned");
        assert!(!concurrent.iter().any(|f| f.level == RiskLevel::Caution));
        let plain_table = assess_risk("CREATE TABLE t (id uuid primary key);").expect("scanned");
        assert!(plain_table.is_empty());
    }

    #[test]
    fn fr_db_010__foreign_key_delete_clause_is_not_a_wipe() {
        // `ON DELETE CASCADE` on a FK is not a DELETE statement: no danger.
        let fk = assess_risk(
            "CREATE TABLE kids (id uuid primary key, parent uuid references parents(id) on delete cascade);",
        )
        .expect("scanned");
        assert!(!fk.iter().any(|f| f.level == RiskLevel::Danger));
        // A real DELETE alongside an FK clause is still flagged.
        let mixed = assess_risk(
            "CREATE TABLE kids (parent uuid references parents(id) on delete cascade); DELETE FROM kids;",
        )
        .expect("scanned");
        assert!(mixed.iter().any(|f| f.level == RiskLevel::Danger));
    }

    #[test]
    fn fr_db_010__caution_shapes_flagged() {
        let alter = assess_risk("ALTER TABLE t ADD COLUMN c text;").expect("scanned");
        assert!(alter.iter().any(|f| f.level == RiskLevel::Caution));
        let index = assess_risk("CREATE INDEX idx ON t (c);").expect("scanned");
        assert!(index.iter().any(|f| f.level == RiskLevel::Caution));
        let constraint =
            assess_risk("ALTER TABLE t ADD CONSTRAINT c CHECK (c <> '');").expect("scanned");
        assert!(constraint.iter().any(|f| f.level == RiskLevel::Caution));
    }

    #[test]
    fn fr_db_010__rollout_order_shapes_flagged() {
        // RENAME breaks the previous release still reading the old name.
        let rename = assess_risk("ALTER TABLE t RENAME COLUMN a TO b;").expect("scanned");
        assert!(rename.iter().any(|f| {
            f.level == RiskLevel::Caution && f.reason.to_lowercase().contains("rename")
        }));
        // NOT NULL without a default on an existing table rejects old writers.
        let add_not_null =
            assess_risk("ALTER TABLE t ADD COLUMN c text NOT NULL;").expect("scanned");
        assert!(add_not_null.iter().any(|f| {
            f.level == RiskLevel::Caution && f.reason.to_lowercase().contains("not null")
        }));
        let set_not_null =
            assess_risk("ALTER TABLE t ALTER COLUMN c SET NOT NULL;").expect("scanned");
        assert!(set_not_null.iter().any(|f| {
            f.level == RiskLevel::Caution && f.reason.to_lowercase().contains("not null")
        }));
    }

    #[test]
    fn fr_db_010__safe_rollout_shapes_pass_quiet() {
        // A fresh table with NOT NULL is safe: no old release reads it.
        let create =
            assess_risk("CREATE TABLE t (id uuid primary key, c text NOT NULL);").expect("scanned");
        assert!(!create
            .iter()
            .any(|f| f.reason.to_lowercase().contains("not null")));
        // ADD COLUMN NOT NULL with a default is metadata-only in PG11+.
        let defaulted =
            assess_risk("ALTER TABLE t ADD COLUMN c text NOT NULL DEFAULT '';").expect("scanned");
        assert!(!defaulted
            .iter()
            .any(|f| f.reason.to_lowercase().contains("not null")));
        // `renamed_at` is an identifier, not a RENAME clause.
        let ident =
            assess_risk("ALTER TABLE t ADD COLUMN renamed_at timestamptz;").expect("scanned");
        assert!(!ident
            .iter()
            .any(|f| f.reason.to_lowercase().contains("rename")));
    }

    #[test]
    fn fr_db_010__every_finding_carries_a_rollback_note() {
        let destructive =
            "TRUNCATE t; CREATE INDEX idx ON t (c); ALTER TABLE t RENAME COLUMN a TO b;";
        let more = "DROP TABLE t; DELETE FROM s; ALTER TABLE t ADD CONSTRAINT c CHECK (c <> ''); ALTER TABLE t ADD COLUMN x int NOT NULL;";
        let findings = assess_risk(destructive).expect("scanned");
        let more = assess_risk(more).expect("scanned");
        assert!(!findings.is_empty() && !more.is_empty());
        for f in findings.iter().chain(more.iter()) {
            assert!(f.rollback.starts_with("Rollback:"), "{}", f.rollback);
        }
    }

    #[test]
    fn fr_db_010__data_loss_rollback_names_the_restore_point() {
        let truncate = assess_risk("TRUNCATE t;").expect("scanned");
        assert!(truncate[0].rollback.contains("restore point"));
        let drop = assess_risk("DROP TABLE t;").expect("scanned");
        assert!(drop.iter().any(|f| f.rollback.contains("restore point")));
        let wipe = assess_risk("DELETE FROM s;").expect("scanned");
        assert!(wipe.iter().any(|f| f.rollback.contains("restore point")));
    }

    #[test]
    fn fr_db_005__oversized_statement_rejected() {
        let big = "x".repeat(MAX_SQL_BYTES + 1);
        assert_eq!(assess_risk(&big), Err(ManifestError::TooLarge));
    }

    #[test]
    fn sec_code_08__manifest_errors_carry_no_filenames() {
        let hostile = "0001_; DROP TABLE x--.sql";
        let rendered = format!("{:?}", parse_filename(hostile).unwrap_err());
        assert!(!rendered.contains("DROP"), "{rendered}");
    }

    fn three() -> Manifest {
        validate_manifest(&["0001_a.sql", "0002_b.sql", "0003_c.sql"]).expect("ordered ok")
    }

    #[test]
    fn fr_dx_004__synced_target_has_no_drift() {
        let drift = diff_applied(&three(), &[1, 2, 3]).expect("diffed");
        assert_eq!(
            drift,
            Drift {
                pending: vec![],
                unknown: vec![],
                out_of_order: vec![]
            }
        );
        assert!(drift.is_synced());
        assert!(!drift.has_drift());
    }

    #[test]
    fn fr_dx_004__pending_is_manifest_order() {
        let drift = diff_applied(&three(), &[1]).expect("diffed");
        assert_eq!(drift.pending, vec![2, 3]);
        assert!(drift.unknown.is_empty());
        assert!(drift.out_of_order.is_empty());
        // Pending is not itself drift (it is normal forward progress).
        assert!(!drift.has_drift());
        assert!(!drift.is_synced());
    }

    #[test]
    fn fr_dx_004__unknown_applied_is_drift() {
        let drift = diff_applied(&three(), &[1, 2, 9]).expect("diffed");
        assert_eq!(drift.unknown, vec![9]);
        assert_eq!(drift.pending, vec![3]);
        assert!(drift.has_drift());
    }

    #[test]
    fn fr_dx_004__out_of_order_is_drift() {
        // 3 applied before 2: the target is not the manifest's order.
        let drift = diff_applied(&three(), &[1, 3, 2]).expect("diffed");
        assert_eq!(drift.out_of_order, vec![2]);
        assert_eq!(drift.pending, Vec::<u32>::new());
        assert!(drift.has_drift());
    }

    #[test]
    fn fr_dx_004__duplicate_or_oversized_applied_rejected() {
        assert_eq!(
            diff_applied(&three(), &[1, 1]),
            Err(ManifestError::DuplicateVersion)
        );
        let too_many = vec![0u32; MAX_MIGRATIONS + 1];
        assert_eq!(
            diff_applied(&three(), &too_many),
            Err(ManifestError::TooMany)
        );
    }

    #[test]
    fn fr_db_010__manifest_report_is_in_apply_order() {
        let manifest = three();
        let sql = |version: u32| match version {
            1 => Some("CREATE TABLE t (id int);".to_string()),
            2 => Some("DROP TABLE t;".to_string()),
            3 => Some("CREATE INDEX idx ON t (id);".to_string()),
            _ => None,
        };
        let report = assess_manifest_risk(&manifest, sql).expect("report");
        assert_eq!(report.files.len(), 3);
        assert_eq!(
            report
                .files
                .iter()
                .map(|file| file.version)
                .collect::<Vec<_>>(),
            vec![1, 2, 3]
        );
    }

    #[test]
    fn fr_db_010__report_flags_danger_and_caution() {
        let manifest = three();
        let sql = |version: u32| match version {
            1 => Some("CREATE TABLE t (id int);".to_string()),
            2 => Some("DROP TABLE t;".to_string()),
            3 => Some("ALTER TABLE t ADD COLUMN c int;".to_string()),
            _ => None,
        };
        let report = assess_manifest_risk(&manifest, sql).expect("report");
        assert!(report.blocks_unattended());
        assert_eq!(report.highest(), Some(RiskLevel::Danger));
        assert!(!report.is_clean());
        assert_eq!(report.total_findings(), 2);
        let caution = report
            .files
            .iter()
            .find(|file| file.version == 3)
            .expect("file 3");
        assert!(caution
            .findings
            .iter()
            .all(|finding| finding.level == RiskLevel::Caution));
    }

    #[test]
    fn fr_db_010__clean_manifest_is_clean_and_not_blocking() {
        let manifest = three();
        let sql = |_version: u32| Some("SELECT 1;".to_string());
        let report = assess_manifest_risk(&manifest, sql).expect("report");
        assert!(report.is_clean());
        assert_eq!(report.highest(), None);
        assert!(!report.blocks_unattended());
        assert_eq!(report.total_findings(), 0);
    }

    #[test]
    fn fr_db_010__missing_sql_fails_closed() {
        let manifest = three();
        let sql = |version: u32| (version != 2).then(|| "SELECT 1;".to_string());
        assert_eq!(
            assess_manifest_risk(&manifest, sql),
            Err(ManifestError::MissingSql)
        );
    }

    #[test]
    fn fr_db_010__oversized_sql_fails_closed() {
        let manifest = three();
        let big = "x".repeat(MAX_SQL_BYTES + 1);
        let sql = move |_version: u32| Some(big.clone());
        assert_eq!(
            assess_manifest_risk(&manifest, sql),
            Err(ManifestError::TooLarge)
        );
    }
}
