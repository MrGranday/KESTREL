#![forbid(unsafe_code)]
//! Typed config — docs/architecture/ARCHITECTURE.md §9 (no ad-hoc env reads scattered in code).
//! Secrets arrive only as `Secret<String>` from the secret-manager interface
//! (SEC-SEC-01); this struct never reads files/env itself — the binary does.

use crate::limits::RequestLimits;

/// Which deployment mode this binary runs in (SRS §8.4).
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum DeploymentMode {
    Local,
    Ci,
    Preview,
    Staging,
    Production,
}

impl DeploymentMode {
    pub fn parse(s: &str) -> Result<Self, &'static str> {
        match s {
            "local" => Ok(Self::Local),
            "ci" => Ok(Self::Ci),
            "preview" => Ok(Self::Preview),
            "staging" => Ok(Self::Staging),
            "production" => Ok(Self::Production),
            _ => Err("unknown deployment mode"),
        }
    }

    /// Production enables the strictest defaults (SEC-CODE-12).
    pub fn is_production(&self) -> bool {
        matches!(self, Self::Production)
    }
}

/// Validated service config. Constructed once at startup, immutable after.
#[derive(Debug, Clone)]
pub struct ServiceConfig {
    pub mode: DeploymentMode,
    pub bind_addr: String,
    pub limits: RequestLimits,
}

impl ServiceConfig {
    pub fn validate(&self) -> Result<(), &'static str> {
        if self.bind_addr.is_empty() || self.bind_addr.len() > 253 {
            return Err("bind_addr must be 1..=253 chars");
        }
        self.limits.validate()?;
        Ok(())
    }
}

#[cfg(test)]
#[allow(non_snake_case)] // docs/standards/TESTING.md §2: test names embed requirement IDs (e.g. `fr_db_003__...`)
mod tests {
    use super::*;

    #[test]
    fn arch_09__deployment_mode_parses_known_modes() {
        assert_eq!(DeploymentMode::parse("local"), Ok(DeploymentMode::Local));
        assert_eq!(
            DeploymentMode::parse("production"),
            Ok(DeploymentMode::Production)
        );
        assert!(DeploymentMode::parse("prod").is_err());
    }

    #[test]
    fn sec_code_12__empty_bind_addr_rejected() {
        let c = ServiceConfig {
            mode: DeploymentMode::Local,
            bind_addr: String::new(),
            limits: RequestLimits::default(),
        };
        assert!(c.validate().is_err());
    }
}
