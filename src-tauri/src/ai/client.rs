use serde_json::{Value, json};

use crate::ai::config::{AiConfig, default_base_url_for, provider_requires_api_key};
use crate::ai::diff::CommitDiffContext;
use crate::error::AppError;
use crate::git::ops::CommitMessageParts;
use crate::providers::http::{extract_api_error, request_json_with_timeout};

const AI_TIMEOUT_SECS: u32 = 60;

pub fn build_prompts(config: &AiConfig, ctx: &CommitDiffContext) -> (String, String) {
    let style_rules = match config.style.as_str() {
        "conventional" => {
            "Use Conventional Commits format for the summary: `<type>(<optional-scope>): <short description>` (types: feat, fix, refactor, docs, style, test, chore, perf, build, ci)."
        }
        "simple" => {
            "Use a concise imperative summary without Conventional Commit prefixes (e.g., 'Add AI commit message generator')."
        }
        _ => "Use a clear, concise commit summary that best fits the changes.",
    };

    let lang_rules = match config.language.as_str() {
        "es" => "Write BOTH summary and description in Spanish.",
        "en" => "Write BOTH summary and description in English.",
        _ => {
            "Match the language used in the recent commit history below. If the history is empty or unclear, default to English."
        }
    };

    let mut system = format!(
        "You are an expert software engineer writing Git commit messages.\n\
         Rules:\n\
         - {style_rules}\n\
         - {lang_rules}\n\
         - The summary MUST be a single line of at most 72 characters, with no trailing period.\n\
         - The description should concisely explain the motivation and key changes (short bullet points starting with `- ` work great). Leave description as an empty string \"\" only if the change is truly trivial.\n\
         - Respond ONLY with a valid JSON object matching this exact schema: {{\"summary\": \"...\", \"description\": \"...\"}}.\n\
         - Do not wrap the JSON in markdown code fences or add extra commentary."
    );

    if let Some(custom) = config
        .custom_instructions
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        system.push_str("\nAdditional user instructions:\n");
        system.push_str(custom);
    }

    let mut user = String::new();
    user.push_str(&format!("Diff scope: {}\n", ctx.scope));
    if !ctx.recent_commits.is_empty() {
        user.push_str("\nRecent commits (for style & language reference):\n");
        for c in &ctx.recent_commits {
            user.push_str("- ");
            user.push_str(c);
            user.push('\n');
        }
    }

    user.push_str("\nChanged files:\n");
    user.push_str(&ctx.stat);
    user.push('\n');

    if !ctx.skipped_files.is_empty() {
        user.push_str(&format!(
            "\nOmitted from detailed diff (lockfiles/generated/binary): {}\n",
            ctx.skipped_files.join(", ")
        ));
    }

    if !ctx.diff.trim().is_empty() {
        user.push_str("\nDetailed diff:\n");
        user.push_str(&ctx.diff);
        if ctx.truncated {
            user.push_str("\n... [diff truncated due to size limit]\n");
        }
    }

    (system, user)
}

pub fn parse_ai_commit_response(raw: &str) -> Result<CommitMessageParts, AppError> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err(AppError::GitFailed {
            stderr: "El modelo devolvió una respuesta vacía.".into(),
        });
    }

    // Strip optional markdown code fences ```json ... ```
    let unfenced = strip_code_fences(trimmed);

    // Try direct JSON parse, or extract first {...} block
    let parsed_json: Option<Value> = serde_json::from_str(unfenced).ok().or_else(|| {
        let start = unfenced.find('{')?;
        let end = unfenced.rfind('}')?;
        if end > start {
            serde_json::from_str(&unfenced[start..=end]).ok()
        } else {
            None
        }
    });

    if let Some(val) = parsed_json {
        if let Some(summary_raw) = val.get("summary").and_then(Value::as_str) {
            let summary = sanitize_summary(summary_raw);
            if !summary.is_empty() {
                let description = val
                    .get("description")
                    .and_then(Value::as_str)
                    .unwrap_or("")
                    .trim()
                    .to_string();
                return Ok(CommitMessageParts {
                    summary,
                    description,
                });
            }
        }
    }

    // Fallback: treat first non-empty line as summary, rest as description
    let mut lines = unfenced.lines();
    let mut summary = String::new();
    for line in lines.by_ref() {
        let s = sanitize_summary(line);
        if !s.is_empty() {
            summary = s;
            break;
        }
    }
    if summary.is_empty() {
        return Err(AppError::GitFailed {
            stderr: "No se pudo interpretar el mensaje generado por la IA.".into(),
        });
    }
    let description = lines.collect::<Vec<_>>().join("\n").trim().to_string();
    Ok(CommitMessageParts {
        summary,
        description,
    })
}

fn strip_code_fences(s: &str) -> &str {
    let trimmed = s.trim();
    if let Some(rest) = trimmed.strip_prefix("```") {
        let after_lang = rest
            .find('\n')
            .map(|i| &rest[i + 1..])
            .unwrap_or(rest);
        if let Some(stripped) = after_lang.strip_suffix("```") {
            return stripped.trim();
        }
    }
    trimmed
}

fn sanitize_summary(raw: &str) -> String {
    raw.lines()
        .map(str::trim)
        .find(|l| !l.is_empty())
        .unwrap_or("")
        .trim_matches('"')
        .trim()
        .to_string()
}

fn normalize_base_url(config: &AiConfig) -> Result<String, AppError> {
    let url = config
        .base_url
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .or_else(|| default_base_url_for(&config.provider))
        .ok_or_else(|| AppError::GitFailed {
            stderr: "Configurá la URL base del proveedor en Settings → IA.".into(),
        })?;
    Ok(url.trim_end_matches('/').to_string())
}

fn call_llm_raw(
    config: &AiConfig,
    api_key: Option<&str>,
    system: &str,
    user: &str,
) -> Result<String, AppError> {
    let model = config.model.trim();
    if model.is_empty() {
        return Err(AppError::GitFailed {
            stderr: "Configurá el modelo de IA en Settings → IA.".into(),
        });
    }
    if provider_requires_api_key(&config.provider) && api_key.is_none_or(|k| k.trim().is_empty()) {
        return Err(AppError::GitFailed {
            stderr: format!(
                "Falta la API key para {}. Configurala en Settings → IA.",
                config.provider
            ),
        });
    }

    match config.provider.as_str() {
        "openai" | "openai_compatible" => {
            let base = normalize_base_url(config)?;
            let url = if base.ends_with("/chat/completions") {
                base
            } else {
                format!("{base}/chat/completions")
            };
            let mut headers: Vec<(&str, String)> = Vec::new();
            if let Some(key) = api_key.map(str::trim).filter(|s| !s.is_empty()) {
                headers.push(("Authorization", format!("Bearer {key}")));
            }
            let payload = json!({
                "model": model,
                "temperature": 0.2,
                "messages": [
                    { "role": "system", "content": system },
                    { "role": "user", "content": user }
                ]
            });
            let body = payload.to_string();
            let resp = request_json_with_timeout("POST", &url, &headers, Some(&body), AI_TIMEOUT_SECS)?;
            if !(200..300).contains(&resp.status) {
                return Err(AppError::GitFailed {
                    stderr: extract_api_error(resp.status, &resp.body, "Error del proveedor OpenAI"),
                });
            }
            let v: Value = serde_json::from_str(&resp.body).map_err(|e| AppError::GitFailed {
                stderr: format!("Respuesta JSON inválida del proveedor: {e}"),
            })?;
            v["choices"][0]["message"]["content"]
                .as_str()
                .map(String::from)
                .ok_or_else(|| AppError::GitFailed {
                    stderr: "El proveedor no devolvió contenido en choices[0].message.content".into(),
                })
        }
        "gemini" => {
            let key = api_key.unwrap_or("").trim();
            let url = format!(
                "https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent?key={key}"
            );
            let payload = json!({
                "system_instruction": {
                    "parts": [{ "text": system }]
                },
                "contents": [
                    {
                        "role": "user",
                        "parts": [{ "text": user }]
                    }
                ],
                "generationConfig": {
                    "temperature": 0.2,
                    "responseMimeType": "application/json"
                }
            });
            let body = payload.to_string();
            let resp = request_json_with_timeout("POST", &url, &[], Some(&body), AI_TIMEOUT_SECS)?;
            if !(200..300).contains(&resp.status) {
                return Err(AppError::GitFailed {
                    stderr: extract_api_error(resp.status, &resp.body, "Error de la API de Gemini"),
                });
            }
            let v: Value = serde_json::from_str(&resp.body).map_err(|e| AppError::GitFailed {
                stderr: format!("Respuesta JSON inválida de Gemini: {e}"),
            })?;
            v["candidates"][0]["content"]["parts"][0]["text"]
                .as_str()
                .map(String::from)
                .ok_or_else(|| AppError::GitFailed {
                    stderr: "Gemini no devolvió contenido en candidates[0].content.parts[0].text".into(),
                })
        }
        "anthropic" => {
            let key = api_key.unwrap_or("").trim();
            let url = "https://api.anthropic.com/v1/messages";
            let headers = vec![
                ("x-api-key", key.to_string()),
                ("anthropic-version", "2023-06-01".to_string()),
            ];
            let payload = json!({
                "model": model,
                "max_tokens": 1024,
                "temperature": 0.2,
                "system": system,
                "messages": [
                    { "role": "user", "content": user }
                ]
            });
            let body = payload.to_string();
            let resp = request_json_with_timeout("POST", url, &headers, Some(&body), AI_TIMEOUT_SECS)?;
            if !(200..300).contains(&resp.status) {
                return Err(AppError::GitFailed {
                    stderr: extract_api_error(resp.status, &resp.body, "Error de la API de Anthropic"),
                });
            }
            let v: Value = serde_json::from_str(&resp.body).map_err(|e| AppError::GitFailed {
                stderr: format!("Respuesta JSON inválida de Anthropic: {e}"),
            })?;
            v["content"][0]["text"]
                .as_str()
                .map(String::from)
                .ok_or_else(|| AppError::GitFailed {
                    stderr: "Anthropic no devolvió contenido en content[0].text".into(),
                })
        }
        "ollama" => {
            let base = normalize_base_url(config)?;
            let url = if base.ends_with("/api/chat") {
                base
            } else {
                format!("{base}/api/chat")
            };
            let payload = json!({
                "model": model,
                "stream": false,
                "format": "json",
                "messages": [
                    { "role": "system", "content": system },
                    { "role": "user", "content": user }
                ],
                "options": {
                    "temperature": 0.2
                }
            });
            let body = payload.to_string();
            let resp = request_json_with_timeout("POST", &url, &[], Some(&body), AI_TIMEOUT_SECS)?;
            if !(200..300).contains(&resp.status) {
                return Err(AppError::GitFailed {
                    stderr: extract_api_error(resp.status, &resp.body, "Error al conectar con Ollama"),
                });
            }
            let v: Value = serde_json::from_str(&resp.body).map_err(|e| AppError::GitFailed {
                stderr: format!("Respuesta JSON inválida de Ollama: {e}"),
            })?;
            v["message"]["content"]
                .as_str()
                .map(String::from)
                .ok_or_else(|| AppError::GitFailed {
                    stderr: "Ollama no devolvió contenido en message.content".into(),
                })
        }
        other => Err(AppError::GitFailed {
            stderr: format!("Proveedor de IA no soportado: '{other}'"),
        }),
    }
}

pub fn generate_commit_message(
    config: &AiConfig,
    api_key: Option<&str>,
    ctx: &CommitDiffContext,
) -> Result<CommitMessageParts, AppError> {
    let (system, user) = build_prompts(config, ctx);
    let raw = call_llm_raw(config, api_key, &system, &user)?;
    parse_ai_commit_response(&raw)
}

pub fn test_ai_connection(config: &AiConfig, api_key: Option<&str>) -> Result<String, AppError> {
    let _ = call_llm_raw(
        config,
        api_key,
        "Reply ONLY with valid JSON: {\"ok\": true}",
        "ping",
    )?;
    Ok(format!(
        "Conexión exitosa con {} ({})",
        config.provider, config.model
    ))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_clean_json_response() {
        let raw = r#"{"summary": "feat(ai): add commit generator", "description": "- Support OpenAI and Gemini\n- Truncate large diffs"}"#;
        let parts = parse_ai_commit_response(raw).unwrap();
        assert_eq!(parts.summary, "feat(ai): add commit generator");
        assert_eq!(
            parts.description,
            "- Support OpenAI and Gemini\n- Truncate large diffs"
        );
    }

    #[test]
    fn parses_fenced_json_response() {
        let raw = "```json\n{\"summary\": \"fix: handle empty diff\", \"description\": \"\"}\n```";
        let parts = parse_ai_commit_response(raw).unwrap();
        assert_eq!(parts.summary, "fix: handle empty diff");
        assert_eq!(parts.description, "");
    }

    #[test]
    fn falls_back_to_plain_text_when_not_json() {
        let raw = "refactor: simplify diff collector\n\nExtract lockfile filtering helper.";
        let parts = parse_ai_commit_response(raw).unwrap();
        assert_eq!(parts.summary, "refactor: simplify diff collector");
        assert_eq!(parts.description, "Extract lockfile filtering helper.");
    }

    #[test]
    fn builds_prompt_with_style_language_and_custom_instructions() {
        let cfg = AiConfig {
            provider: "openai".into(),
            model: "gpt-4o-mini".into(),
            base_url: None,
            style: "conventional".into(),
            language: "es".into(),
            custom_instructions: Some("Mencionar el módulo afectado".into()),
        };
        let ctx = CommitDiffContext {
            scope: "staged".into(),
            stat: "M\tsrc/App.tsx".into(),
            diff: "+const a = 1;".into(),
            truncated: false,
            skipped_files: vec!["package-lock.json".into()],
            recent_commits: vec!["feat: inicio".into()],
        };
        let (sys, usr) = build_prompts(&cfg, &ctx);
        assert!(sys.contains("Conventional Commits"));
        assert!(sys.contains("Spanish"));
        assert!(sys.contains("Mencionar el módulo afectado"));
        assert!(usr.contains("Diff scope: staged"));
        assert!(usr.contains("package-lock.json"));
        assert!(usr.contains("feat: inicio"));
    }
}
