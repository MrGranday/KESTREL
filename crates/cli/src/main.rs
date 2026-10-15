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
        args::Command::Init { dir } => commands::init(&dir),
        args::Command::Status { dir } => commands::status(&dir),
    };
    match outcome {
        Ok(report) => {
            print_report(&report, options.json);
            0
        }
        Err(error) => {
            print_error(&error, options.json);
            1
        }
    }
}

fn print_help(json: bool) {
    if json {
        println!(
            "{{\"ok\":true,\"commands\":[\"init\",\"status\"],\"flags\":[\"--json\",\"--help\",\"--version\"]}}"
        );
    } else {
        println!("kestrel — project CLI (scaffold)");
        println!();
        println!("Usage: kestrel [--json] <command>");
        println!();
        println!("Commands:");
        println!("  init [dir]    Create a project directory with kestrel.json");
        println!("  status [dir]  Show project status from kestrel.json");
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
