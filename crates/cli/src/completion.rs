#![forbid(unsafe_code)]
//! Shell completion scripts (FR-DX-009: single static binary, JSON mode,
//! shell completion).
//!
//! Pure and static: [`script`] returns a compile-time string per shell, so
//! no user input ever reaches the emitted script (SEC-SC-01, SEC-CODE-07).
//! Tests assert each script mentions every command, so the scripts cannot
//! drift from the implemented command set without failing.

use crate::args::ShellKind;

/// Commands an interactive user can invoke (single source of truth for the
/// completion scripts). Test-only: the scripts above are static text, so
/// this exists to assert they never drift from the implemented commands.
#[cfg(test)]
const COMMANDS: &[&str] = &["init", "status", "login", "migrate", "completions"];

/// Bash completion: complete the first word with the command list and add
/// the global flags. `complete` with `-W` splits on whitespace.
const BASH: &str = r#"# kestrel bash completion (FR-DX-009)
_kestrel() {
    local words="init status login migrate completions --json --help --version"
    COMPREPLY=( $(compgen -W "${words}" -- "${COMP_WORDS[COMP_CWORD]}") )
}
complete -F _kestrel kestrel
"#;

/// Zsh completion via `compdef` + `_arguments` (no external functions).
const ZSH: &str = r#"#compdef kestrel
# kestrel zsh completion (FR-DX-009)
_kestrel() {
    local -a commands
    commands=(init status login migrate completions)
    _arguments \
        '--json[Machine-readable output]' \
        '--help[Show help]' \
        '--version[Show version]' \
        '1:command:($commands)' \
        '*::arg:->args'
}
compdef _kestrel kestrel
"#;

/// Fish completion: silence file completion, offer the commands and flags.
const FISH: &str = r#"# kestrel fish completion (FR-DX-009)
complete -c kestrel -f -a "init status login migrate completions" -d "kestrel command"
complete -c kestrel -l json -d "Machine-readable output"
complete -c kestrel -l help -s h -d "Show help"
complete -c kestrel -l version -s V -d "Show version"
"#;

/// PowerShell native completer (works in Windows PowerShell 5.1 and pwsh).
const POWERSHELL: &str = r#"# kestrel PowerShell completion (FR-DX-009)
Register-ArgumentCompleter -Native -CommandName kestrel -ScriptBlock {
    param($wordToComplete, $commandAst, $cursorPosition)
    @('init', 'status', 'login', 'migrate', 'completions', '--json', '--help', '--version') |
        Where-Object { $_ -like "$wordToComplete*" } |
        ForEach-Object { [System.Management.Automation.CompletionResult]::new($_) }
}
"#;

/// Completion script for `shell`. Static — never interpolates input.
pub fn script(shell: ShellKind) -> &'static str {
    match shell {
        ShellKind::Bash => BASH,
        ShellKind::Zsh => ZSH,
        ShellKind::Fish => FISH,
        ShellKind::PowerShell => POWERSHELL,
    }
}

#[cfg(test)]
#[allow(non_snake_case)] // docs/standards/TESTING.md §2: test names embed requirement IDs
mod tests {
    use super::*;

    #[test]
    fn fr_dx_009__every_shell_script_mentions_all_commands_and_flags() {
        for shell in [
            ShellKind::Bash,
            ShellKind::Zsh,
            ShellKind::Fish,
            ShellKind::PowerShell,
        ] {
            let text = script(shell);
            assert!(!text.is_empty(), "{shell:?}");
            for command in COMMANDS {
                assert!(text.contains(command), "{shell:?} missing {command}");
            }
            // Flag *names* (fish spells long options as `-l help`, so match
            // the name, not the `--` form).
            for flag in ["json", "help", "version"] {
                assert!(text.contains(flag), "{shell:?} missing {flag}");
            }
        }
    }

    #[test]
    fn fr_dx_009__each_script_is_shell_specific_and_static() {
        // Different shells get different syntax (a bash `complete -F` is not
        // a fish `complete -c`); and the output is pure text, no placeholders.
        assert!(script(ShellKind::Bash).contains("complete -F"));
        assert!(script(ShellKind::Zsh).contains("#compdef kestrel"));
        assert!(script(ShellKind::Fish).contains("complete -c kestrel"));
        assert!(script(ShellKind::PowerShell).contains("Register-ArgumentCompleter"));
    }
}
