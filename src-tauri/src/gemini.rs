use base64::{engine::general_purpose::STANDARD as BASE64, Engine as _};
use rand::Rng;
use serde_json::{json, Value};
use std::time::Duration;

use crate::pdf_extract::extract_text_from_pdf_buffer;
use crate::state::AppState;

const GEMINI_BASE_URL: &str = "https://generativelanguage.googleapis.com";

pub const MODEL_FALLBACK_CHAIN: &[&str] = &[
    "gemini-3.8-flash",
    "gemini-2.5-flash",
    "gemini-3.6-flash",
    "gemini-3.5-flash",
    "gemini-3.5-flash-lite",
    "gemini-2.5-pro",
];

pub const LARGE_PDF_MODEL_CHAIN: &[&str] = &[
    "gemini-2.5-flash",
    "gemini-3.8-flash",
    "gemini-3.6-flash",
    "gemini-3.5-flash",
    "gemini-3.5-flash-lite",
    "gemini-2.5-pro",
];

const PDF_SYSTEM_INSTRUCTION: &str = "당신은 문서 분석 및 계층적 마인드맵(Mind Map) 구조화 전문가입니다.
주어진 PDF 문서를 꼼꼼히 분석하여, 문서의 핵심 골격과 세부 요건을 시각화하기 가장 적합한 계층적 Markdown 구조로 변환하세요.

작성 규칙:
1. 최상위 루트 노드는 '# 🧠 [문서 제목 또는 핵심 주제] 마인드맵' 형식의 단일 H1으로 시작합니다.
2. 대분류는 '## 1. 대주제명 (영문 또는 보충설명)' 형식의 H2로 작성합니다.
3. 중분류는 '### 1.1 소주제명' 형식의 H3를 사용하거나, 바로 글머리 기호('*')로 작성합니다.
4. 세부 항목은 계층적 글머리 기호 ('* **키워드**: 설명' 또는 2단계 들여쓰기 '  * 세부내용')로 체계적으로 표현합니다.
5. 핵심 용어, 약어, 주요 절차와 단계별 산출물을 누락 없이 명확하게 구조화합니다.
6. 마크다운 본문 외에 잡담이나 서론, 결론 멘트는 일절 출력하지 말고 순수 마크다운만 반환하세요.";

pub fn format_gemini_error_message(raw_err: &str) -> String {
    let raw = raw_err.trim();
    if raw.is_empty() {
        return "PDF 분석 중 알 수 없는 오류가 발생했습니다.".to_string();
    }
    let lower = raw.to_ascii_lowercase();

    if raw.contains("503")
        || raw.contains("UNAVAILABLE")
        || lower.contains("high demand")
        || lower.contains("overloaded")
    {
        return "현재 AI 모델 서버의 요청량이 일시적으로 집중(503 High Demand)되어 응답이 지연되었습니다. 잠시 후 다시 시도해주세요.".to_string();
    }
    if raw.contains("429") || raw.contains("RESOURCE_EXHAUSTED") {
        return "API 호출 한도(Quota/Rate Limit)를 초과했습니다. 잠시 기다린 후 다시 시도하거나 API Key 요금제를 확인해주세요.".to_string();
    }
    if raw.contains("401") || raw.contains("403") || raw.contains("API_KEY_INVALID") {
        return "유효하지 않은 Gemini API Key입니다. 상단 메뉴 [파일(F) → Gemini API Key 설정...]에서 키를 확인해주세요.".to_string();
    }

    if let Some(json_start) = raw.find('{') {
        if let Ok(parsed) = serde_json::from_str::<Value>(&raw[json_start..]) {
            if let Some(msg) = parsed
                .pointer("/error/message")
                .and_then(|v| v.as_str())
            {
                let code = parsed
                    .pointer("/error/code")
                    .map(|v| v.to_string())
                    .unwrap_or_else(|| "ERROR".to_string());
                return format!("AI 분석 오류 ({code}): {msg}");
            }
        }
    }

    raw.to_string()
}

/// Returns Ok(None) if the key is valid (or network check is offline/inconclusive),
/// or Ok(Some(korean_error)) if Gemini rejects the key with 400/401/403.
pub async fn validate_api_key(client: &reqwest::Client, key: &str) -> Option<String> {
    let encoded: String =
        percent_encoding::utf8_percent_encode(key, percent_encoding::NON_ALPHANUMERIC).to_string();
    let url = format!("{GEMINI_BASE_URL}/v1beta/models?pageSize=1&key={encoded}");
    match client.get(&url).timeout(Duration::from_secs(8)).send().await {
        Ok(res) => {
            let status = res.status().as_u16();
            if res.status().is_success() {
                None
            } else if matches!(status, 400 | 401 | 403) {
                Some("유효하지 않은 API Key입니다. 키를 다시 확인해주세요.".to_string())
            } else {
                None
            }
        }
        Err(_) => None, // Offline / timeout: don't block the user
    }
}

fn extract_text_from_generate_response(body: &Value) -> Option<String> {
    let parts = body
        .pointer("/candidates/0/content/parts")
        .and_then(|v| v.as_array())?;
    let mut combined = String::new();
    for part in parts {
        if let Some(t) = part.get("text").and_then(|v| v.as_str()) {
            combined.push_str(t);
        }
    }
    if combined.trim().is_empty() {
        None
    } else {
        Some(combined)
    }
}

pub async fn generate_content_with_fallback(
    client: &reqwest::Client,
    api_key: &str,
    models: &[&str],
    payload: &Value,
) -> Result<String, String> {
    let mut last_error = String::new();

    for (m_idx, model_name) in models.iter().enumerate() {
        let max_attempts = if m_idx < 2 { 2 } else { 1 };

        for attempt in 1..=max_attempts {
            let url = format!(
                "{GEMINI_BASE_URL}/v1beta/models/{model_name}:generateContent?key={api_key}"
            );
            let res = client.post(&url).json(payload).send().await;

            match res {
                Ok(resp) => {
                    let status = resp.status();
                    let text_body = resp.text().await.unwrap_or_default();
                    if status.is_success() {
                        if let Ok(parsed) = serde_json::from_str::<Value>(&text_body) {
                            if let Some(out) = extract_text_from_generate_response(&parsed) {
                                return Ok(out);
                            }
                        }
                        last_error = format!("Model {model_name} returned empty response");
                    } else {
                        last_error = format!("HTTP {}: {}", status.as_u16(), text_body);
                        if matches!(status.as_u16(), 401 | 403)
                            || text_body.contains("API_KEY_INVALID")
                        {
                            return Err(last_error);
                        }
                    }
                }
                Err(e) => {
                    last_error = format!("fetch failed: {e}");
                }
            }

            let lower = last_error.to_ascii_lowercase();
            let is_retryable = last_error.contains("503")
                || last_error.contains("UNAVAILABLE")
                || lower.contains("high demand")
                || last_error.contains("429")
                || last_error.contains("RESOURCE_EXHAUSTED")
                || last_error.contains("500")
                || last_error.contains("502")
                || last_error.contains("504")
                || lower.contains("fetch failed");

            if is_retryable && attempt < max_attempts {
                let jitter: u64 = rand::thread_rng().gen_range(0..500);
                let delay_ms = 1500 * (attempt as u64) + jitter;
                tokio::time::sleep(Duration::from_millis(delay_ms)).await;
                continue;
            }
            break;
        }
    }

    if last_error.is_empty() {
        Err("모든 AI 모델 호출에 실패했습니다.".to_string())
    } else {
        Err(last_error)
    }
}

struct UploadedGeminiFile {
    name: String,
    uri: String,
    mime_type: String,
}

async fn upload_large_pdf_to_files_api(
    client: &reqwest::Client,
    api_key: &str,
    pdf_bytes: Vec<u8>,
    display_name: &str,
) -> Result<UploadedGeminiFile, String> {
    let total_len = pdf_bytes.len();
    let start_url = format!("{GEMINI_BASE_URL}/upload/v1beta/files?key={api_key}");

    let init_resp = client
        .post(&start_url)
        .header("X-Goog-Upload-Protocol", "resumable")
        .header("X-Goog-Upload-Command", "start")
        .header("X-Goog-Upload-Header-Content-Length", total_len.to_string())
        .header("X-Goog-Upload-Header-Content-Type", "application/pdf")
        .json(&json!({
            "file": {
                "display_name": display_name
            }
        }))
        .send()
        .await
        .map_err(|e| format!("Gemini Files API init failed: {e}"))?;

    if !init_resp.status().is_success() {
        let status = init_resp.status().as_u16();
        let body = init_resp.text().await.unwrap_or_default();
        return Err(format!("HTTP {status}: {body}"));
    }

    let upload_url = init_resp
        .headers()
        .get("x-goog-upload-url")
        .and_then(|v| v.to_str().ok())
        .ok_or_else(|| "Gemini Files API did not return upload URL".to_string())?
        .to_string();

    let upload_resp = client
        .post(&upload_url)
        .header("Content-Length", total_len.to_string())
        .header("X-Goog-Upload-Offset", "0")
        .header("X-Goog-Upload-Command", "upload, finalize")
        .body(pdf_bytes)
        .send()
        .await
        .map_err(|e| format!("Gemini Files API upload failed: {e}"))?;

    let status = upload_resp.status();
    let body_text = upload_resp.text().await.unwrap_or_default();
    if !status.is_success() {
        return Err(format!("HTTP {}: {}", status.as_u16(), body_text));
    }

    let parsed: Value = serde_json::from_str(&body_text)
        .map_err(|e| format!("Invalid Files API JSON response: {e}"))?;
    let file_obj = parsed.get("file").unwrap_or(&parsed);

    let name = file_obj
        .get("name")
        .and_then(|v| v.as_str())
        .ok_or_else(|| "Gemini 서버에서 파일 이름을 수신하지 못했습니다.".to_string())?
        .to_string();
    let uri = file_obj
        .get("uri")
        .and_then(|v| v.as_str())
        .ok_or_else(|| "Gemini 서버에서 파일 URI를 수신하지 못했습니다.".to_string())?
        .to_string();
    let mime_type = file_obj
        .get("mimeType")
        .and_then(|v| v.as_str())
        .unwrap_or("application/pdf")
        .to_string();

    // Poll until PROCESSING completes (up to 240s)
    let mut wait_seconds = 0u64;
    let mut state_str = file_obj
        .get("state")
        .and_then(|v| v.as_str())
        .unwrap_or("PROCESSING")
        .to_string();

    while state_str == "PROCESSING" && wait_seconds < 240 {
        tokio::time::sleep(Duration::from_secs(2)).await;
        wait_seconds += 2;
        let check_url = format!("{GEMINI_BASE_URL}/v1beta/{name}?key={api_key}");
        if let Ok(check_resp) = client.get(&check_url).send().await {
            if let Ok(info) = check_resp.json::<Value>().await {
                if let Some(s) = info.get("state").and_then(|v| v.as_str()) {
                    state_str = s.to_string();
                }
            }
        }
    }

    if state_str == "FAILED" {
        return Err("Gemini 서버에서 대용량 PDF 파일 전처리에 실패했습니다.".to_string());
    }

    Ok(UploadedGeminiFile {
        name,
        uri,
        mime_type,
    })
}

async fn delete_remote_gemini_file(client: &reqwest::Client, api_key: &str, name: &str) {
    let url = format!("{GEMINI_BASE_URL}/v1beta/{name}?key={api_key}");
    let _ = client.delete(&url).send().await;
}

fn clean_markdown_fences(raw: &str) -> String {
    let mut s = raw.trim().to_string();
    if let Some(rest) = s.strip_prefix("```markdown") {
        s = rest.trim_start().to_string();
    } else if let Some(rest) = s.strip_prefix("```MARKDOWN") {
        s = rest.trim_start().to_string();
    } else if let Some(rest) = s.strip_prefix("```") {
        s = rest.trim_start().to_string();
    }
    if let Some(rest) = s.strip_suffix("```") {
        s = rest.trim_end().to_string();
    }
    s.trim().to_string()
}

pub async fn analyze_pdf_to_markdown(
    state: &AppState,
    api_key: &str,
    pdf_bytes: Vec<u8>,
    file_name: &str,
    custom_prompt: &str,
) -> Result<String, String> {
    let size_mb = (pdf_bytes.len() as f64) / 1024.0 / 1024.0;
    let is_large_pdf = pdf_bytes.len() > 15 * 1024 * 1024;

    let user_prompt = if !custom_prompt.trim().is_empty() {
        format!(
            "다음 PDF 문서를 분석하여 마인드맵용 Markdown으로 구조화해주세요. 추가 요청사항: {}",
            custom_prompt.trim()
        )
    } else {
        "첨부된 PDF 문서를 완벽하게 분석하여 한눈에 파악할 수 있는 체계적인 마인드맵 마크다운(.md)으로 변환해주세요.".to_string()
    };

    let mut uploaded_name: Option<String> = None;

    // Attempt 1: Multimodal PDF processing
    let multimodal_result: Result<String, String> = async {
        let file_part = if is_large_pdf {
            let display_name = if file_name.to_ascii_lowercase().ends_with(".pdf") {
                file_name.to_string()
            } else {
                format!("{file_name}.pdf")
            };
            let uploaded = upload_large_pdf_to_files_api(
                &state.http_client,
                api_key,
                pdf_bytes.clone(),
                &display_name,
            )
            .await?;
            uploaded_name = Some(uploaded.name.clone());
            json!({
                "fileData": {
                    "mimeType": uploaded.mime_type,
                    "fileUri": uploaded.uri
                }
            })
        } else {
            let b64 = BASE64.encode(&pdf_bytes);
            json!({
                "inlineData": {
                    "mimeType": "application/pdf",
                    "data": b64
                }
            })
        };

        let mut gen_config = json!({
            "temperature": 0.2
        });
        if is_large_pdf {
            gen_config["mediaResolution"] = json!("MEDIA_RESOLUTION_LOW");
        }

        let payload = json!({
            "systemInstruction": {
                "parts": [{ "text": PDF_SYSTEM_INSTRUCTION }]
            },
            "contents": [{
                "role": "user",
                "parts": [
                    file_part,
                    { "text": user_prompt }
                ]
            }],
            "generationConfig": gen_config
        });

        let models = if is_large_pdf {
            LARGE_PDF_MODEL_CHAIN
        } else {
            MODEL_FALLBACK_CHAIN
        };
        generate_content_with_fallback(&state.http_client, api_key, models, &payload).await
    }
    .await;

    let markdown_output = match multimodal_result {
        Ok(md) => md,
        Err(multimodal_err) => {
            // Do not fallback on invalid API key
            if multimodal_err.contains("401")
                || multimodal_err.contains("403")
                || multimodal_err.contains("API_KEY_INVALID")
            {
                if let Some(ref name) = uploaded_name {
                    delete_remote_gemini_file(&state.http_client, api_key, name).await;
                }
                return Err(multimodal_err);
            }

            // Attempt 2: Local PDF stream text extraction fallback
            let extracted_text = extract_text_from_pdf_buffer(&pdf_bytes, 180_000);
            if extracted_text.chars().count() >= 100 {
                let fallback_prompt = format!(
                    "문서 파일명: \"{file_name}\" ({size_mb:.2} MB)\n\n{user_prompt}\n\n[추출된 PDF 문서 본문 내용]:\n{extracted_text}"
                );
                let payload = json!({
                    "systemInstruction": {
                        "parts": [{ "text": PDF_SYSTEM_INSTRUCTION }]
                    },
                    "contents": [{
                        "role": "user",
                        "parts": [{ "text": fallback_prompt }]
                    }],
                    "generationConfig": {
                        "temperature": 0.2
                    }
                });
                generate_content_with_fallback(
                    &state.http_client,
                    api_key,
                    LARGE_PDF_MODEL_CHAIN,
                    &payload,
                )
                .await
                .map_err(|_| multimodal_err)?
            } else {
                if let Some(ref name) = uploaded_name {
                    delete_remote_gemini_file(&state.http_client, api_key, name).await;
                }
                return Err(multimodal_err);
            }
        }
    };

    if let Some(ref name) = uploaded_name {
        delete_remote_gemini_file(&state.http_client, api_key, name).await;
    }

    Ok(clean_markdown_fences(&markdown_output))
}

pub async fn expand_node_ideas(
    state: &AppState,
    node_text: &str,
    parent_context: &str,
    document_topic: &str,
) -> Result<Vec<String>, String> {
    let api_key = state.get_api_key();
    if api_key.is_empty() {
        return Ok(vec![
            format!("{node_text} 세부 실행 계획"),
            format!("{node_text} 검토 및 승인 기준"),
            format!("{node_text} 담당자 및 관리 지침"),
            format!("{node_text} 산출물 및 기록 양식"),
        ]);
    }

    let topic = if document_topic.trim().is_empty() {
        "문서 분석 및 기획"
    } else {
        document_topic
    };
    let prompt = format!(
        "문서 주제: \"{topic}\"\n부모 맥락: \"{parent_context}\"\n현재 노드: \"{node_text}\"\n\n이 마인드맵 노드를 구체화할 3~5개의 적절한 하위 자식 노드 항목을 간결한 한국어로 제안해주세요.\n각 줄에 하위 항목 이름만 1개씩 출력하세요. 번호나 기호는 붙이지 마세요."
    );

    let payload = json!({
        "contents": [{
            "role": "user",
            "parts": [{ "text": prompt }]
        }]
    });

    let raw = generate_content_with_fallback(
        &state.http_client,
        &api_key,
        MODEL_FALLBACK_CHAIN,
        &payload,
    )
    .await?;

    let prefix_re = regex::Regex::new(r"^[-*•\d.)\s]+").unwrap();
    let lines: Vec<String> = raw
        .lines()
        .map(|l| prefix_re.replace(l, "").trim().to_string())
        .filter(|l| !l.is_empty() && l.chars().count() < 50)
        .take(5)
        .collect();

    Ok(lines)
}
