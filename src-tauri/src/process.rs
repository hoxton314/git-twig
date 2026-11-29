//! Child processes for console programs (git, gpg, ssh-keygen, …).
//!
//! On Windows, a console program started from a GUI app (which has no
//! console of its own) gets a brand-new console window. Twig runs git
//! constantly (status refreshes, graph loads, config reads), which shows up
//! as cmd windows flashing open and closed (issue #103). `CREATE_NO_WINDOW`
//! gives the child a hidden console instead; its own children (credential
//! helpers, ssh, hooks) inherit that hidden console. On other platforms the
//! builders below are plain `Command::new`.
//!
//! Always build commands through [`command`] / [`std_command`]; the
//! `no_raw_command_spawns` test fails on a bare `Command::new` in app code.
//! The one exception is `commands/launch.rs`, which starts the user's
//! terminal/editor and must keep its window.

use std::ffi::OsStr;

#[cfg(windows)]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

/// A `std::process::Command` that never opens a console window.
pub(crate) fn std_command(program: impl AsRef<OsStr>) -> std::process::Command {
    #[allow(unused_mut)]
    let mut cmd = std::process::Command::new(program);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    cmd
}

/// A `tokio::process::Command` that never opens a console window.
pub(crate) fn command(program: impl AsRef<OsStr>) -> tokio::process::Command {
    tokio::process::Command::from(std_command(program))
}

#[cfg(test)]
mod tests {
    use std::path::Path;

    /// App code before its `#[cfg(test)]` module.
    fn app_code(src: &str) -> &str {
        src.find("#[cfg(test)]").map_or(src, |i| &src[..i])
    }

    fn visit(dir: &Path, hits: &mut Vec<String>) {
        for entry in std::fs::read_dir(dir).expect("read src dir") {
            let path = entry.expect("dir entry").path();
            if path.is_dir() {
                visit(&path, hits);
                continue;
            }
            if path.extension() != Some(std::ffi::OsStr::new("rs")) {
                continue;
            }
            let rel = path.to_string_lossy().replace('\\', "/");
            if rel.ends_with("src/process.rs") || rel.ends_with("src/commands/launch.rs") {
                continue;
            }
            let src = std::fs::read_to_string(&path).expect("read source");
            for (n, line) in app_code(&src).lines().enumerate() {
                if line.contains("Command::new(") && !line.trim_start().starts_with("//") {
                    hits.push(format!("{rel}:{}: {}", n + 1, line.trim()));
                }
            }
        }
    }

    /// Guard for issue #103: every spawn must go through `process::command`
    /// / `std_command`, or Windows users get a console window per call.
    #[test]
    fn no_raw_command_spawns() {
        let mut hits = Vec::new();
        visit(&Path::new(env!("CARGO_MANIFEST_DIR")).join("src"), &mut hits);
        assert!(
            hits.is_empty(),
            "use crate::process::command / std_command instead of Command::new:\n{}",
            hits.join("\n")
        );
    }
}
