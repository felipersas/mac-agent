//! Provider API keys. They live only in the macOS Keychain and, while the app
//! runs, in the sidecar's memory: never in a file, a log, a database or the UI.

use std::collections::BTreeMap;
use std::sync::{Arc, Mutex, PoisonError};

use serde::{Deserialize, Serialize};

use crate::error::{AppError, AppResult};

/// Providers that take an API key. (Ollama is local and takes none.)
pub const KEYED_PROVIDERS: [&str; 3] = ["anthropic", "openai", "openai-compatible"];

const SERVICE: &str = "dev.macagent.app.provider-key";

/// Where keys are kept. The real one is the Keychain; tests use memory.
pub trait KeyStore: Send + Sync {
    fn get(&self, provider: &str) -> AppResult<Option<String>>;
    fn set(&self, provider: &str, key: &str) -> AppResult<()>;
    fn delete(&self, provider: &str) -> AppResult<()>;
}

pub struct KeychainStore;

impl KeychainStore {
    fn entry(provider: &str) -> AppResult<keyring::Entry> {
        keyring::Entry::new(SERVICE, provider).map_err(|e| AppError::Credentials(e.to_string()))
    }
}

impl KeyStore for KeychainStore {
    fn get(&self, provider: &str) -> AppResult<Option<String>> {
        match Self::entry(provider)?.get_password() {
            Ok(key) => Ok(Some(key)),
            Err(keyring::Error::NoEntry) => Ok(None),
            Err(error) => Err(AppError::Credentials(error.to_string())),
        }
    }

    fn set(&self, provider: &str, key: &str) -> AppResult<()> {
        Self::entry(provider)?
            .set_password(key)
            .map_err(|e| AppError::Credentials(e.to_string()))
    }

    fn delete(&self, provider: &str) -> AppResult<()> {
        match Self::entry(provider)?.delete_credential() {
            Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
            Err(error) => Err(AppError::Credentials(error.to_string())),
        }
    }
}

#[derive(Default)]
pub struct MemoryStore(Mutex<BTreeMap<String, String>>);

impl KeyStore for MemoryStore {
    fn get(&self, provider: &str) -> AppResult<Option<String>> {
        Ok(self.lock().get(provider).cloned())
    }

    fn set(&self, provider: &str, key: &str) -> AppResult<()> {
        self.lock().insert(provider.to_string(), key.to_string());
        Ok(())
    }

    fn delete(&self, provider: &str) -> AppResult<()> {
        self.lock().remove(provider);
        Ok(())
    }
}

impl MemoryStore {
    fn lock(&self) -> std::sync::MutexGuard<'_, BTreeMap<String, String>> {
        self.0.lock().unwrap_or_else(PoisonError::into_inner)
    }
}

/// What the UI may know about a stored key: that it exists, and a masked form.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct ProviderKeyStatus {
    pub provider: String,
    pub present: bool,
    /// For example `sk-a…9f2c`. Never enough to reconstruct the key.
    pub masked: Option<String>,
}

/// First and last four characters; short keys show nothing at all.
pub fn mask(key: &str) -> String {
    let chars: Vec<char> = key.chars().collect();
    if chars.len() < 16 {
        return "••••".to_string();
    }
    let head: String = chars[..4].iter().collect();
    let tail: String = chars[chars.len() - 4..].iter().collect();
    format!("{head}…{tail}")
}

fn check_provider(provider: &str) -> AppResult<()> {
    if KEYED_PROVIDERS.contains(&provider) {
        Ok(())
    } else {
        Err(AppError::Invalid(format!(
            "{provider} does not take an API key"
        )))
    }
}

/// Managed by Tauri; shared by the commands and the sidecar greeting.
#[derive(Clone)]
pub struct Credentials {
    store: Arc<dyn KeyStore>,
}

impl Credentials {
    pub fn new(store: Arc<dyn KeyStore>) -> Self {
        Self { store }
    }

    pub fn set(&self, provider: &str, key: &str) -> AppResult<()> {
        check_provider(provider)?;
        let key = key.trim();
        if key.is_empty() {
            return Err(AppError::Invalid("the key is empty".into()));
        }
        self.store.set(provider, key)
    }

    pub fn delete(&self, provider: &str) -> AppResult<()> {
        check_provider(provider)?;
        self.store.delete(provider)
    }

    pub fn status(&self) -> Vec<ProviderKeyStatus> {
        KEYED_PROVIDERS
            .iter()
            .map(|provider| {
                let key = self.store.get(provider).ok().flatten();
                ProviderKeyStatus {
                    provider: (*provider).to_string(),
                    present: key.is_some(),
                    masked: key.as_deref().map(mask),
                }
            })
            .collect()
    }

    /// The control line that gives the sidecar every stored key. A provider
    /// missing from it has no key, so this also revokes removed ones.
    pub fn secrets_line(&self) -> String {
        let providers: BTreeMap<&str, String> = KEYED_PROVIDERS
            .iter()
            .filter_map(|provider| match self.store.get(provider) {
                Ok(Some(key)) => Some((*provider, key)),
                Ok(None) => None,
                Err(error) => {
                    tracing::warn!(%provider, %error, "cannot read provider key");
                    None
                }
            })
            .collect();
        format!(
            "{}\n",
            serde_json::json!({ "type": "secrets", "providers": providers })
        )
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn credentials() -> Credentials {
        Credentials::new(Arc::new(MemoryStore::default()))
    }

    #[test]
    fn stores_reports_and_removes_a_key() {
        let credentials = credentials();
        assert!(credentials.status().iter().all(|s| !s.present));

        let key = "sk-ant-api03-abcdefghijklmnop-9f2c";
        credentials
            .set("anthropic", &format!("  {key}\n"))
            .unwrap_or_else(|e| panic!("{e}"));
        let status = credentials.status();
        assert_eq!(
            status[0],
            ProviderKeyStatus {
                provider: "anthropic".into(),
                present: true,
                masked: Some("sk-a…9f2c".into()),
            }
        );
        assert!(!status[1].present);
        assert_eq!(
            credentials.secrets_line(),
            format!("{{\"providers\":{{\"anthropic\":\"{key}\"}},\"type\":\"secrets\"}}\n")
        );

        credentials
            .delete("anthropic")
            .unwrap_or_else(|e| panic!("{e}"));
        assert_eq!(
            credentials.secrets_line(),
            "{\"providers\":{},\"type\":\"secrets\"}\n"
        );
    }

    #[test]
    fn the_status_never_carries_the_key() {
        let credentials = credentials();
        let key = "sk-proj-0123456789abcdefghij";
        credentials
            .set("openai", key)
            .unwrap_or_else(|e| panic!("{e}"));
        let serialized = serde_json::to_string(&credentials.status()).unwrap_or_default();
        assert!(!serialized.contains(key));
        assert!(!serialized.contains(&key[4..key.len() - 4]));
        assert_eq!(mask("short-key"), "••••");
    }

    #[test]
    #[ignore = "writes to the real macOS Keychain"]
    fn the_keychain_stores_and_deletes_a_key() {
        let store = KeychainStore;
        let provider = "openai-compatible";
        let previous = store.get(provider).unwrap_or_else(|e| panic!("{e}"));
        store
            .set(provider, "sk-keychain-roundtrip-0123456789")
            .unwrap_or_else(|e| panic!("{e}"));
        assert_eq!(
            store.get(provider).unwrap_or_else(|e| panic!("{e}")),
            Some("sk-keychain-roundtrip-0123456789".to_string())
        );
        store.delete(provider).unwrap_or_else(|e| panic!("{e}"));
        assert_eq!(store.get(provider).unwrap_or_else(|e| panic!("{e}")), None);
        // Deleting what is not there is not an error.
        store.delete(provider).unwrap_or_else(|e| panic!("{e}"));
        if let Some(key) = previous {
            store.set(provider, &key).unwrap_or_else(|e| panic!("{e}"));
        }
    }

    #[test]
    fn rejects_unknown_providers_and_empty_keys() {
        let credentials = credentials();
        assert!(matches!(
            credentials.set("ollama", "x"),
            Err(AppError::Invalid(_))
        ));
        assert!(matches!(
            credentials.set("anthropic", "   "),
            Err(AppError::Invalid(_))
        ));
        assert!(matches!(
            credentials.delete("nope"),
            Err(AppError::Invalid(_))
        ));
    }
}
