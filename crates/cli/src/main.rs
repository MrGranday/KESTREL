#![forbid(unsafe_code)]
//! `kestrel` CLI scaffold — P1-E05-T01 (FR-DX-001/003/009 partial).
//!
//! Pure core (`args`): argument parsing with no I/O, fully unit-testable.
//! Thin shell (`main` + `commands`): `init` writes a `kestrel.json` marker
//! config, `status` reads it back. No network, no auth, no secrets yet —
//! `login`, `deploy`, migration and codegen commands arrive in later slices
//! (unknown commands fail closed with usage, never a stub that pretends).
//!
//! Bounds (SEC-CODE-07): argv capped, project names identifier-gated,
//! config file size-capped before parsing. Std-only (SEC-SC-01).

mod args;
mod commands;
mod completion;

use kestrel_cli::login;
use std::io::Write;

fn main() {
    let argv: Vec<String> = std::env::args().collect();
    let exit = match args::parse(&argv) {
        Ok(options) => run(options),
        Err(error) => {
            let _ = writeln!(std::io::stderr(), "error: {error}");
            2
        }
    };
    std::process::exit(exit);
}

/// Dispatch a parsed invocation. Returns the process exit code:
/// 0 success, 1 command failure, 2 usage error (parse path only).
fn run(options: args::Options) -> i32 {
    let outcome = match options.command {
        args::Command::Help => {
            print_help(options.json);
            return 0;
        }
        args::Command::Version => {
            print_version(options.json);
            return 0;
        }
        args::Command::Completions { shell } => {
            // A completion script is itself machine-readable text; `--json`
            // has no bearing on it, so it is emitted verbatim either way.
            println!("{}", completion::script(shell));
            return 0;
        }
        args::Command::Init { dir } => commands::init(&dir).map(Outcome::Report),
        args::Command::Status { dir } => commands::status(&dir).map(Outcome::Report),
        args::Command::MigratePlan { dir } => commands::migrate_plan(&dir).map(Outcome::Plan),
        args::Command::MigrateDrift { dir, applied } => {
            commands::migrate_drift(&dir, &applied).map(Outcome::Drift)
        }
        args::Command::Login => commands::login().map(Outcome::Login),
    };
    match outcome {
        Ok(Outcome::Report(report)) => {
            print_report(&report, options.json);
            0
        }
        Ok(Outcome::Plan(plan)) => {
            print_plan(&plan, options.json);
            0
        }
        Ok(Outcome::Drift(drift)) => {
            print_drift(&drift, options.json);
            0
        }
        Ok(Outcome::Login(outcome)) => {
            print_login(&outcome, options.json);
            0
        }
        Err(error) => {
            print_error(&error, options.json);
            1
        }
    }
}

/// The printable successes. Kept distinct (not one struct) so a
/// `status` report can never be mistaken for a migration plan or login
/// outcome.
enum Outcome {
    Report(commands::Report),
    Plan(commands::PlanReport),
    Drift(commands::DriftReport),
    Login(login::LoginOutcome),
}

fn print_help(json: bool) {
    if json {
        println!(
            "{{\"ok\":true,\"commands\":[\"init\",\"status\",\"login\",\"migrate plan\",\"migrate drift\",\"completions\"],\"flags\":[\"--json\",\"--help\",\"--version\"]}}"
        );
    } else {
        println!("kestrel — project CLI (scaffold)");
        println!();
        println!("Usage: kestrel [--json] <command>");
        println!();
        println!("Commands:");
        println!("  init [dir]            Create a project directory with kestrel.json");
        println!("  status [dir]          Show project status from kestrel.json");
        println!("  login                 Authenticate via the device flow");
        println!("  migrate plan [dir]    Dry-run migration manifest + risk report");
        println!("  migrate drift [dir]   Compare manifest against --applied <v1,v2,...>");
        println!("  completions <shell>   Print shell completion (bash|zsh|fish|powershell)");
        println!();
        println!("Flags:");
        println!("  --json     Machine-readable output");
        println!("  --help     This help");
        println!("  --version  Version");
    }
}

fn print_version(json: bool) {
    // Version comes from the binary itself, never from user input.
    const VERSION: &str = env!("CARGO_PKG_VERSION");
    if json {
        println!("{{\"ok\":true,\"version\":\"{VERSION}\"}}");
    } else {
        println!("kestrel {VERSION}");
    }
}

fn print_report(report: &commands::Report, json: bool) {
    if json {
        println!(
            "{{\"ok\":true,\"project\":\"{}\",\"detail\":\"{}\"}}",
            report.project, report.detail
        );
    } else {
        println!("project: {}", report.project);
        println!("status: {}", report.detail);
    }
}

fn print_drift(drift: &commands::DriftReport, json: bool) {
    if json {
        let fmt_list = |items: &[u32]| -> String {
            let parts: Vec<String> = items.iter().map(u32::to_string).collect();
            format!("[{}]", parts.join(","))
        };
        println!(
            "{{\"ok\":true,\"is_synced\":{},\"pending\":{},\"unknown\":{},\"out_of_order\":{}}}",
            drift.is_synced,
            fmt_list(&drift.pending),
            fmt_list(&drift.unknown),
            fmt_list(&drift.out_of_order)
        );
    } else {
        println!("synced: {}", drift.is_synced);
        println!("pending: {:?}", drift.pending);
        println!("unknown: {:?}", drift.unknown);
        println!("out_of_order: {:?}", drift.out_of_order);
    }
}

/// Render a migration plan. All interpolated values are envelope-safe by
/// construction: filenames passed manifest validation (gated charset),
/// reasons are static lib text, the rest are numbers.
fn print_plan(plan: &commands::PlanReport, json: bool) {
    if json {
        let mut out = format!(
            "{{\"ok\":true,\"files\":{},\"skipped\":{},\"dangers\":{},\"cautions\":{}",
            plan.files, plan.skipped, plan.dangers, plan.cautions
        );
        out.push_str(",\"gaps\":[");
        for (i, gap) in plan.gaps.iter().enumerate() {
            if i > 0 {
                out.push(',');
            }
            out.push_str(&gap.to_string());
        }
        out.push_str("],\"findings\":[");
        for (i, finding) in plan.findings.iter().enumerate() {
            if i > 0 {
                out.push(',');
            }
            out.push_str(&format!(
                "{{\"file\":\"{}\",\"level\":\"{}\",\"reason\":\"{}\",\"rollback\":\"{}\"}}",
                finding.file, finding.level, finding.reason, finding.rollback
            ));
        }
        out.push_str("]}");
        println!("{out}");
    } else {
        println!("migrations: {} (skipped {})", plan.files, plan.skipped);
        if plan.gaps.is_empty() {
            println!("gaps: none");
        } else {
            println!("gaps: {:?}", plan.gaps);
        }
        println!("dangers: {} cautions: {}", plan.dangers, plan.cautions);
        for finding in &plan.findings {
            println!("[{}] {}: {}", finding.level, finding.file, finding.reason);
            println!("    {}", finding.rollback);
        }
    }
}

/// Render a login outcome. Deliberately never prints the token (SEC-LOG-01):
/// only the terminal state is shown.
fn print_login(outcome: &login::LoginOutcome, json: bool) {
    let (ok, state) = match outcome {
        login::LoginOutcome::Pending => (false, "pending"),
        login::LoginOutcome::Authorized(_) => (true, "authorized"),
        login::LoginOutcome::Denied => (false, "denied"),
        login::LoginOutcome::Expired => (false, "expired"),
    };
    if json {
        println!("{{\"ok\":{ok},\"status\":\"{state}\"}}");
    } else {
        println!("login: {state}");
    }
}

fn print_error(error: &commands::CliError, json: bool) {
    if json {
        println!(
            "{{\"ok\":false,\"code\":\"{}\",\"message\":\"{}\"}}",
            error.code(),
            error
        );
    } else {
        let _ = writeln!(std::io::stderr(), "error [{}]: {error}", error.code());
    }
}
