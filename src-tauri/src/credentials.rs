//! Secrets stored in the OS credential store (Secret Service / Keychain /
//! Windows Credential Manager) instead of `settings.json`.

use std::collections::BTreeMap;
use std::sync::Mutex;

use keyring_core::{Entry, Error as KeyringError};

use crate::error::TwigError;

const SERVICE: &str = "dev.twig.app";
const GITHUB_ACCOUNT: &str = "github-token";

fn keyring_error(e: KeyringError) -> TwigError {
    match e {
        KeyringError::PlatformFailure(_) | KeyringError::NoStorageAccess(_) => {
            TwigError::Keyring(format!(
                "{e}. On Linux, make sure a Secret Service provider \
                 (GNOME Keyring or KWallet) is running and unlocked."
            ))
        }
        other => TwigError::Keyring(other.to_string()),
    }
}

/// Whether the platform credential store has been installed as
/// `keyring_core`'s default store. Unlike keyring 3 (which connected per
/// call), the store is a long-lived object holding one connection, so:
/// creating it is retried until it succeeds (the Secret Service may not be
/// up yet at login), and it is rebuilt when a call fails at the platform
/// level (the keyring daemon restarted and the old connection is dead).
static STORE_READY: Mutex<bool> = Mutex::new(false);

fn store_lock() -> Result<std::sync::MutexGuard<'static, bool>, KeyringError> {
    STORE_READY
        .lock()
        .map_err(|_| KeyringError::Invalid("store".into(), "credential store lock poisoned".into()))
}

/// Errors after which the store's connection may be stale.
fn is_platform_error(e: &KeyringError) -> bool {
    matches!(e, KeyringError::PlatformFailure(_) | KeyringError::NoStorageAccess(_))
}

fn ensure_store(rebuild: bool) -> Result<(), KeyringError> {
    let mut ready = store_lock()?;
    if *ready && !rebuild {
        return Ok(());
    }
    *ready = false;
    #[cfg(target_os = "macos")]
    let store = apple_native_keyring_store::keychain::Store::new()?;
    #[cfg(target_os = "windows")]
    let store = windows_native_keyring_store::Store::new()?;
    #[cfg(all(unix, not(target_os = "macos")))]
    let store = zbus_secret_service_keyring_store::Store::new()?;
    keyring_core::set_default_store(store);
    *ready = true;
    Ok(())
}

// ── Session cache ────────────────────────────────────────────────────

/// Tokens already read from (or written to) the OS store in this session,
/// by account; `None` means "known to be absent".
///
/// Hosting features ask for a token often: CI status polling, the PR panel,
/// authenticated auto-fetch. Each keyring read is a D-Bus / Keychain round
/// trip, and with setups that confirm every access (KeePassXC's "confirm
/// when passwords are retrieved", a Secret Service collection that re-locks
/// after idle, macOS "Allow" prompts) each read is a prompt, so a Twig left
/// in the background kept asking for the keyring every so often. Tokens only
/// change through Twig's own setters (which update this cache), so one read
/// per account per session is enough. Errors are not cached: the next call
/// tries the store again.
static TOKEN_CACHE: Mutex<BTreeMap<String, Option<String>>> = Mutex::new(BTreeMap::new());

fn cached(account: &str) -> Option<Option<String>> {
    TOKEN_CACHE.lock().ok()?.get(account).cloned()
}

fn remember(account: &str, token: Option<String>) {
    if let Ok(mut cache) = TOKEN_CACHE.lock() {
        cache.insert(account.to_string(), token);
    }
}

fn forget(account: &str) {
    if let Ok(mut cache) = TOKEN_CACHE.lock() {
        cache.remove(account);
    }
}

/// Held across keyring calls, so callers that start together share one read
/// (each could be a prompt) and a slow read can't put an old token back into
/// the cache after a write.
static KEYRING_LOCK: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());

/// Read a token, from the session cache when possible.
async fn read_token(account: String) -> Result<Option<String>, TwigError> {
    if let Some(hit) = cached(&account) {
        return Ok(hit);
    }
    let _guard = KEYRING_LOCK.lock().await;
    if let Some(hit) = cached(&account) {
        return Ok(hit);
    }
    let token = run_as(account.clone(), |entry| match entry.get_password() {
        Ok(token) if !token.is_empty() => Ok(Some(token)),
        Ok(_) | Err(KeyringError::NoEntry) => Ok(None),
        Err(e) => Err(e),
    })
    .await?;
    remember(&account, token.clone());
    Ok(token)
}

/// Store a token (or delete it when `token` is `None`/empty) and keep the
/// session cache in step.
async fn write_token(account: String, token: Option<String>) -> Result<(), TwigError> {
    let _guard = KEYRING_LOCK.lock().await;
    let token = token.filter(|t| !t.is_empty());
    let value = token.clone();
    let result = run_as(account.clone(), move |entry| match value.as_deref() {
        Some(t) => entry.set_password(t),
        None => match entry.delete_credential() {
            Ok(()) | Err(KeyringError::NoEntry) => Ok(()),
            Err(e) => Err(e),
        },
    })
    .await;
    match &result {
        Ok(()) => remember(&account, token),
        // The store may or may not have changed; read it again next time.
        Err(_) => forget(&account),
    }
    result
}

/// Keyring backends block (D-Bus round trips, Keychain prompts), so run
/// them off the async worker threads.
async fn run_as<T, F>(account: impl Into<String>, f: F) -> Result<T, TwigError>
where
    T: Send + 'static,
    F: Fn(&Entry) -> Result<T, KeyringError> + Send + 'static,
{
    let account = account.into();
    tauri::async_runtime::spawn_blocking(move || {
        let attempt = |rebuild: bool| -> Result<T, KeyringError> {
            ensure_store(rebuild)?;
            let entry = Entry::new(SERVICE, &account)?;
            f(&entry)
        };
        match attempt(false) {
            // Stale connection (e.g. the keyring daemon restarted): reconnect once.
            Err(e) if is_platform_error(&e) => attempt(true),
            other => other,
        }
        .map_err(keyring_error)
    })
    .await
    .map_err(|e| TwigError::Task(e.to_string()))?
}

/// Keyring account of the GitHub token for `host`: one per host, so a
/// github.com token is never sent to an Enterprise server (or to a mistyped
/// host). github.com keeps the account name from before hosts were separate.
fn github_account(host: &str) -> String {
    if host.eq_ignore_ascii_case("github.com") {
        GITHUB_ACCOUNT.to_string()
    } else {
        provider_account("github", host)
    }
}

/// Read the stored GitHub token for `host`, if any.
pub async fn get_github_token(host: &str) -> Result<Option<String>, TwigError> {
    read_token(github_account(host)).await
}

/// Store the GitHub token for `host`, or delete it when `None` or empty.
pub async fn set_github_token(host: &str, token: Option<String>) -> Result<(), TwigError> {
    write_token(github_account(host), token).await
}

/// Before tokens were kept per host, the only one was stored under
/// github.com's account. Move it to the Enterprise `host` it belongs to.
pub async fn move_github_token_to(host: &str) -> Result<(), TwigError> {
    if github_account(host) == GITHUB_ACCOUNT || get_github_token(host).await?.is_some() {
        return Ok(());
    }
    let Some(token) = get_github_token("github.com").await? else { return Ok(()) };
    set_github_token(host, Some(token)).await?;
    set_github_token("github.com", None).await
}

// ── Hosting integrations: GitLab / Gitea tokens ─────────────────────

/// Keyring account for a provider token, scoped to the instance host so a
/// token is never sent to a different server after the URL is changed.
pub fn provider_account(provider: &str, host: &str) -> String {
    format!("{provider}-token:{}", host.to_ascii_lowercase())
}

/// Read a provider token stored under `account` (see `provider_account`).
pub async fn get_token_for(account: String) -> Result<Option<String>, TwigError> {
    read_token(account).await
}

/// Store (or with `None`/empty, delete) a provider token.
pub async fn set_token_for(account: String, token: Option<String>) -> Result<(), TwigError> {
    write_token(account, token).await
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A cached entry answers without touching the OS store (no store is
    /// installed in unit tests, so a miss would error).
    #[tokio::test]
    async fn cached_tokens_skip_the_store() {
        remember("twig-cache-test", Some("tok".into()));
        assert_eq!(read_token("twig-cache-test".into()).await.unwrap().as_deref(), Some("tok"));
        remember("twig-cache-absent", None);
        assert_eq!(read_token("twig-cache-absent".into()).await.unwrap(), None);
        forget("twig-cache-test");
        assert_eq!(cached("twig-cache-test"), None);
    }

    /// Round-trips through the real OS keyring, so it is opt-in:
    /// `cargo test -- --ignored keyring_round_trip`
    #[tokio::test]
    #[ignore]
    async fn keyring_round_trip() {
        const ACCOUNT: &str = "twig-selftest";
        run_as(ACCOUNT, |e| e.set_password("secret-123")).await.unwrap();
        let read = run_as(ACCOUNT, |e| e.get_password()).await.unwrap();
        assert_eq!(read, "secret-123");
        run_as(ACCOUNT, |e| e.delete_credential()).await.unwrap();
        let gone = run_as(ACCOUNT, |e| e.get_password()).await;
        assert!(matches!(gone, Err(TwigError::Keyring(_))));
    }

    #[tokio::test]
    async fn github_tokens_are_per_host() {
        assert_eq!(github_account("GitHub.com"), "github-token");
        assert_eq!(github_account("ghe.corp.io"), "github-token:ghe.corp.io");
        remember("github-token:ghe.example", None);
        assert_eq!(get_github_token("ghe.example").await.unwrap(), None);
    }
}
