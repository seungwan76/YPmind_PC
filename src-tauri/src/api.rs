use axum::{
    body::Bytes,
    extract::{DefaultBodyLimit, Path as AxumPath, Query, State},
    http::{header, HeaderMap, StatusCode},
    response::{IntoResponse, Response},
    routing::{get, post},
    Json, Router,
};
use base64::{engine::general_purpose::STANDARD as BASE64, Engine as _};
use serde::Deserialize;
use serde_json::{json, Value};
use std::collections::HashMap;
use std::sync::Arc;
use tower_http::cors::{Any, CorsLayer};

use crate::gemini;
use crate::state::AppState;

const MAX_BODY_SIZE: usize = 300 * 1024 * 1024; // 300MB

pub fn build_router(state: Arc<AppState>) -> Router {
    let cors = CorsLayer::new()
        .allow_origin(Any)
        .allow_methods(Any)
        .allow_headers(Any);

    Router::new()
        .route("/api/api-key-status", get(get_api_key_status))
        .route("/api/api-key", post(post_api_key))
        .route("/api/ypimg", get(get_ypimg).post(post_ypimg))
        .route("/api/ypimg/file/{image_id}", get(get_ypimg_file))
        .route("/api/last-mindmap", get(get_last_mindmap).post(post_last_mindmap))
        .route("/api/flush-mindmap", post(post_flush_mindmap))
        .route("/api/default-md", get(get_default_md))
        .route("/api/sample-data", get(get_default_md))
        .route("/api/analyze-pdf", post(post_analyze_pdf))
        .route("/api/expand-node", post(post_expand_node))
        .layer(DefaultBodyLimit::max(MAX_BODY_SIZE))
        .layer(cors)
        .with_state(state)
}

async fn get_api_key_status(State(state): State<Arc<AppState>>) -> impl IntoResponse {
    let key = state.get_api_key();
    Json(json!({
        "success": true,
        "hasApiKey": !key.is_empty(),
    }))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct PostApiKeyBody {
    api_key: Option<String>,
}

async fn post_api_key(
    State(state): State<Arc<AppState>>,
    Json(body): Json<PostApiKeyBody>,
) -> Response {
    let raw_key = body
        .api_key
        .unwrap_or_default()
        .trim()
        .trim_matches(|c| c == '"' || c == '\'')
        .to_string();

    if raw_key.is_empty() {
        return (
            StatusCode::BAD_REQUEST,
            Json(json!({ "ok": false, "error": "API Key를 입력해주세요." })),
        )
            .into_response();
    }

    if let Some(err) = gemini::validate_api_key(&state.http_client, &raw_key).await {
        return (
            StatusCode::BAD_REQUEST,
            Json(json!({ "ok": false, "error": err })),
        )
            .into_response();
    }

    if let Err(e) = state.set_api_key(&raw_key) {
        return (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(json!({ "ok": false, "error": e })),
        )
            .into_response();
    }

    Json(json!({ "ok": true, "hasApiKey": true })).into_response()
}

async fn get_ypimg(State(state): State<Arc<AppState>>) -> impl IntoResponse {
    let store = state.read_images_from_dir();
    Json(json!({
        "success": true,
        "ypimgDir": state.ypimg_dir().to_string_lossy(),
        "imageStore": store,
    }))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct PostYpimgBody {
    token: Option<String>,
    data_url: Option<String>,
    image_store: Option<HashMap<String, String>>,
}

async fn post_ypimg(
    State(state): State<Arc<AppState>>,
    Json(body): Json<PostYpimgBody>,
) -> impl IntoResponse {
    let mut saved_count = 0usize;
    if let (Some(token), Some(data_url)) = (body.token, body.data_url) {
        if state.save_single_image(&token, &data_url) {
            saved_count += 1;
        }
    }
    if let Some(store) = body.image_store {
        saved_count += state.save_image_store(&store);
    }

    Json(json!({
        "success": true,
        "savedCount": saved_count,
        "ypimgDir": state.ypimg_dir().to_string_lossy(),
    }))
}

async fn get_ypimg_file(
    State(state): State<Arc<AppState>>,
    AxumPath(image_id): AxumPath<String>,
) -> Response {
    let Some((file_path, mime)) = state.find_ypimg_file_by_id(&image_id) else {
        return (
            StatusCode::NOT_FOUND,
            Json(json!({ "success": false, "error": "Image not found in ypimg folder" })),
        )
            .into_response();
    };

    match tokio::fs::read(&file_path).await {
        Ok(bytes) => (
            StatusCode::OK,
            [
                (header::CONTENT_TYPE, mime),
                (
                    header::CACHE_CONTROL,
                    "public, max-age=31536000, immutable".to_string(),
                ),
            ],
            bytes,
        )
            .into_response(),
        Err(_) => (
            StatusCode::NOT_FOUND,
            Json(json!({ "success": false, "error": "Failed to read image file" })),
        )
            .into_response(),
    }
}

#[derive(Deserialize)]
struct LastMindmapQuery {
    lite: Option<String>,
    flush: Option<String>,
}

async fn get_last_mindmap(
    State(state): State<Arc<AppState>>,
    Query(query): Query<LastMindmapQuery>,
) -> impl IntoResponse {
    let is_lite = matches!(query.lite.as_deref(), Some("1") | Some("true"));
    if let Some((markdown, document_title, image_store)) =
        state.read_persisted_mindmap(!is_lite)
    {
        let mut payload = json!({
            "success": true,
            "hasData": true,
            "markdown": markdown,
            "documentTitle": document_title,
        });
        if let Some(store) = image_store {
            payload["imageStore"] = json!(store);
        }
        return Json(payload);
    }

    let mut payload = json!({
        "success": true,
        "hasData": false,
        "markdown": "",
        "documentTitle": "",
    });
    if !is_lite {
        payload["imageStore"] = json!(state.read_images_from_dir());
    }
    Json(payload)
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct PostLastMindmapBody {
    markdown: Option<String>,
    document_title: Option<String>,
    image_store: Option<HashMap<String, String>>,
    flush: Option<bool>,
}

async fn post_last_mindmap(
    State(state): State<Arc<AppState>>,
    Query(query): Query<LastMindmapQuery>,
    body_bytes: Bytes,
) -> Response {
    let parsed: PostLastMindmapBody = match serde_json::from_slice(&body_bytes) {
        Ok(v) => v,
        Err(_) => {
            return (
                StatusCode::BAD_REQUEST,
                Json(json!({ "success": false, "error": "Invalid JSON body" })),
            )
                .into_response();
        }
    };

    let Some(markdown) = parsed.markdown else {
        return (
            StatusCode::BAD_REQUEST,
            Json(json!({ "success": false, "error": "Markdown string is required" })),
        )
            .into_response();
    };

    if let Some(store) = parsed.image_store {
        state.save_image_store(&store);
    }

    let immediate_flush = parsed.flush.unwrap_or(false)
        || matches!(query.flush.as_deref(), Some("1") | Some("true"));

    let doc_title = parsed
        .document_title
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| "마인드맵".to_string());

    state
        .update_persisted_mindmap(markdown, doc_title, immediate_flush)
        .await;

    Json(json!({
        "success": true,
        "flushed": immediate_flush || state.persist_debounce_ms == 0,
    }))
    .into_response()
}

async fn post_flush_mindmap(State(state): State<Arc<AppState>>) -> impl IntoResponse {
    state.flush_mindmap_async().await;
    Json(json!({ "success": true }))
}

async fn get_default_md(State(state): State<Arc<AppState>>) -> impl IntoResponse {
    if let Some((markdown, document_title, _)) = state.read_persisted_mindmap(false) {
        return Json(json!({
            "success": true,
            "fileName": document_title,
            "markdown": markdown,
        }));
    }
    Json(json!({
        "success": true,
        "fileName": "",
        "markdown": "",
    }))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct AnalyzePdfQuery {
    file_name: Option<String>,
    custom_prompt: Option<String>,
}

fn decode_header_value(headers: &HeaderMap, name: &str) -> Option<String> {
    let raw = headers.get(name)?.to_str().ok()?;
    let decoded = percent_encoding::percent_decode_str(raw)
        .decode_utf8()
        .map(|cow| cow.into_owned())
        .unwrap_or_else(|_| raw.to_string());
    Some(decoded)
}

async fn post_analyze_pdf(
    State(state): State<Arc<AppState>>,
    headers: HeaderMap,
    Query(query): Query<AnalyzePdfQuery>,
    body_bytes: Bytes,
) -> Response {
    let content_type = headers
        .get(header::CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .unwrap_or("")
        .to_ascii_lowercase();

    let mut pdf_bytes: Vec<u8> = Vec::new();
    let mut file_name = "문서 마인드맵".to_string();
    let mut custom_prompt = String::new();

    if content_type.contains("application/json") {
        if let Ok(val) = serde_json::from_slice::<Value>(&body_bytes) {
            if let Some(b64_raw) = val.get("pdfBase64").and_then(|v| v.as_str()) {
                let clean = b64_raw
                    .strip_prefix("data:application/pdf;base64,")
                    .unwrap_or(b64_raw);
                if let Ok(decoded) = BASE64.decode(clean) {
                    pdf_bytes = decoded;
                }
            }
            if let Some(fn_str) = val.get("fileName").and_then(|v| v.as_str()) {
                if !fn_str.is_empty() {
                    file_name = fn_str.to_string();
                }
            }
            if let Some(cp_str) = val.get("customPrompt").and_then(|v| v.as_str()) {
                custom_prompt = cp_str.to_string();
            }
        }
    } else {
        pdf_bytes = body_bytes.to_vec();
        if let Some(h) = decode_header_value(&headers, "x-file-name") {
            if !h.is_empty() {
                file_name = h;
            }
        } else if let Some(q) = query.file_name {
            if !q.is_empty() {
                file_name = q;
            }
        }
        if let Some(h) = decode_header_value(&headers, "x-custom-prompt") {
            custom_prompt = h;
        } else if let Some(q) = query.custom_prompt {
            custom_prompt = q;
        }
    }

    if pdf_bytes.is_empty() {
        return (
            StatusCode::BAD_REQUEST,
            Json(json!({ "success": false, "error": "유효한 PDF 파일 데이터가 필요합니다." })),
        )
            .into_response();
    }

    let api_key = state.get_api_key();
    if api_key.is_empty() {
        return (
            StatusCode::BAD_REQUEST,
            Json(json!({
                "success": false,
                "code": "MISSING_API_KEY",
                "error": "GEMINI_API_KEY가 설정되어 있지 않습니다. API Key를 입력한 후 다시 시도해주세요.",
            })),
        )
            .into_response();
    }

    match gemini::analyze_pdf_to_markdown(&state, &api_key, pdf_bytes, &file_name, &custom_prompt)
        .await
    {
        Ok(cleaned_markdown) => {
            state
                .update_persisted_mindmap(cleaned_markdown.clone(), file_name.clone(), true)
                .await;
            Json(json!({
                "success": true,
                "fileName": file_name,
                "markdown": cleaned_markdown,
            }))
            .into_response()
        }
        Err(err) => (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(json!({
                "success": false,
                "error": gemini::format_gemini_error_message(&err),
            })),
        )
            .into_response(),
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ExpandNodeBody {
    node_text: Option<String>,
    parent_context: Option<String>,
    document_topic: Option<String>,
}

async fn post_expand_node(
    State(state): State<Arc<AppState>>,
    Json(body): Json<ExpandNodeBody>,
) -> Response {
    let Some(node_text) = body.node_text.filter(|s| !s.trim().is_empty()) else {
        return (
            StatusCode::BAD_REQUEST,
            Json(json!({ "error": "Node text is required" })),
        )
            .into_response();
    };

    let parent_context = body.parent_context.unwrap_or_default();
    let document_topic = body.document_topic.unwrap_or_default();

    match gemini::expand_node_ideas(&state, &node_text, &parent_context, &document_topic).await {
        Ok(suggestions) => Json(json!({ "suggestions": suggestions })).into_response(),
        Err(err) => (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(json!({ "error": gemini::format_gemini_error_message(&err) })),
        )
            .into_response(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use axum::body::Body;
    use axum::http::Request;
    use http_body_util::BodyExt;
    use tower::ServiceExt;

    fn temp_test_dir(tag: &str) -> std::path::PathBuf {
        let dir = std::env::temp_dir().join(format!(
            "ypmind_rust_test_{tag}_{}",
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[tokio::test]
    async fn mindmap_and_ypimg_persistence_roundtrip() {
        let dir = temp_test_dir("roundtrip");
        let state = AppState::new(dir.clone(), 0);
        let app = build_router(state.clone());

        // 1. Save a mindmap + image
        let tiny_png = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
        let post_req = Request::builder()
            .method("POST")
            .uri("/api/last-mindmap?flush=1")
            .header("content-type", "application/json")
            .body(Body::from(
                json!({
                    "markdown": "# 테스트 루트\n## 1. 항목",
                    "documentTitle": "테스트 문서",
                    "imageStore": { "ypimg://img_test_1": tiny_png }
                })
                .to_string(),
            ))
            .unwrap();

        let resp = app.clone().oneshot(post_req).await.unwrap();
        assert_eq!(resp.status(), StatusCode::OK);

        // 2. Read back in lite mode
        let get_lite = Request::builder()
            .uri("/api/last-mindmap?lite=1")
            .body(Body::empty())
            .unwrap();
        let resp = app.clone().oneshot(get_lite).await.unwrap();
        assert_eq!(resp.status(), StatusCode::OK);
        let body_bytes = resp.into_body().collect().await.unwrap().to_bytes();
        let parsed: Value = serde_json::from_slice(&body_bytes).unwrap();
        assert_eq!(parsed["hasData"], true);
        assert_eq!(parsed["documentTitle"], "테스트 문서");
        assert!(parsed.get("imageStore").is_none());

        // 3. Fetch saved image file
        let get_img = Request::builder()
            .uri("/api/ypimg/file/img_test_1")
            .body(Body::empty())
            .unwrap();
        let resp = app.clone().oneshot(get_img).await.unwrap();
        assert_eq!(resp.status(), StatusCode::OK);
        assert_eq!(
            resp.headers().get(header::CONTENT_TYPE).unwrap(),
            "image/png"
        );

        // 4. Expand node fallback without API key
        let expand_req = Request::builder()
            .method("POST")
            .uri("/api/expand-node")
            .header("content-type", "application/json")
            .body(Body::from(json!({ "nodeText": "보안 설계" }).to_string()))
            .unwrap();
        let resp = app.oneshot(expand_req).await.unwrap();
        assert_eq!(resp.status(), StatusCode::OK);
        let body_bytes = resp.into_body().collect().await.unwrap().to_bytes();
        let parsed: Value = serde_json::from_slice(&body_bytes).unwrap();
        assert_eq!(parsed["suggestions"].as_array().unwrap().len(), 4);

        let _ = std::fs::remove_dir_all(&dir);
    }
}
