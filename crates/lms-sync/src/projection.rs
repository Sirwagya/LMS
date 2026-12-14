use crate::SyncError;
use base64::{Engine as _, engine::general_purpose::STANDARD};
use image::{ImageDecoder, ImageFormat, ImageReader, Limits};
use serde_json::{Value, json};
use std::io::Cursor;

const MAX_SYNC_IMAGE: usize = 1 << 20;
const MAX_PROFILE_IMAGES: usize = 3 << 20;
const PROFILE_IMAGES: [&str; 2] = ["avatarUrl", "bannerUrl"];

pub(crate) fn compact_profile_images(profile: &mut Value) -> Result<bool, SyncError> {
    if profile_image_size(profile) <= MAX_PROFILE_IMAGES {
        return Ok(false);
    }
    for key in PROFILE_IMAGES {
        let Some(field) = profile.get_mut(key) else {
            continue;
        };
        let Some(value) = field.as_str().filter(|value| value.len() > MAX_SYNC_IMAGE) else {
            continue;
        };
        if value.starts_with("data:image/gif;base64,") {
            continue;
        }
        *field = Value::String(compact_profile_image(value)?);
        if profile_image_size(profile) <= MAX_PROFILE_IMAGES {
            return Ok(true);
        }
    }
    Err(invalid("Use a smaller profile photo or cover image."))
}

fn profile_image_size(profile: &Value) -> usize {
    PROFILE_IMAGES
        .iter()
        .filter_map(|key| profile[*key].as_str())
        .map(str::len)
        .sum()
}

fn compact_profile_image(value: &str) -> Result<String, SyncError> {
    let failure = || invalid("Use a smaller profile photo or cover image.");
    let (media, encoded) = value.split_once(',').ok_or_else(failure)?;
    let format = match media {
        "data:image/png;base64" => ImageFormat::Png,
        "data:image/jpeg;base64" => ImageFormat::Jpeg,
        "data:image/webp;base64" => ImageFormat::WebP,
        _ => return Err(failure()),
    };
    let bytes = STANDARD.decode(encoded).map_err(|_| failure())?;
    let mut reader = ImageReader::with_format(Cursor::new(bytes), format);
    let mut limits = Limits::default();
    limits.max_image_width = Some(8192);
    limits.max_image_height = Some(8192);
    limits.max_alloc = Some(128 << 20);
    reader.limits(limits);
    let mut decoder = reader.into_decoder().map_err(|_| failure())?;
    let orientation = decoder.orientation().map_err(|_| failure())?;
    let mut image = image::DynamicImage::from_decoder(decoder).map_err(|_| failure())?;
    image.apply_orientation(orientation);
    const PREFIX: &str = "data:image/webp;base64,";
    for bound in [1024, 768, 512, 256] {
        let scaled = image.thumbnail(bound, bound);
        let mut output = Cursor::new(Vec::new());
        scaled
            .write_to(&mut output, ImageFormat::WebP)
            .map_err(|_| failure())?;
        let output = output.into_inner();
        if PREFIX.len() + output.len().div_ceil(3) * 4 <= MAX_SYNC_IMAGE {
            return Ok(format!("{PREFIX}{}", STANDARD.encode(output)));
        }
    }
    Err(failure())
}

pub(crate) fn invalid(message: &str) -> SyncError {
    SyncError::Protocol(message.into())
}

pub(crate) fn account_snapshot(snapshot: &Value, account: &str) -> Result<(), SyncError> {
    if snapshot.pointer("/user/id").and_then(Value::as_str) != Some(account) {
        return Err(SyncError::AccountMismatch);
    }
    if !snapshot.get("progress").is_some_and(Value::is_array) {
        return Err(invalid("bootstrap is missing lecture progress"));
    }
    Ok(())
}

pub(crate) fn validate_profile(profile: &Value) -> Result<(), SyncError> {
    if profile
        .get("name")
        .and_then(Value::as_str)
        .is_none_or(|name| name.trim().is_empty() || name.encode_utf16().count() > 100)
    {
        return Err(invalid("profile requires a name of at most 100 characters"));
    }
    const MAX_IMAGE: usize = 5 << 20;
    const MAX_IMAGE_ENCODING: usize = MAX_IMAGE.div_ceil(3) * 4;
    for key in ["avatarUrl", "bannerUrl"] {
        let Some(field) = profile.get(key).filter(|value| !value.is_null()) else {
            continue;
        };
        let image = field
            .as_str()
            .ok_or_else(|| invalid("invalid profile image"))?;
        if image.is_empty() {
            continue;
        }
        let (media, data) = image
            .split_once(',')
            .ok_or_else(|| invalid("invalid profile image"))?;
        if !matches!(
            media,
            "data:image/png;base64"
                | "data:image/jpeg;base64"
                | "data:image/webp;base64"
                | "data:image/gif;base64"
        ) || data.is_empty()
            || data.len() > MAX_IMAGE_ENCODING
            || !STANDARD
                .decode(data)
                .is_ok_and(|decoded| decoded.len() <= MAX_IMAGE)
        {
            return Err(invalid("upload a PNG, JPEG, WebP or GIF image up to 5 MB"));
        }
    }
    if let Some(platforms) = profile.get("platforms").filter(|value| !value.is_null()) {
        let records = platforms
            .as_array()
            .filter(|records| records.len() <= 32)
            .ok_or_else(|| invalid("invalid profile platforms"))?;
        for platform in records {
            if platform.is_null() {
                continue;
            }
            if !platform.is_object() {
                return Err(invalid("invalid profile platform"));
            }
            let Some(field) = platform.get("url").filter(|value| !value.is_null()) else {
                continue;
            };
            let link = field
                .as_str()
                .ok_or_else(|| invalid("invalid profile link"))?;
            if link.is_empty() {
                continue;
            }
            if link.len() > 2048 || !(link.starts_with("http://") || link.starts_with("https://")) {
                return Err(invalid("profile links must begin with https:// or http://"));
            }
            let authority = link
                .split_once("://")
                .map(|(_, rest)| rest.split(['/', '?', '#']).next().unwrap_or_default())
                .unwrap_or_default();
            if authority.is_empty() || authority.contains('\\') {
                return Err(invalid("invalid profile link"));
            }
            let parsed = reqwest::Url::parse(link).map_err(|_| invalid("invalid profile link"))?;
            if parsed.host().is_none()
                || !parsed.username().is_empty()
                || parsed.password().is_some()
            {
                return Err(invalid("invalid profile link"));
            }
        }
    }
    Ok(())
}

pub(crate) fn profile(snapshot: &mut Value, data: &Value, version: i64) -> Result<(), SyncError> {
    let user = snapshot
        .get_mut("user")
        .and_then(Value::as_object_mut)
        .ok_or_else(|| invalid("bootstrap is missing its user"))?;
    if user
        .get("version")
        .and_then(Value::as_i64)
        .unwrap_or_default()
        > version
    {
        return Ok(());
    }
    let object = data
        .as_object()
        .ok_or_else(|| invalid("profile must be an object"))?;
    if let Some(name) = object.get("name").and_then(Value::as_str) {
        user.insert("name".into(), json!(name.trim()));
    }
    user.insert("profile".into(), data.clone());
    user.insert("version".into(), json!(version));
    Ok(())
}

pub(crate) fn progress(snapshot: &mut Value, lecture_id: i64, done: bool) -> Result<(), SyncError> {
    let progress = snapshot
        .get_mut("progress")
        .and_then(Value::as_array_mut)
        .ok_or_else(|| invalid("bootstrap is missing lecture progress"))?;
    progress.retain(|item| item.as_i64() != Some(lecture_id));
    if done {
        progress.push(json!(lecture_id));
    }
    Ok(())
}

pub(crate) fn progress_values(payload: &Value) -> Result<(i64, bool), SyncError> {
    let id = payload
        .get("lectureId")
        .and_then(Value::as_i64)
        .filter(|id| *id > 0);
    let complete = payload.get("complete").and_then(Value::as_bool);
    id.zip(complete)
        .ok_or_else(|| invalid("invalid lecture progress payload"))
}

pub(crate) fn refreshes_workspace(entity_type: &str) -> bool {
    !matches!(entity_type, "profile" | "lecture_progress" | "discussion")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn profile_limits_use_utf16_units_and_platform_count() {
        for unit in ["a", "é", "😀"] {
            for length in 1..=101 {
                let name = unit.repeat(length);
                let valid = name.encode_utf16().count() <= 100;
                assert_eq!(validate_profile(&json!({"name": name})).is_ok(), valid);
            }
        }
        for count in 0..=40 {
            let platforms = vec![json!({"url": "https://example.org"}); count];
            let profile = json!({"name": "Student", "platforms": platforms});
            assert_eq!(validate_profile(&profile).is_ok(), count <= 32);
        }
    }
}
