//! The `media:` protocol: thumbnails, pictures and profile photos of the open tree for
//! `<img>` elements (on Windows the window sees it as `http://media.localhost/…`).
//!
//! - `thumb/<key>`: the thumbnail of a stored file;
//! - `view/<key>`: the picture itself, or a JPEG of it if the window cannot show its
//!   type (e.g. TIFF);
//! - `avatar/<key>/<x,y,width,height>`: a square profile photo cut out of a picture
//!   (made once, then kept in the tree).
//!
//! `<key>` is the SHA-256 of the file, so a URL always means the same picture and the
//! window may keep it in its cache.

use crate::commands::AppState;
use crate::error::AppResult;
use crate::tree::media::{Crop, is_viewable_as_is, make_avatar, make_preview};
use tauri::http::{Request, Response, StatusCode, header};
use tauri::{AppHandle, Manager, Runtime};

pub const SCHEME: &str = "media";

/// Answers one request (called on a background thread).
pub fn respond<R: Runtime>(app: &AppHandle<R>, request: &Request<Vec<u8>>) -> Response<Vec<u8>> {
    let path = request.uri().path().trim_start_matches('/').to_string();
    let parts: Vec<&str> = path.split('/').collect();
    let result = match parts.as_slice() {
        ["thumb", key] => thumbnail(app, key),
        ["view", key] => view(app, key),
        ["avatar", key, crop] => avatar(app, key, crop),
        _ => Ok(None),
    };
    match result {
        Ok(Some((mime, bytes))) => Response::builder()
            .status(StatusCode::OK)
            .header(header::CONTENT_TYPE, mime)
            .header(header::CACHE_CONTROL, "max-age=31536000, immutable")
            .header(header::ACCESS_CONTROL_ALLOW_ORIGIN, "*")
            .body(bytes),
        Ok(None) => Response::builder()
            .status(StatusCode::NOT_FOUND)
            .body(Vec::new()),
        Err(error) => {
            eprintln!("media protocol: {path}: {error}");
            Response::builder()
                .status(StatusCode::INTERNAL_SERVER_ERROR)
                .body(Vec::new())
        }
    }
    .unwrap_or_else(|_| Response::new(Vec::new()))
}

type Answer = AppResult<Option<(String, Vec<u8>)>>;

const JPEG: &str = "image/jpeg";

fn thumbnail<R: Runtime>(app: &AppHandle<R>, key: &str) -> Answer {
    let state = app.state::<AppState>();
    let library = state.library();
    let tree = library.tree()?;
    let Some(file) = tree.file_by_key(key)? else {
        return Ok(None);
    };
    Ok(tree
        .thumbnail(file.id)?
        .map(|bytes| (JPEG.to_string(), bytes)))
}

fn view<R: Runtime>(app: &AppHandle<R>, key: &str) -> Answer {
    let (file, bytes) = {
        let state = app.state::<AppState>();
        let library = state.library();
        let tree = library.tree()?;
        let Some(file) = tree.file_by_key(key)? else {
            return Ok(None);
        };
        if !is_viewable_as_is(&file.mime) && !file.has_thumbnail {
            return Ok(None);
        }
        let bytes = tree.read_file(file.id)?;
        (file, bytes)
    };
    if is_viewable_as_is(&file.mime) {
        return Ok(Some((file.mime, bytes)));
    }
    // Converted without holding the lock.
    Ok(make_preview(&bytes).map(|jpeg| (JPEG.to_string(), jpeg)))
}

fn avatar<R: Runtime>(app: &AppHandle<R>, key: &str, crop: &str) -> Answer {
    let Ok(crop) = Crop::parse(crop) else {
        return Ok(None);
    };
    let state = app.state::<AppState>();
    let bytes = {
        let library = state.library();
        let tree = library.tree()?;
        let Some(file) = tree.file_by_key(key)? else {
            return Ok(None);
        };
        if let Some(cached) = tree.cached_avatar(file.id, crop)? {
            return Ok(Some((JPEG.to_string(), cached)));
        }
        if !file.has_thumbnail {
            return Ok(None);
        }
        tree.read_file(file.id)?
    };
    // Made without holding the lock, then kept for next time.
    let Some(jpeg) = make_avatar(&bytes, crop) else {
        return Ok(None);
    };
    // Another tree may be open by now, where the same file has another id.
    let library = state.library();
    if let Ok(tree) = library.tree()
        && let Some(file) = tree.file_by_key(key)?
    {
        tree.cache_avatar(file.id, crop, &jpeg)?;
    }
    Ok(Some((JPEG.to_string(), jpeg)))
}
