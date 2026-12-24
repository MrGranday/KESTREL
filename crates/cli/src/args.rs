#![forbid(unsafe_code)]
//! Pure argument parsing: `argv` in, [`Options`] out. No I/O, no process
//! state — every case is a unit test (docs/standards/CODING_STANDARDS.md §1: pure core).

/// Cap on accepted arguments (program name excluded). Anything more fails
/// closed instead of being scanned (SEC-CODE-07).
pub const MAX_ARGS: usize = 64;

/// A shell that `completions` can emit a script for (FR-DX-009).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ShellKind {
    Bash,
    Zsh,
    Fish,
    PowerShell,
}

/// Parsed command. Only implemented commands exist here: anything else is a
/// [`ParseError::UnknownCommand`], never a stub.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Command {
    Help,
    Version,
    Init {
        dir: Option<String>,
    },
    Status {
        dir: Option<String>,
    },
    MigratePlan {
        dir: Option<String>,
    },
    MigrateDrift {
        dir: Option<String>,
        applied: Vec<u32>,
    },
    Completions {
        shell: ShellKind,
    },
    Login,
}

/// Parsed invocation: global flags plus one command.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Options {
    pub json: bool,
    pub command: Command,
}

/// Argument failure. Messages are static text (safe to print anywhere).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ParseError {
    /// No command given, or too many arguments.
    Usage,
    /// First non-flag token is not a known command.
    UnknownCommand,
    /// A command got the wrong number of positional arguments.
    BadArity,
}

impl std::fmt::Display for ParseError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            ParseError::Usage => write!(f, "usage: kestrel [--json] <command> [--help]"),
            ParseError::UnknownCommand => {
                write!(f, "unknown command (see: kestrel --help)")
            }
            ParseError::BadArity => write!(f, "wrong number of arguments for command"),
        }
    }
}

impl std::error::Error for ParseError {}

/// Parse `argv` (including the program name at index 0).
/// Flags (`--json`, `--help`/`-h`, `--version`/`-V`) precede one command;
/// `init`/`status` take at most one positional directory; `migrate` takes
/// exactly one verb (`plan`) plus at most one directory.
pub fn parse(argv: &[String]) -> Result<Options, ParseError> {
    let rest = argv.get(1..).ok_or(ParseError::Usage)?;
    if rest.len() > MAX_ARGS {
        return Err(ParseError::Usage);
    }
    let mut json = false;
    let mut help = false;
    let mut version = false;
    let mut words: Vec<&str> = Vec::new();
    for arg in rest {
        match arg.as_str() {
            "--json" => json = true,
            "--help" | "-h" => help = true,
            "--version" | "-V" => version = true,
            other => words.push(other),
        }
    }
    // Help/version win wherever they appear; `--json` still applies.
    if help {
        return Ok(Options {
            json,
            command: Command::Help,
        });
    }
    if version {
        return Ok(Options {
            json,
            command: Command::Version,
        });
    }
    let (name, positionals) = match words.split_first() {
        Some(pair) => pair,
        None => return Err(ParseError::Usage),
    };
    if name.starts_with('-') {
        return Err(ParseError::UnknownCommand);
    }
    let command = match *name {
        "init" => Command::Init {
            dir: single_dir(positionals)?,
        },
        "status" => Command::Status {
            dir: single_dir(positionals)?,
        },
        "migrate" => parse_migrate(positionals)?,
        "completions" => match positionals {
            // Exactly one shell; missing/extra is arity (BadArity) while an
            // unrecognized shell is unknown — never a guess.
            [shell] => Command::Completions {
                shell: parse_shell(shell)?,
            },
            _ => return Err(ParseError::BadArity),
        },
        // `login` takes no positionals (device flow lands in later slices).
        "login" => match positionals {
            [] => Command::Login,
            _ => return Err(ParseError::BadArity),
        },
        _ => return Err(ParseError::UnknownCommand),
    };
    Ok(Options { json, command })
}

/// Parse `migrate <verb> ...`: `plan [dir]` and `drift [dir] --applied <v1,v2,...>`.
fn parse_migrate(positionals: &[&str]) -> Result<Command, ParseError> {
    match positionals {
        ["plan"] => Ok(Command::MigratePlan { dir: None }),
        ["plan", target] => Ok(Command::MigratePlan {
            dir: Some((*target).to_string()),
        }),
        ["drift", rest @ ..] => parse_migrate_drift(rest),
        [_verb] => Err(ParseError::UnknownCommand),
        _ => Err(ParseError::BadArity),
    }
}

fn parse_migrate_drift(rest: &[&str]) -> Result<Command, ParseError> {
    let mut dir: Option<String> = None;
    let mut applied_raw: Option<&str> = None;
    let mut i = 0;
    while i < rest.len() {
        let tok = rest[i];
        if tok == "--applied" {
            let val = rest.get(i + 1).ok_or(ParseError::BadArity)?;
            if applied_raw.is_some() {
                return Err(ParseError::BadArity);
            }
            applied_raw = Some(*val);
            i += 2;
        } else if let Some(val) = tok.strip_prefix("--applied=") {
            if applied_raw.is_some() {
                return Err(ParseError::BadArity);
            }
            applied_raw = Some(val);
            i += 1;
        } else if tok.starts_with('-') || dir.is_some() {
            return Err(ParseError::BadArity);
        } else {
            dir = Some(tok.to_string());
            i += 1;
        }
    }
    let raw = applied_raw.ok_or(ParseError::BadArity)?;
    let applied = parse_applied_versions(raw)?;
    Ok(Command::MigrateDrift { dir, applied })
}

fn parse_applied_versions(raw: &str) -> Result<Vec<u32>, ParseError> {
    if raw.is_empty() {
        return Ok(Vec::new());
    }
    let mut versions = Vec::new();
    for part in raw.split(',') {
        if part.is_empty() || !part.bytes().all(|b| b.is_ascii_digit()) {
            return Err(ParseError::BadArity);
        }
        let v = part.parse::<u32>().map_err(|_| ParseError::BadArity)?;
        versions.push(v);
        if versions.len() > kestrel_migrate::MAX_MIGRATIONS {
            return Err(ParseError::Usage);
        }
    }
    Ok(versions)
}

/// Map a shell word to [`ShellKind`]; unknown words fail closed.
fn parse_shell(raw: &str) -> Result<ShellKind, ParseError> {
    match raw {
        "bash" => Ok(ShellKind::Bash),
        "zsh" => Ok(ShellKind::Zsh),
        "fish" => Ok(ShellKind::Fish),
        "powershell" | "pwsh" => Ok(ShellKind::PowerShell),
        _ => Err(ParseError::UnknownCommand),
    }
}

/// At most one positional directory (`init`/`status` shape).
fn single_dir(positionals: &[&str]) -> Result<Option<String>, ParseError> {
    match positionals {
        [] => Ok(None),
        [only] => Ok(Some((*only).to_string())),
        _ => Err(ParseError::BadArity),
    }
}

#[cfg(test)]
#[allow(non_snake_case)] // docs/standards/TESTING.md §2: test names embed requirement IDs (e.g. `fr_db_003__...`)
mod tests {
    use super::*;

    fn argv(words: &[&str]) -> Vec<String> {
        std::iter::once("kestrel")
            .chain(words.iter().copied())
            .map(str::to_string)
            .collect()
    }

    #[test]
    fn fr_dx_001__help_and_version_short_circuit() {
        assert_eq!(
            parse(&argv(&["--help"])),
            Ok(Options {
                json: false,
                command: Command::Help,
            })
        );
        assert_eq!(
            parse(&argv(&["-h", "--json"])),
            Ok(Options {
                json: true,
                command: Command::Help,
            })
        );
        assert_eq!(
            parse(&argv(&["--version"])),
            Ok(Options {
                json: false,
                command: Command::Version,
            })
        );
        assert_eq!(
            parse(&argv(&["-V"])),
            Ok(Options {
                json: false,
                command: Command::Version,
            })
        );
    }

    #[test]
    fn fr_dx_001__init_and_status_with_optional_dir() {
        assert_eq!(
            parse(&argv(&["init"])),
            Ok(Options {
                json: false,
                command: Command::Init { dir: None },
            })
        );
        assert_eq!(
            parse(&argv(&["--json", "status", "mydir"])),
            Ok(Options {
                json: true,
                command: Command::Status {
                    dir: Some("mydir".to_string()),
                },
            })
        );
    }

    #[test]
    fn fr_dx_001__unknown_missing_and_extra_args_fail_closed() {
        assert_eq!(parse(&argv(&[])), Err(ParseError::Usage));
        assert_eq!(parse(&argv(&["deploy"])), Err(ParseError::UnknownCommand));
        assert_eq!(parse(&argv(&["whoami"])), Err(ParseError::UnknownCommand));
        assert_eq!(parse(&argv(&["--bogus"])), Err(ParseError::UnknownCommand));
        assert_eq!(parse(&argv(&["init", "a", "b"])), Err(ParseError::BadArity));
        let many = vec!["x".to_string(); MAX_ARGS + 1];
        let mut full = vec!["kestrel".to_string()];
        full.extend(many);
        assert_eq!(parse(&full), Err(ParseError::Usage));
    }

    #[test]
    fn fr_db_005__migrate_plan_parses_only_plan_verb() {
        assert_eq!(
            parse(&argv(&["migrate", "plan"])),
            Ok(Options {
                json: false,
                command: Command::MigratePlan { dir: None },
            })
        );
        assert_eq!(
            parse(&argv(&["--json", "migrate", "plan", "db"])),
            Ok(Options {
                json: true,
                command: Command::MigratePlan {
                    dir: Some("db".to_string()),
                },
            })
        );
        // Bare `migrate` and over-long forms are arity errors; unbuilt
        // verbs (`apply`) are unknown — never stubs.
        assert_eq!(parse(&argv(&["migrate"])), Err(ParseError::BadArity));
        assert_eq!(
            parse(&argv(&["migrate", "apply"])),
            Err(ParseError::UnknownCommand)
        );
        assert_eq!(
            parse(&argv(&["migrate", "plan", "a", "b"])),
            Err(ParseError::BadArity)
        );
    }

    #[test]
    fn fr_dx_009__completions_parse_known_shells() {
        for (word, shell) in [
            ("bash", ShellKind::Bash),
            ("zsh", ShellKind::Zsh),
            ("fish", ShellKind::Fish),
            ("powershell", ShellKind::PowerShell),
            ("pwsh", ShellKind::PowerShell),
        ] {
            assert_eq!(
                parse(&argv(&["completions", word])),
                Ok(Options {
                    json: false,
                    command: Command::Completions { shell },
                })
            );
        }
        assert_eq!(
            parse(&argv(&["--json", "completions", "bash"])),
            Ok(Options {
                json: true,
                command: Command::Completions {
                    shell: ShellKind::Bash,
                },
            })
        );
    }

    #[test]
    fn fr_dx_009__completions_missing_or_unknown_shell_fails_closed() {
        // Missing shell is arity; an unrecognized shell is unknown — never a
        // guess that silently emits the wrong completion script.
        assert_eq!(parse(&argv(&["completions"])), Err(ParseError::BadArity));
        assert_eq!(
            parse(&argv(&["completions", "tcsh"])),
            Err(ParseError::UnknownCommand)
        );
        assert_eq!(
            parse(&argv(&["completions", "bash", "zsh"])),
            Err(ParseError::BadArity)
        );
    }

    #[test]
    fn fr_dx_001__login_takes_no_positionals() {
        assert_eq!(
            parse(&argv(&["login"])),
            Ok(Options {
                json: false,
                command: Command::Login,
            })
        );
        assert_eq!(
            parse(&argv(&["--json", "login"])),
            Ok(Options {
                json: true,
                command: Command::Login,
            })
        );
        assert_eq!(parse(&argv(&["login", "extra"])), Err(ParseError::BadArity));
    }

    #[test]
    fn sec_code_08__parse_errors_are_static_text() {
        // Error text never echoes argv: hostile input cannot reach output.
        let hostile = "init; rm -rf / --json $(evil)";
        let err = parse(&argv(&[hostile])).unwrap_err();
        assert_eq!(err, ParseError::UnknownCommand);
        assert!(!format!("{err}").contains("rm"));
    }

    #[test]
    fn fr_dx_004__migrate_drift_parses_applied_and_rejects_bad_flags() {
        assert_eq!(
            parse(&argv(&[
                "migrate",
                "drift",
                "db/migrations",
                "--applied",
                "1,2"
            ])),
            Ok(Options {
                json: false,
                command: Command::MigrateDrift {
                    dir: Some("db/migrations".to_string()),
                    applied: vec![1, 2],
                },
            })
        );
        assert_eq!(
            parse(&argv(&["migrate", "drift", "--applied="])),
            Ok(Options {
                json: false,
                command: Command::MigrateDrift {
                    dir: None,
                    applied: vec![],
                },
            })
        );
        assert_eq!(
            parse(&argv(&["migrate", "drift"])),
            Err(ParseError::BadArity)
        );
        assert_eq!(
            parse(&argv(&["migrate", "drift", "--applied", "1,bad"])),
            Err(ParseError::BadArity)
        );
    }
}
