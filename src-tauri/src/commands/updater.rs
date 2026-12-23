/// What Twig does about new versions of itself.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "lowercase")]
pub enum UpdaterMode {
    /// Download and install them.
    Install,
    /// Say that one is out and link to the download.
    Notify,
    /// Nothing: a package manager does it, or this is a dev build.
    None,
}

/// How this install gets its updates.
///
/// On Linux the updater replaces the package the binary was bundled in
/// (AppImage file, or `dpkg -i` / `rpm -U` for deb/rpm). That is only
/// correct when that package manager actually owns the running binary:
/// the AUR `twig-bin` package ships the binary extracted from the `.deb`,
/// so it reports a deb bundle but must be updated through pacman instead.
/// Dev builds report no bundle type at all.
#[tauri::command]
pub async fn updater_mode() -> UpdaterMode {
    #[cfg(target_os = "linux")]
    {
        use tauri::utils::{config::BundleType, platform::bundle_type};

        // The binary inside a Flatpak is the deb build and can't be replaced.
        if std::env::var_os("FLATPAK_ID").is_some() {
            return flatpak_mode(std::env::var("TWIG_UPDATES").ok().as_deref());
        }

        let own = match bundle_type() {
            Some(BundleType::AppImage) => std::env::var_os("APPIMAGE").is_some(),
            Some(BundleType::Deb) => exe_owned_by("dpkg", "-S").await,
            Some(BundleType::Rpm) => exe_owned_by("rpm", "-qf").await,
            _ => false,
        };
        if own {
            UpdaterMode::Install
        } else {
            UpdaterMode::None
        }
    }
    #[cfg(not(target_os = "linux"))]
    {
        UpdaterMode::Install
    }
}

/// Flatpak updates apps that came from a repository, but not a bundle from the
/// releases page: its manifest sets `TWIG_UPDATES=notify`.
#[cfg(target_os = "linux")]
fn flatpak_mode(twig_updates: Option<&str>) -> UpdaterMode {
    match twig_updates {
        Some("notify") => UpdaterMode::Notify,
        _ => UpdaterMode::None,
    }
}

/// Ask a package manager whether it owns the running executable.
/// Returns false if the tool is missing (e.g. no dpkg on Arch).
#[cfg(target_os = "linux")]
async fn exe_owned_by(tool: &str, query_flag: &str) -> bool {
    let Ok(exe) = std::env::current_exe().and_then(|p| p.canonicalize()) else {
        return false;
    };
    crate::process::command(tool)
        .arg(query_flag)
        .arg(exe)
        .stdin(std::process::Stdio::null())
        .stdout(std::process::Stdio::null())
        .stderr(std::process::Stdio::null())
        .status()
        .await
        .map(|s| s.success())
        .unwrap_or(false)
}

#[cfg(all(test, target_os = "linux"))]
mod tests {
    use super::*;

    #[test]
    fn only_a_flatpak_bundle_tells_about_updates() {
        assert_eq!(flatpak_mode(Some("notify")), UpdaterMode::Notify);
        assert_eq!(flatpak_mode(None), UpdaterMode::None);
        assert_eq!(serde_json::to_string(&UpdaterMode::Notify).unwrap(), "\"notify\"");
    }
}
