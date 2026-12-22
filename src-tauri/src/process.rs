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

use std::ffi::{OsStr, OsString};
use std::path::{Path, PathBuf};
use std::sync::OnceLock;

#[cfg(windows)]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

/// Mount point of the AppImage this process runs from, if any. (`APPDIR`
/// alone may be inherited from another AppImage, e.g. a terminal.)
pub(crate) fn appimage_dir() -> Option<PathBuf> {
    let dir = PathBuf::from(std::env::var_os("APPDIR").filter(|d| !d.is_empty())?);
    let exe = std::env::current_exe().ok()?;
    exe.starts_with(&dir).then_some(dir)
}

/// Whether `path` lies in an AppImage: the one at `appdir`, or another one
/// whose AppRun changed the environment before ours. After an in-app update
/// the new version is started by the old one, so it inherits the old
/// version's library paths behind its own.
fn in_appimage(path: &Path, appdir: &Path) -> bool {
    path.starts_with(appdir)
        || path.components().any(|c| {
            let name = c.as_os_str().to_string_lossy();
            name.starts_with(".mount_") || name.starts_with("appimage_extracted_")
        })
}

/// Environment changes that hide the AppImage at `appdir` from child
/// processes: `(name, new value)`, `None` meaning "unset".
///
/// AppRun points `LD_LIBRARY_PATH`, `PYTHONHOME`, `GTK_PATH`, … into the
/// bundle. Inherited by the *system's* git, that loads our older libraries
/// into it: `git-remote-https` dies on a missing nghttp2 symbol, Python hooks
/// don't start, gpg gets a foreign libgcrypt.
fn unbundled_env(
    vars: impl Iterator<Item = (OsString, OsString)>,
    appdir: &Path,
) -> Vec<(OsString, Option<OsString>)> {
    let mut out = Vec::new();
    for (key, value) in vars {
        // Set by AppRun's GTK hook without mentioning the bundle.
        if key == "GDK_BACKEND" || key == "GTK_THEME" {
            out.push((key, None));
            continue;
        }
        if key == "APPDIR" || key == "APPIMAGE" {
            continue;
        }
        let entries: Vec<PathBuf> = std::env::split_paths(&value).collect();
        if !entries.iter().any(|p| p.starts_with(appdir)) {
            continue;
        }
        let kept: Vec<PathBuf> = entries
            .into_iter()
            .filter(|p| !p.as_os_str().is_empty() && !in_appimage(p, appdir))
            .collect();
        let kept = (!kept.is_empty()).then(|| std::env::join_paths(kept).ok()).flatten();
        out.push((key, kept));
    }
    out
}

/// Give a child the user's environment instead of the AppImage's. For the
/// commands `launch.rs` builds itself; [`std_command`] already does this.
pub(crate) fn use_host_env(cmd: &mut std::process::Command) {
    static CHANGES: OnceLock<Vec<(OsString, Option<OsString>)>> = OnceLock::new();
    let changes = CHANGES.get_or_init(|| match appimage_dir() {
        Some(dir) => unbundled_env(std::env::vars_os(), &dir),
        None => Vec::new(),
    });
    for (key, value) in changes {
        match value {
            Some(v) => cmd.env(key, v),
            None => cmd.env_remove(key),
        };
    }
}

/// A `std::process::Command` that never opens a console window and doesn't
/// see the AppImage's bundled libraries.
pub(crate) fn std_command(program: impl AsRef<OsStr>) -> std::process::Command {
    let mut cmd = std::process::Command::new(program);
    use_host_env(&mut cmd);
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
    use super::*;

    #[cfg(unix)]
    #[test]
    fn children_do_not_see_the_appimage() {
        let vars = [
            ("LD_LIBRARY_PATH", "/tmp/.mount_Twig/usr/lib/:/tmp/.mount_Twig/lib"),
            ("PATH", "/tmp/.mount_Twig/usr/bin/:/usr/local/bin:/usr/bin"),
            ("PYTHONHOME", "/tmp/.mount_Twig/usr/"),
            ("GDK_BACKEND", "x11"),
            ("APPDIR", "/tmp/.mount_Twig"),
            ("HOME", "/home/u"),
            ("OTHER", "/tmp/.mount_TwigOther/x"),
        ];
        let out = unbundled_env(
            vars.iter().map(|(k, v)| (OsString::from(k), OsString::from(v))),
            Path::new("/tmp/.mount_Twig"),
        );
        let expect: Vec<(OsString, Option<OsString>)> = vec![
            ("LD_LIBRARY_PATH".into(), None),
            ("PATH".into(), Some("/usr/local/bin:/usr/bin".into())),
            ("PYTHONHOME".into(), None),
            ("GDK_BACKEND".into(), None),
        ];
        assert_eq!(out, expect);
    }

    /// An in-app update: the old version (mounted or extracted) starts the
    /// new one, whose AppRun puts its own paths in front of the old ones.
    #[cfg(unix)]
    #[test]
    fn children_do_not_see_the_version_before_an_update() {
        for (new, old) in [
            ("/tmp/.mount_TwigNew", "/tmp/.mount_TwigOld"),
            ("/tmp/appimage_extracted_0b", "/tmp/appimage_extracted_0a"),
        ] {
            let vars = [
                ("LD_LIBRARY_PATH", format!("{new}/usr/lib/:{old}/usr/lib/:{old}/lib64/")),
                ("PATH", format!("{new}/usr/bin/:{old}/usr/bin/:/usr/local/bin:/usr/bin")),
            ];
            let out = unbundled_env(
                vars.iter().map(|(k, v)| (OsString::from(k), OsString::from(v))),
                Path::new(new),
            );
            let expect: Vec<(OsString, Option<OsString>)> = vec![
                ("LD_LIBRARY_PATH".into(), None),
                ("PATH".into(), Some("/usr/local/bin:/usr/bin".into())),
            ];
            assert_eq!(out, expect);
        }
    }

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
