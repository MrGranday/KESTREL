#![forbid(unsafe_code)]
//! Local developer stack & `kestrel.toml` validator (`P1-E05-T01`, `FR-DX-003`,
//! `SRS_v2.1.md` §11.6).
//!
//! Security & reliability invariants:
//! - `kestrel.toml` is committed to Git, so inline secrets (raw keys, passwords,
//!   tokens) are rejected fail-closed; only `env:<VAR>` or `kms:<ALIAS>`
//!   references are accepted (`SEC-SEC-01`, `SRS` §11.6).
//! - All local stack ports are validated as non-privileged (`>= 1024`) and
//!   distinct, bound to `127.0.0.1` by default (`SEC-CODE-12`).
//! - Startup/shutdown lifecycle is modeled as an explicit state machine with
//!   dependency ordering: `postgres -> control-plane -> gateway -> data-api -> studio`.

use std::collections::HashSet;

pub const MAX_CONFIG_BYTES: usize = 65_536;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum LocalError {
    OversizedConfig,
    SyntaxError,
    MissingField,
    InlineSecretRejected,
    PortConflict,
    InvalidPort,
    IllegalTransition,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct KestrelTomlConfig {
    pub project_name: String,
    pub region: String,
    pub postgres_port: u16,
    pub gateway_port: u16,
    pub control_plane_port: u16,
    pub studio_port: u16,
    pub secret_refs: Vec<(String, String)>,
}

/// Parse and validate a `kestrel.toml` config file (`SRS` §11.6).
pub fn parse_kestrel_toml(raw: &str) -> Result<KestrelTomlConfig, LocalError> {
    if raw.len() > MAX_CONFIG_BYTES {
        return Err(LocalError::OversizedConfig);
    }
    let mut project_name: Option<String> = None;
    let mut region = "eu-central-1".to_string();
    let mut postgres_port: u16 = 54322;
    let mut gateway_port: u16 = 54321;
    let mut control_plane_port: u16 = 3001;
    let mut studio_port: u16 = 5173;
    let mut secret_refs: Vec<(String, String)> = Vec::new();
    let mut section = String::new();

    for line in raw.lines() {
        let trimmed = strip_toml_comment(line).trim();
        if trimmed.is_empty() {
            continue;
        }
        if trimmed.starts_with('[') && trimmed.ends_with(']') {
            section = trimmed[1..trimmed.len() - 1].trim().to_string();
            continue;
        }
        let (k, v_raw) = trimmed.split_once('=').ok_or(LocalError::SyntaxError)?;
        let key = k.trim();
        let val = unquote_toml_value(v_raw.trim())?;

        match (section.as_str(), key) {
            ("" | "project", "name") => {
                if val.is_empty() || val.len() > 63 {
                    return Err(LocalError::SyntaxError);
                }
                project_name = Some(val);
            }
            ("" | "project", "region") => {
                if val.is_empty() || val.len() > 32 {
                    return Err(LocalError::SyntaxError);
                }
                region = val;
            }
            ("local", "postgres_port") => postgres_port = parse_unprivileged_port(&val)?,
            ("local", "gateway_port") => gateway_port = parse_unprivileged_port(&val)?,
            ("local", "control_plane_port") => {
                control_plane_port = parse_unprivileged_port(&val)?;
            }
            ("local", "studio_port") => studio_port = parse_unprivileged_port(&val)?,
            ("secrets", secret_key) => {
                if !is_secret_reference(&val) {
                    return Err(LocalError::InlineSecretRejected);
                }
                secret_refs.push((secret_key.to_string(), val));
            }
            _ => {}
        }
    }

    let project_name = project_name.ok_or(LocalError::MissingField)?;
    let ports = [postgres_port, gateway_port, control_plane_port, studio_port];
    let unique: HashSet<u16> = ports.iter().copied().collect();
    if unique.len() != ports.len() {
        return Err(LocalError::PortConflict);
    }

    Ok(KestrelTomlConfig {
        project_name,
        region,
        postgres_port,
        gateway_port,
        control_plane_port,
        studio_port,
        secret_refs,
    })
}

fn is_secret_reference(val: &str) -> bool {
    (val.starts_with("env:") && val.len() > 4) || (val.starts_with("kms:") && val.len() > 4)
}

fn parse_unprivileged_port(raw: &str) -> Result<u16, LocalError> {
    let port = raw.parse::<u16>().map_err(|_| LocalError::InvalidPort)?;
    if port < 1024 {
        return Err(LocalError::InvalidPort);
    }
    Ok(port)
}

fn unquote_toml_value(raw: &str) -> Result<String, LocalError> {
    if raw.starts_with('"') && raw.ends_with('"') && raw.len() >= 2 {
        return Ok(raw[1..raw.len() - 1].to_string());
    }
    if !raw.is_empty() && raw.bytes().all(|b| b.is_ascii_digit()) {
        return Ok(raw.to_string());
    }
    Err(LocalError::SyntaxError)
}

fn strip_toml_comment(line: &str) -> &str {
    let mut in_quotes = false;
    for (idx, ch) in line.char_indices() {
        if ch == '"' {
            in_quotes = !in_quotes;
        } else if ch == '#' && !in_quotes {
            return &line[..idx];
        }
    }
    line
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum StackState {
    Stopped,
    StartingPostgres,
    StartingServices,
    Ready,
    Stopping,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ServiceUnit {
    Postgres,
    ControlPlane,
    Gateway,
    DataApi,
    Studio,
}

/// Deterministic local stack lifecycle state machine (`kestrel dev`).
#[derive(Debug)]
pub struct LocalStackSupervisor {
    pub state: StackState,
    pub bind_addr: &'static str,
    pub config: KestrelTomlConfig,
    pub healthy: Vec<ServiceUnit>,
}

impl LocalStackSupervisor {
    pub fn new(config: KestrelTomlConfig) -> Self {
        Self {
            state: StackState::Stopped,
            bind_addr: "127.0.0.1",
            config,
            healthy: Vec::new(),
        }
    }

    pub fn begin_start(&mut self) -> Result<(), LocalError> {
        if self.state != StackState::Stopped {
            return Err(LocalError::IllegalTransition);
        }
        self.state = StackState::StartingPostgres;
        Ok(())
    }

    pub fn mark_postgres_ready(&mut self) -> Result<(), LocalError> {
        if self.state != StackState::StartingPostgres {
            return Err(LocalError::IllegalTransition);
        }
        self.healthy.push(ServiceUnit::Postgres);
        self.state = StackState::StartingServices;
        Ok(())
    }

    pub fn mark_services_ready(&mut self) -> Result<(), LocalError> {
        if self.state != StackState::StartingServices {
            return Err(LocalError::IllegalTransition);
        }
        self.healthy.extend([
            ServiceUnit::ControlPlane,
            ServiceUnit::Gateway,
            ServiceUnit::DataApi,
            ServiceUnit::Studio,
        ]);
        self.state = StackState::Ready;
        Ok(())
    }

    pub fn stop(&mut self) -> Result<(), LocalError> {
        if self.state == StackState::Stopped {
            return Ok(());
        }
        self.state = StackState::Stopping;
        self.healthy.clear();
        self.state = StackState::Stopped;
        Ok(())
    }
}

#[cfg(test)]
#[allow(non_snake_case)]
mod tests {
    use super::*;

    #[test]
    fn fr_dx_003__parses_valid_kestrel_toml_and_boots_supervisor() {
        let toml = r#"
[project]
name = "acme-app"
region = "eu-central-1"

[local]
postgres_port = 54322
gateway_port = 54321
control_plane_port = 3001
studio_port = 5173

[secrets]
smtp_pass = "env:SMTP_PASSWORD"
kms_key = "kms:alias/kestrel-local"
"#;
        let cfg = parse_kestrel_toml(toml).unwrap();
        assert_eq!(cfg.project_name, "acme-app");
        assert_eq!(cfg.secret_refs.len(), 2);

        let mut sup = LocalStackSupervisor::new(cfg);
        assert_eq!(sup.bind_addr, "127.0.0.1");
        sup.begin_start().unwrap();
        sup.mark_postgres_ready().unwrap();
        sup.mark_services_ready().unwrap();
        assert_eq!(sup.state, StackState::Ready);
        assert_eq!(sup.healthy.len(), 5);
        sup.stop().unwrap();
        assert_eq!(sup.state, StackState::Stopped);
    }

    #[test]
    fn sec_sec_01__rejects_inline_secrets_and_port_conflicts() {
        let inline_secret = r#"
[project]
name = "acme"
[secrets]
jwt_secret = "super-secret-plaintext-value"
"#;
        assert_eq!(
            parse_kestrel_toml(inline_secret),
            Err(LocalError::InlineSecretRejected)
        );

        let conflict = r#"
[project]
name = "acme"
[local]
postgres_port = 54321
gateway_port = 54321
"#;
        assert_eq!(parse_kestrel_toml(conflict), Err(LocalError::PortConflict));
    }
}
