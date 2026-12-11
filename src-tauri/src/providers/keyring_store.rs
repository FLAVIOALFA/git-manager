use std::collections::HashMap;
use std::sync::Mutex;

use crate::error::AppError;

const SERVICE_NAME: &str = "dev.kraken.clone";

/// Abstraction over OS credential storage so business logic can be tested without
/// mutating the developer's real Windows Credential Manager.
pub trait SecretStore: Send + Sync {
    fn get_secret(&self, key: &str) -> Result<Option<String>, AppError>;
    fn set_secret(&self, key: &str, value: &str) -> Result<(), AppError>;
    fn delete_secret(&self, key: &str) -> Result<(), AppError>;
}

#[derive(Default)]
pub struct KeyringSecretStore;

impl KeyringSecretStore {
    fn entry(key: &str) -> Result<keyring::Entry, AppError> {
        keyring::Entry::new(SERVICE_NAME, key).map_err(|e| AppError::GitFailed {
            stderr: format!("Keyring initialization failed: {e}"),
        })
    }
}

impl SecretStore for KeyringSecretStore {
    fn get_secret(&self, key: &str) -> Result<Option<String>, AppError> {
        let entry = Self::entry(key)?;
        match entry.get_password() {
            Ok(secret) if !secret.trim().is_empty() => Ok(Some(secret)),
            Ok(_) => Ok(None),
            Err(keyring::Error::NoEntry) => Ok(None),
            Err(e) => Err(AppError::GitFailed {
                stderr: format!("Failed to read credential from OS keyring: {e}"),
            }),
        }
    }

    fn set_secret(&self, key: &str, value: &str) -> Result<(), AppError> {
        let entry = Self::entry(key)?;
        entry.set_password(value).map_err(|e| AppError::GitFailed {
            stderr: format!("Failed to save credential to OS keyring: {e}"),
        })
    }

    fn delete_secret(&self, key: &str) -> Result<(), AppError> {
        let entry = Self::entry(key)?;
        match entry.delete_credential() {
            Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
            Err(e) => Err(AppError::GitFailed {
                stderr: format!("Failed to remove credential from OS keyring: {e}"),
            }),
        }
    }
}

/// In-memory store for deterministic unit tests.
#[derive(Default)]
pub struct MemorySecretStore {
    map: Mutex<HashMap<String, String>>,
}

impl SecretStore for MemorySecretStore {
    fn get_secret(&self, key: &str) -> Result<Option<String>, AppError> {
        let g = self.map.lock().map_err(|_| AppError::GitFailed {
            stderr: "secret store lock poisoned".into(),
        })?;
        Ok(g.get(key).cloned())
    }

    fn set_secret(&self, key: &str, value: &str) -> Result<(), AppError> {
        let mut g = self.map.lock().map_err(|_| AppError::GitFailed {
            stderr: "secret store lock poisoned".into(),
        })?;
        g.insert(key.to_string(), value.to_string());
        Ok(())
    }

    fn delete_secret(&self, key: &str) -> Result<(), AppError> {
        let mut g = self.map.lock().map_err(|_| AppError::GitFailed {
            stderr: "secret store lock poisoned".into(),
        })?;
        g.remove(key);
        Ok(())
    }
}

pub fn provider_secret_key(provider_id: &str) -> String {
    format!("provider:{provider_id}")
}

pub fn account_secret_key(account_id: &str) -> String {
    format!("account:{account_id}")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn memory_secret_store_roundtrip() {
        let store = MemorySecretStore::default();
        let key = provider_secret_key("github");
        assert_eq!(store.get_secret(&key).unwrap(), None);
        store.set_secret(&key, "ghp_secret_123").unwrap();
        assert_eq!(store.get_secret(&key).unwrap().as_deref(), Some("ghp_secret_123"));
        store.delete_secret(&key).unwrap();
        assert_eq!(store.get_secret(&key).unwrap(), None);
    }
}
