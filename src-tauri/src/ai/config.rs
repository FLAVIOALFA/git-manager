use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Arc;

use serde::{Deserialize, Serialize};

use crate::error::AppError;
use crate::providers::keyring_store::{KeyringSecretStore, SecretStore};

pub const AI_PROVIDERS: [&str; 5] = [
    "openai",
    "gemini",
    "anthropic",
    "ollama",
    "openai_compatible",
];

pub fn default_model_for(provider: &str) -> &'static str {
    match provider {
        "openai" => "gpt-4o-mini",
        "gemini" => "gemini-2.5-flash",
        "anthropic" => "claude-3-5-haiku-latest",
        "ollama" => "llama3.2",
        "openai_compatible" => "gpt-4o-mini",
        _ => "gpt-4o-mini",
    }
}

pub fn default_base_url_for(provider: &str) -> Option<&'static str> {
    match provider {
        "openai" => Some("https://api.openai.com/v1"),
        "ollama" => Some("http://localhost:11434"),
        _ => None,
    }
}

pub fn env_vars_for(provider: &str) -> &'static [&'static str] {
    match provider {
        "openai" => &["OPENAI_API_KEY"],
        "gemini" => &["GEMINI_API_KEY", "GOOGLE_API_KEY"],
        "anthropic" => &["ANTHROPIC_API_KEY"],
        "openai_compatible" => &["OPENAI_API_KEY"],
        "ollama" => &[],
        _ => &[],
    }
}

pub fn provider_requires_api_key(provider: &str) -> bool {
    matches!(provider, "openai" | "gemini" | "anthropic")
}

pub fn ai_secret_key(provider: &str) -> String {
    format!("ai:{}", provider.trim().to_ascii_lowercase())
}

fn default_provider() -> String {
    "openai".into()
}

fn default_model() -> String {
    default_model_for("openai").into()
}

fn default_style() -> String {
    "conventional".into()
}

fn default_language() -> String {
    "auto".into()
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct AiConfig {
    #[serde(default = "default_provider")]
    pub provider: String,
    #[serde(default = "default_model")]
    pub model: String,
    #[serde(default)]
    pub base_url: Option<String>,
    #[serde(default = "default_style")]
    pub style: String,
    #[serde(default = "default_language")]
    pub language: String,
    #[serde(default)]
    pub custom_instructions: Option<String>,
}

impl Default for AiConfig {
    fn default() -> Self {
        Self {
            provider: default_provider(),
            model: default_model(),
            base_url: None,
            style: default_style(),
            language: default_language(),
            custom_instructions: None,
        }
    }
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct AiConfigView {
    pub provider: String,
    pub model: String,
    pub base_url: Option<String>,
    pub style: String,
    pub language: String,
    pub custom_instructions: Option<String>,
    pub has_api_key: bool,
    /// `"keyring"` | `"env"` | `None`
    pub api_key_source: Option<String>,
    pub configured: bool,
    /// Map of provider id -> `"keyring"` | `"env"` for all providers with an available key.
    pub provider_keys: HashMap<String, String>,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct AiConfigUpdate {
    pub provider: String,
    pub model: String,
    #[serde(default)]
    pub base_url: Option<String>,
    pub style: String,
    pub language: String,
    #[serde(default)]
    pub custom_instructions: Option<String>,
    /// `None` = keep existing secret, `Some("")` = clear keyring secret, `Some(key)` = save new secret.
    #[serde(default)]
    pub api_key: Option<String>,
}

fn clean_opt(v: Option<String>) -> Option<String> {
    v.map(|s| s.trim().to_string()).filter(|s| !s.is_empty())
}

fn normalize_provider(raw: &str) -> Result<String, AppError> {
    let p = raw.trim().to_ascii_lowercase();
    if AI_PROVIDERS.contains(&p.as_str()) {
        Ok(p)
    } else {
        Err(AppError::GitFailed {
            stderr: format!("Proveedor de IA no soportado: '{raw}'"),
        })
    }
}

fn normalize_style(raw: &str) -> String {
    match raw.trim().to_ascii_lowercase().as_str() {
        "conventional" | "simple" | "free" => raw.trim().to_ascii_lowercase(),
        _ => "conventional".into(),
    }
}

fn normalize_language(raw: &str) -> String {
    match raw.trim().to_ascii_lowercase().as_str() {
        "auto" | "es" | "en" => raw.trim().to_ascii_lowercase(),
        _ => "auto".into(),
    }
}

pub struct AiConfigManager {
    config_path: PathBuf,
    config: AiConfig,
    secrets: Arc<dyn SecretStore>,
}

impl AiConfigManager {
    pub fn load(app_data_dir: &Path) -> Self {
        Self::load_with_store(app_data_dir, Arc::new(KeyringSecretStore))
    }

    pub fn load_with_store(app_data_dir: &Path, secrets: Arc<dyn SecretStore>) -> Self {
        let config_path = app_data_dir.join("ai_config.json");
        let config: AiConfig = fs::read_to_string(&config_path)
            .ok()
            .and_then(|s| serde_json::from_str(&s).ok())
            .unwrap_or_default();
        Self {
            config_path,
            config,
            secrets,
        }
    }

    fn save(&self) -> Result<(), AppError> {
        if let Some(parent) = self.config_path.parent() {
            let _ = fs::create_dir_all(parent);
        }
        let json = serde_json::to_string_pretty(&self.config).map_err(|e| AppError::GitFailed {
            stderr: format!("Failed to serialize AI config: {e}"),
        })?;
        fs::write(&self.config_path, json).map_err(|e| AppError::GitFailed {
            stderr: format!("Failed to save AI config: {e}"),
        })
    }

    pub fn config(&self) -> AiConfig {
        self.config.clone()
    }

    /// Resolves `(api_key, source)` for `provider`, checking keyring first and then environment variables.
    pub fn resolve_api_key(&self, provider: &str) -> Option<(String, &'static str)> {
        if let Ok(Some(secret)) = self.secrets.get_secret(&ai_secret_key(provider)) {
            let trimmed = secret.trim();
            if !trimmed.is_empty() {
                return Some((trimmed.to_string(), "keyring"));
            }
        }
        for var in env_vars_for(provider) {
            if let Ok(val) = std::env::var(var) {
                let trimmed = val.trim();
                if !trimmed.is_empty() {
                    return Some((trimmed.to_string(), "env"));
                }
            }
        }
        None
    }

    pub fn is_ready(config: &AiConfig, has_api_key: bool) -> bool {
        if config.model.trim().is_empty() {
            return false;
        }
        match config.provider.as_str() {
            "ollama" => true,
            "openai_compatible" => config
                .base_url
                .as_deref()
                .map(str::trim)
                .is_some_and(|u| !u.is_empty()),
            _ => has_api_key,
        }
    }

    pub fn view(&self) -> AiConfigView {
        let mut provider_keys = HashMap::new();
        for p in AI_PROVIDERS {
            if let Some((_, src)) = self.resolve_api_key(p) {
                provider_keys.insert(p.to_string(), src.to_string());
            }
        }
        let active_key = self.resolve_api_key(&self.config.provider);
        let has_api_key = active_key.is_some();
        let api_key_source = active_key.map(|(_, s)| s.to_string());
        let configured = Self::is_ready(&self.config, has_api_key);

        AiConfigView {
            provider: self.config.provider.clone(),
            model: self.config.model.clone(),
            base_url: self.config.base_url.clone(),
            style: self.config.style.clone(),
            language: self.config.language.clone(),
            custom_instructions: self.config.custom_instructions.clone(),
            has_api_key,
            api_key_source,
            configured,
            provider_keys,
        }
    }

    pub fn update(&mut self, req: AiConfigUpdate) -> Result<AiConfigView, AppError> {
        let provider = normalize_provider(&req.provider)?;
        let model = {
            let trimmed = req.model.trim();
            if trimmed.is_empty() {
                default_model_for(&provider).to_string()
            } else {
                trimmed.to_string()
            }
        };

        if let Some(raw_key) = req.api_key {
            let trimmed = raw_key.trim();
            if trimmed.is_empty() {
                self.secrets.delete_secret(&ai_secret_key(&provider))?;
            } else {
                self.secrets.set_secret(&ai_secret_key(&provider), trimmed)?;
            }
        }

        self.config = AiConfig {
            provider,
            model,
            base_url: clean_opt(req.base_url),
            style: normalize_style(&req.style),
            language: normalize_language(&req.language),
            custom_instructions: clean_opt(req.custom_instructions),
        };
        self.save()?;
        Ok(self.view())
    }

    pub fn clear_api_key(&self, provider: &str) -> Result<AiConfigView, AppError> {
        let normalized = normalize_provider(provider)?;
        self.secrets.delete_secret(&ai_secret_key(&normalized))?;
        Ok(self.view())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::providers::keyring_store::MemorySecretStore;
    use tempfile::tempdir;

    #[test]
    fn saves_and_loads_ai_config_with_keyring_secret() {
        let dir = tempdir().unwrap();
        let store = Arc::new(MemorySecretStore::default());
        let mut mgr = AiConfigManager::load_with_store(dir.path(), store.clone());

        let view = mgr
            .update(AiConfigUpdate {
                provider: "anthropic".into(),
                model: "claude-3-5-haiku-latest".into(),
                base_url: None,
                style: "conventional".into(),
                language: "es".into(),
                custom_instructions: Some("Incluir scope si es claro".into()),
                api_key: Some("sk-ant-test-123".into()),
            })
            .unwrap();

        assert_eq!(view.provider, "anthropic");
        assert!(view.has_api_key);
        assert_eq!(view.api_key_source.as_deref(), Some("keyring"));
        assert!(view.configured);

        // Reloading from disk preserves non-secret fields and reads secret from store
        let mgr2 = AiConfigManager::load_with_store(dir.path(), store);
        let view2 = mgr2.view();
        assert_eq!(view2.provider, "anthropic");
        assert_eq!(view2.language, "es");
        assert_eq!(
            view2.custom_instructions.as_deref(),
            Some("Incluir scope si es claro")
        );
        assert!(view2.configured);

        // Secret is NOT written to ai_config.json
        let raw = fs::read_to_string(dir.path().join("ai_config.json")).unwrap();
        assert!(!raw.contains("sk-ant-test-123"));
    }

    #[test]
    fn ollama_is_configured_without_api_key() {
        let dir = tempdir().unwrap();
        let store = Arc::new(MemorySecretStore::default());
        let mut mgr = AiConfigManager::load_with_store(dir.path(), store);
        let view = mgr
            .update(AiConfigUpdate {
                provider: "ollama".into(),
                model: "llama3.2".into(),
                base_url: Some("http://localhost:11434".into()),
                style: "simple".into(),
                language: "auto".into(),
                custom_instructions: None,
                api_key: None,
            })
            .unwrap();

        assert!(!view.has_api_key);
        assert!(view.configured);
    }

    #[test]
    fn clearing_api_key_removes_from_keyring() {
        let dir = tempdir().unwrap();
        let store = Arc::new(MemorySecretStore::default());
        let mut mgr = AiConfigManager::load_with_store(dir.path(), store);
        mgr.update(AiConfigUpdate {
            provider: "openai".into(),
            model: "gpt-4o-mini".into(),
            base_url: None,
            style: "conventional".into(),
            language: "auto".into(),
            custom_instructions: None,
            api_key: Some("sk-test".into()),
        })
        .unwrap();
        assert_eq!(
            mgr.resolve_api_key("openai").map(|(_, s)| s),
            Some("keyring")
        );

        let after = mgr.clear_api_key("openai").unwrap();
        assert_ne!(after.api_key_source.as_deref(), Some("keyring"));
    }
}
