use std::{io::Cursor, sync::Arc, time::Duration};

use base64::{Engine as _, engine::general_purpose::STANDARD};
use image::{ImageFormat, RgbImage};
use lms_sync::{HttpRemote, LocalStorePort, SqliteStore, SyncEngine, SyncState};
use rand::{RngCore, SeedableRng};
use serde_json::{Value, json};
use tokio::{
    io::{AsyncBufReadExt, AsyncReadExt, AsyncWriteExt, BufReader},
    net::TcpListener,
};

#[tokio::test]
async fn oversized_legacy_profile_retries_after_413_and_unblocks_later_edits() {
    let mut pixels = vec![0; 1200 * 1200 * 3];
    rand::rngs::StdRng::seed_from_u64(13).fill_bytes(&mut pixels);
    let image = RgbImage::from_raw(1200, 1200, pixels).unwrap();
    let mut png = Cursor::new(Vec::new());
    image.write_to(&mut png, ImageFormat::Png).unwrap();
    let avatar = format!(
        "data:image/png;base64,{}",
        STANDARD.encode(png.into_inner())
    );
    assert!(avatar.len() > 4_500_000);

    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("workspace.db");
    let bootstrap = json!({"user": {"id": "student", "version": 1}, "progress": []});
    let store = Arc::new(SqliteStore::open(&path, "student").unwrap());
    store.save_bootstrap_json(&bootstrap).unwrap();
    let profile = json!({"name": "Student", "avatarUrl": avatar});
    let edit = store.edit_profile(profile.clone()).unwrap();
    assert!(edit.payload_json["avatarUrl"].as_str().unwrap().len() <= 1 << 20);
    // Restore the original on-disk representation written by the earlier app.
    rusqlite::Connection::open(path)
        .unwrap()
        .execute(
            "UPDATE sync_outbox SET payload_json = ?",
            [profile.to_string()],
        )
        .unwrap();
    let progress = store.set_progress(42, true).unwrap();

    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let origin = format!("http://{}", listener.local_addr().unwrap());
    let server = tokio::spawn(async move {
        for request in 0..6 {
            let (mut stream, _) = listener.accept().await.unwrap();
            let (path, body) = read_request(&mut stream).await;
            let mut status = "200 OK";
            let response = match request {
                0 => {
                    assert_eq!(path, "/api/v1/bootstrap");
                    bootstrap.clone()
                }
                4 => {
                    assert!(path.starts_with("/api/v1/sync/pull?"));
                    json!({"cursor": 0, "hasMore": false, "entries": []})
                }
                5 => {
                    assert_eq!(path, "/api/v1/bootstrap");
                    json!({
                        "user": {"id": "student", "version": 2, "profile": edit.payload_json},
                        "progress": [42]
                    })
                }
                _ => {
                    assert_eq!(path, "/api/v1/sync/push");
                    let body: Value = serde_json::from_slice(&body).unwrap();
                    let items = body["mutations"].as_array().unwrap();
                    assert_eq!(items.len(), 1);
                    let item = &items[0];
                    if request == 1 {
                        assert_eq!(item["idempotencyKey"], edit.idempotency_key);
                        assert_eq!(item["payload"], profile);
                        status = "413 Payload Too Large";
                        json!({})
                    } else {
                        let payload = if request == 2 {
                            assert_eq!(item["idempotencyKey"], edit.idempotency_key);
                            assert_eq!(item["payload"], edit.payload_json);
                            json!({"id": "student", "profile": item["payload"], "version": 2})
                        } else {
                            assert_eq!(item["idempotencyKey"], progress.idempotency_key);
                            item["payload"].clone()
                        };
                        json!({"results": [{
                            "idempotencyKey": item["idempotencyKey"],
                            "status": "applied", "serverVersion": 2, "serverPayload": payload
                        }]})
                    }
                }
            }
            .to_string();
            stream
                .write_all(format!(
                    "HTTP/1.1 {status}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{response}",
                    response.len()
                ).as_bytes())
                .await
                .unwrap();
        }
    });
    let engine = SyncEngine::new(Arc::clone(&store), HttpRemote::new(&origin).unwrap()).unwrap();
    let status = tokio::time::timeout(Duration::from_secs(20), engine.synchronize("test-token"))
        .await
        .unwrap()
        .unwrap();
    assert_eq!(status.state, SyncState::Synced);
    assert_eq!((status.pending_count, status.conflict_count), (0, 0));
    assert_eq!(
        store.get_bootstrap_json().unwrap().unwrap()["progress"],
        json!([42])
    );
    server.await.unwrap();
}

async fn read_request(stream: &mut tokio::net::TcpStream) -> (String, Vec<u8>) {
    let mut reader = BufReader::new(stream);
    let mut line = String::new();
    reader.read_line(&mut line).await.unwrap();
    let path = line.split_whitespace().nth(1).unwrap().to_string();
    let mut length = 0;
    loop {
        line.clear();
        assert!(reader.read_line(&mut line).await.unwrap() > 0);
        if line == "\r\n" {
            break;
        }
        if let Some((key, value)) = line.split_once(':')
            && key.eq_ignore_ascii_case("content-length")
        {
            length = value.trim().parse().unwrap();
        }
    }
    let mut body = vec![0; length];
    reader.read_exact(&mut body).await.unwrap();
    (path, body)
}
