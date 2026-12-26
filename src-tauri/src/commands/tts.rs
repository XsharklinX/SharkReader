use futures_util::{SinkExt, StreamExt};
use sha2::{Digest, Sha256};
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use tokio_tungstenite::tungstenite::client::IntoClientRequest;
use tokio_tungstenite::tungstenite::Message;

const TRUSTED_CLIENT_TOKEN: &str = "6A5AA1D4EAFF4E9FB37E23D68491D6F4";
const CHROMIUM_FULL_VERSION: &str = "130.0.2849.68";
const SEC_MS_GEC_VERSION: &str = "1-130.0.2849.68";

fn escape_ssml(text: &str) -> String {
    text.replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
}

fn generate_sec_ms_gec() -> String {
    let unix_secs = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);
    // Windows file time epoch offset + 5-minute rounding
    let mut ticks = unix_secs + 11_644_473_600;
    ticks -= ticks % 300;
    ticks *= 10_000_000;
    let to_hash = format!("{ticks}{TRUSTED_CLIENT_TOKEN}");
    let mut hasher = Sha256::new();
    hasher.update(to_hash.as_bytes());
    hasher
        .finalize()
        .iter()
        .map(|b| format!("{b:02X}"))
        .collect()
}

async fn synthesize_once(text: &str, voice: &str, rate: &str) -> Result<(Vec<u8>, Vec<serde_json::Value>), String> {
    let conn_id = uuid::Uuid::new_v4().simple().to_string();
    let sec_ms_gec = generate_sec_ms_gec();
    let url = format!(
        "wss://speech.platform.bing.com/consumer/speech/synthesize/readaloud/edge/v1?TrustedClientToken={TRUSTED_CLIENT_TOKEN}&Sec-MS-GEC={sec_ms_gec}&Sec-MS-GEC-Version={SEC_MS_GEC_VERSION}&ConnectionId={conn_id}"
    );

    let mut req = url.into_client_request().map_err(|e| e.to_string())?;
    req.headers_mut().insert("Origin", "chrome-extension://jdiccldimpdaibmpdkjnbmckianbfold".parse().unwrap());
    req.headers_mut().insert(
        "User-Agent",
        format!("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/{CHROMIUM_FULL_VERSION} Safari/537.36 Edg/{CHROMIUM_FULL_VERSION}")
            .parse()
            .unwrap(),
    );

    let (mut ws, _) = tokio::time::timeout(Duration::from_secs(12), tokio_tungstenite::connect_async(req))
        .await
        .map_err(|_| "Timeout conectando a Edge TTS".to_string())?
        .map_err(|e| format!("Error conectando a Edge TTS: {e}"))?;

    let config_msg = concat!(
        "Content-Type:application/json; charset=utf-8\r\nPath:speech.config\r\n\r\n",
        r#"{"context":{"synthesis":{"audio":{"metadataoptions":{"sentenceBoundaryEnabled":"false","wordBoundaryEnabled":"true"},"outputFormat":"audio-24khz-96kbitrate-mono-mp3"}}}}"#
    );
    ws.send(Message::Text(config_msg.into()))
        .await
        .map_err(|e| e.to_string())?;

    let req_id = uuid::Uuid::new_v4().simple().to_string();
    let safe_text = escape_ssml(text);
    let ssml_msg = format!(
        "X-RequestId:{req_id}\r\nContent-Type:application/ssml+xml\r\nPath:ssml\r\n\r\n<speak version='1.0' xmlns='http://www.w3.org/2001/10/synthesis' xml:lang='es-ES'><voice name='{voice}'><prosody rate='{rate}'>{safe_text}</prosody></voice></speak>"
    );
    ws.send(Message::Text(ssml_msg.into()))
        .await
        .map_err(|e| e.to_string())?;

    let mut audio: Vec<u8> = Vec::new();
    let mut words: Vec<serde_json::Value> = Vec::new();

    let read_res = tokio::time::timeout(Duration::from_secs(15), async {
        while let Some(msg) = ws.next().await {
            let msg = msg.map_err(|e| e.to_string())?;
            match msg {
                Message::Binary(bin) => {
                    if bin.len() >= 2 {
                        let header_len = u16::from_be_bytes([bin[0], bin[1]]) as usize;
                        if bin.len() > 2 + header_len {
                            let header = String::from_utf8_lossy(&bin[2..2 + header_len]);
                            if header.contains("Path:audio") {
                                audio.extend_from_slice(&bin[2 + header_len..]);
                            }
                        }
                    }
                }
                Message::Text(txt) => {
                    if txt.contains("Path:turn.end") {
                        break;
                    }
                    if txt.contains("Path:audio.metadata") {
                        if let Some((_, body)) = txt.split_once("\r\n\r\n") {
                            if let Ok(parsed) = serde_json::from_str::<serde_json::Value>(body) {
                                if let Some(items) = parsed.get("Metadata").and_then(|v| v.as_array()) {
                                    for item in items {
                                        if item.get("Type").and_then(|v| v.as_str()) == Some("WordBoundary") {
                                            if let Some(d) = item.get("Data") {
                                                let offset = d.get("Offset").and_then(|v| v.as_f64()).unwrap_or(0.0);
                                                let word = d.get("text").and_then(|t| t.get("Text")).and_then(|v| v.as_str()).unwrap_or("");
                                                if !word.is_empty() {
                                                    words.push(serde_json::json!({
                                                        "t": offset / 10_000_000.0,
                                                        "text": word
                                                    }));
                                                }
                                            }
                                        }
                                    }
                                }
                            }
                        }
                    }
                }
                Message::Close(_) => break,
                _ => {}
            }
        }
        Ok::<(), String>(())
    })
    .await;

    let _ = ws.close(None).await;
    read_res.map_err(|_| "Timeout recibiendo audio de Edge TTS".to_string())??;

    if audio.is_empty() {
        return Err("Edge TTS devolvió audio vacío".to_string());
    }
    Ok((audio, words))
}

#[tauri::command]
pub async fn tts_synthesize(payload: serde_json::Value) -> Result<Option<serde_json::Value>, String> {
    let raw_text = payload.get("text").and_then(|v| v.as_str()).unwrap_or("").trim();
    if raw_text.is_empty() {
        return Ok(None);
    }
    let text: String = raw_text.chars().take(8000).collect();
    let voice = payload
        .get("voice")
        .and_then(|v| v.as_str())
        .unwrap_or("es-ES-ElviraNeural")
        .to_string();
    let rate = payload
        .get("rate")
        .and_then(|v| v.as_str())
        .unwrap_or("+0%")
        .to_string();

    for _ in 0..2 {
        if let Ok((audio, words)) = synthesize_once(&text, &voice, &rate).await {
            return Ok(Some(serde_json::json!({
                "audio": audio,
                "words": words
            })));
        }
    }
    Ok(None)
}
