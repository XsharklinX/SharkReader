use base64::Engine as _;
use futures_util::{SinkExt, StreamExt};
use sha2::{Digest, Sha256};
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use tokio_tungstenite::tungstenite::client::IntoClientRequest;
use tokio_tungstenite::tungstenite::Message;

const TRUSTED_CLIENT_TOKEN: &str = "6A5AA1D4EAFF4E9FB37E23D68491D6F4";
const SEC_MS_GEC_VERSION: &str = "2-143.0.3650.96";
const EDGE_USER_AGENT: &str = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36 Edg/143.0.0.0";
const EDGE_COPYRIGHT: &str = "Copyright (C) Microsoft Corporation. All rights reserved.";

fn escape_ssml(text: &str) -> String {
    text.replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
}

#[inline]
fn swap_halves(v: u32) -> u32 {
    v.rotate_left(16)
}

#[inline]
fn swap_term(word: u32, key: u32, swapped_word: u32, swapped_sum: u32, swapped_product: u32) -> u32 {
    let sum = word
        .wrapping_mul(key)
        .wrapping_add(swap_halves(word).wrapping_mul(swapped_word));
    let product = swap_halves(sum).wrapping_mul(swapped_sum);
    swap_halves(product)
        .wrapping_mul(swapped_product)
        .wrapping_add(product)
}

#[inline]
fn swap_and_multiply(mut value: u32, multipliers: &[u32; 4]) -> u32 {
    for &m in multipliers {
        value = swap_halves(value).wrapping_mul(m);
    }
    value
}

fn cs64(message: &[u8], digest: &[u8]) -> [u8; 8] {
    let first_key = u32::from_le_bytes([digest[0], digest[1], digest[2], digest[3]]) | 1;
    let second_key = u32::from_le_bytes([digest[4], digest[5], digest[6], digest[7]]) | 1;

    let padded_len = message.len().div_ceil(8) * 8;
    let mut padded = vec![0u8; padded_len];
    padded[..message.len()].copy_from_slice(message);

    const MIX_FIRST: [u32; 4] = [0xCF98B111, 0x87085B9F, 0x12CEB96D, 0x257E1D83];
    const MIX_SECOND: [u32; 4] = [0xA27416F5, 0xD38396FF, 0x7C932B89, 0xBFA49F69];

    let mut swap_sum: u32 = 0;
    let mut last_swap: u32 = 0;
    let mut mix: u32 = 0;
    let mut mix_sum: u32 = 0;

    for chunk in padded.chunks_exact(8) {
        let first_word = u32::from_le_bytes([chunk[0], chunk[1], chunk[2], chunk[3]]);
        let second_word = u32::from_le_bytes([chunk[4], chunk[5], chunk[6], chunk[7]]);

        let first_swap = swap_term(first_word, first_key, 0xEF0569FB, 0x76F50F34, 0xC3EFEA97);
        last_swap = swap_term(second_word, second_key, 0xC31713DB, 0x1881CE3C, 0x35BD1EC9);
        swap_sum = swap_sum.wrapping_add(first_swap).wrapping_add(last_swap);

        mix = swap_and_multiply(mix.wrapping_add(first_word).wrapping_mul(first_key), &MIX_FIRST);
        mix_sum = mix_sum.wrapping_add(mix);
        mix = swap_and_multiply(mix.wrapping_add(second_word).wrapping_mul(second_key), &MIX_SECOND);
        mix_sum = mix_sum.wrapping_add(mix);
    }

    let mut out = [0u8; 8];
    out[0..4].copy_from_slice(&(last_swap ^ mix).to_le_bytes());
    out[4..8].copy_from_slice(&(swap_sum ^ mix_sum).to_le_bytes());
    out
}

fn to_upper_hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02X}")).collect()
}

fn generate_sec_ms_gec_v2() -> String {
    let unix_secs = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);
    // Windows file time epoch offset + 5-minute rounding
    let mut ticks = unix_secs + 11_644_473_600;
    ticks -= ticks % 300;
    ticks *= 10_000_000;

    let message = format!("{EDGE_COPYRIGHT}{ticks}{TRUSTED_CLIENT_TOKEN}");
    let mut hasher = Sha256::new();
    hasher.update(message.as_bytes());
    let digest = hasher.finalize();
    let checksum = cs64(message.as_bytes(), &digest);

    format!("{}-{}", to_upper_hex(&checksum), to_upper_hex(&digest))
}

fn voice_lang(voice: &str) -> String {
    let parts: Vec<&str> = voice.split('-').collect();
    if parts.len() >= 2 {
        format!("{}-{}", parts[0], parts[1])
    } else {
        "es-ES".to_string()
    }
}

async fn synthesize_once(text: &str, voice: &str, rate: &str) -> Result<(Vec<u8>, Vec<serde_json::Value>), String> {
    let conn_id = uuid::Uuid::new_v4().simple().to_string();
    let sec_ms_gec = generate_sec_ms_gec_v2();
    let url = format!(
        "wss://speech.platform.bing.com/consumer/speech/synthesize/readaloud/edge/v1?TrustedClientToken={TRUSTED_CLIENT_TOKEN}&Sec-MS-GEC={sec_ms_gec}&Sec-MS-GEC-Version={SEC_MS_GEC_VERSION}&ConnectionId={conn_id}"
    );

    let mut req = url.into_client_request().map_err(|e| e.to_string())?;
    req.headers_mut()
        .insert("Origin", "chrome-extension://jdiccldimpdaibmpdkjnbmckianbfold".parse().unwrap());
    req.headers_mut()
        .insert("User-Agent", EDGE_USER_AGENT.parse().unwrap());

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
    let lang = voice_lang(voice);
    let ssml_msg = format!(
        "X-RequestId:{req_id}\r\nContent-Type:application/ssml+xml\r\nPath:ssml\r\n\r\n<speak version='1.0' xmlns='http://www.w3.org/2001/10/synthesis' xml:lang='{lang}'><voice name='{voice}'><prosody rate='{rate}'>{safe_text}</prosody></voice></speak>"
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
                                                let duration = d.get("Duration").and_then(|v| v.as_f64()).unwrap_or(0.0);
                                                let word = d.get("text").and_then(|t| t.get("Text")).and_then(|v| v.as_str()).unwrap_or("");
                                                if !word.is_empty() {
                                                    words.push(serde_json::json!({
                                                        "t": offset / 10_000.0,
                                                        "d": duration / 10_000.0,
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
        match synthesize_once(&text, &voice, &rate).await {
            Ok((audio, words)) => {
                return Ok(Some(serde_json::json!({
                    "audioBase64": base64::engine::general_purpose::STANDARD.encode(&audio),
                    "words": words
                })));
            }
            Err(err) => {
                eprintln!("[tts] Edge TTS falló: {err}");
            }
        }
    }
    Ok(None)
}
