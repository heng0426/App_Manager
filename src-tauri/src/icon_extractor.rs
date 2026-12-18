use crate::paths::{icons_cache_dir, normalize_path_key};
use base64::Engine;
use std::collections::hash_map::DefaultHasher;
use std::fs;
use std::hash::{Hash, Hasher};
use std::path::Path;
use std::time::UNIX_EPOCH;

/// Returns a `data:image/png;base64,...` icon string for an app, preferring native Win32 `.exe` icon extraction
/// and falling back to the Tauri source PNG icon if the `.exe` is not yet built.
pub fn resolve_app_icon_data_url(
    data_dir: &Path,
    exe_path: Option<&str>,
    source_icon_path: Option<&str>,
) -> Option<String> {
    if let Some(exe_str) = exe_path.filter(|s| !s.trim().is_empty()) {
        let exe = Path::new(exe_str);
        if exe.is_file() {
            if let Ok(png) = get_or_extract_exe_icon(data_dir, exe) {
                return Some(to_data_url(&png));
            }
        }
    }

    if let Some(src_str) = source_icon_path.filter(|s| !s.trim().is_empty()) {
        let src = Path::new(src_str);
        if src.is_file() {
            if let Ok(bytes) = fs::read(src) {
                if bytes.starts_with(b"\x89PNG\r\n\x1a\n") {
                    return Some(to_data_url(&bytes));
                }
            }
        }
    }

    None
}

fn to_data_url(png_bytes: &[u8]) -> String {
    let encoded = base64::engine::general_purpose::STANDARD.encode(png_bytes);
    format!("data:image/png;base64,{encoded}")
}

fn image_bytes_to_data_url(bytes: &[u8]) -> Option<String> {
    if bytes.starts_with(b"\x89PNG\r\n\x1a\n") {
        let encoded = base64::engine::general_purpose::STANDARD.encode(bytes);
        return Some(format!("data:image/png;base64,{encoded}"));
    }
    if bytes.len() >= 12 && &bytes[0..4] == b"RIFF" && &bytes[8..12] == b"WEBP" {
        let encoded = base64::engine::general_purpose::STANDARD.encode(bytes);
        return Some(format!("data:image/webp;base64,{encoded}"));
    }
    if bytes.starts_with(b"\xFF\xD8\xFF") {
        let encoded = base64::engine::general_purpose::STANDARD.encode(bytes);
        return Some(format!("data:image/jpeg;base64,{encoded}"));
    }
    None
}

/// Resolves an icon data URL for an Android app from its source icon file (PNG/WebP/JPEG)
/// or by extracting an embedded launcher icon directly from an APK archive.
pub fn resolve_android_icon_data_url(
    data_dir: &Path,
    source_icon_path: Option<&str>,
    apk_path: Option<&str>,
) -> Option<String> {
    if let Some(src_str) = source_icon_path.filter(|s| !s.trim().is_empty()) {
        let src = Path::new(src_str);
        if src.is_file() {
            if let Ok(bytes) = fs::read(src) {
                if let Some(url) = image_bytes_to_data_url(&bytes) {
                    return Some(url);
                }
            }
        }
    }

    if let Some(apk_str) = apk_path.filter(|s| !s.trim().is_empty()) {
        let apk = Path::new(apk_str);
        if apk.is_file() {
            if let Some(url) = get_or_extract_apk_icon(data_dir, apk) {
                return Some(url);
            }
        }
    }

    None
}

fn get_or_extract_apk_icon(data_dir: &Path, apk_path: &Path) -> Option<String> {
    use std::io::Read;

    let cache_dir = icons_cache_dir(data_dir);
    let key = cache_key_for_path(apk_path);
    for ext in ["png", "webp"] {
        let cached = cache_dir.join(format!("apk_{key}.{ext}"));
        if let Ok(bytes) = fs::read(&cached) {
            if let Some(url) = image_bytes_to_data_url(&bytes) {
                return Some(url);
            }
        }
    }

    let file = fs::File::open(apk_path).ok()?;
    let mut archive = zip::ZipArchive::new(file).ok()?;

    // Pick highest-priority launcher raster icon inside the APK.
    let mut best: Option<(i32, String)> = None;
    for idx in 0..archive.len() {
        let entry = archive.by_index(idx).ok()?;
        let name = entry.name().to_string();
        let lower = name.to_ascii_lowercase();
        if !(lower.ends_with(".png") || lower.ends_with(".webp")) {
            continue;
        }
        if !lower.contains("ic_launcher") && !lower.contains("app_icon") {
            continue;
        }
        let mut score = 0i32;
        if lower.contains("xxxhdpi") {
            score += 60;
        } else if lower.contains("xxhdpi") {
            score += 50;
        } else if lower.contains("xhdpi") {
            score += 40;
        } else if lower.contains("hdpi") {
            score += 30;
        } else if lower.contains("mdpi") {
            score += 20;
        }
        if lower.contains("mipmap") {
            score += 20;
        } else if lower.contains("foreground") {
            score += 10;
        }
        if lower.contains("round") {
            score -= 2;
        }
        if best.as_ref().map(|(s, _)| score > *s).unwrap_or(true) {
            best = Some((score, name));
        }
    }

    let (_, icon_name) = best?;
    let mut entry = archive.by_name(&icon_name).ok()?;
    let mut buf = Vec::new();
    entry.read_to_end(&mut buf).ok()?;
    let url = image_bytes_to_data_url(&buf)?;
    let ext = if url.starts_with("data:image/webp") {
        "webp"
    } else {
        "png"
    };
    if fs::create_dir_all(&cache_dir).is_ok() {
        let _ = fs::write(cache_dir.join(format!("apk_{key}.{ext}")), &buf);
    }
    Some(url)
}

fn cache_key_for_path(file_path: &Path) -> String {
    let mut hasher = DefaultHasher::new();
    normalize_path_key(&file_path.to_string_lossy()).hash(&mut hasher);
    if let Ok(meta) = fs::metadata(file_path) {
        meta.len().hash(&mut hasher);
        if let Ok(mtime) = meta.modified() {
            if let Ok(dur) = mtime.duration_since(UNIX_EPOCH) {
                dur.as_secs().hash(&mut hasher);
            }
        }
    }
    format!("{:016x}", hasher.finish())
}

fn get_or_extract_exe_icon(data_dir: &Path, exe_path: &Path) -> Result<Vec<u8>, String> {
    let cache_dir = icons_cache_dir(data_dir);
    let key = cache_key_for_path(exe_path);
    let cache_file = cache_dir.join(format!("{key}.png"));

    if let Ok(bytes) = fs::read(&cache_file) {
        if !bytes.is_empty() {
            return Ok(bytes);
        }
    }

    let png = extract_icon_png_win32(exe_path)?;
    if fs::create_dir_all(&cache_dir).is_ok() {
        let _ = fs::write(&cache_file, &png);
    }
    Ok(png)
}

#[cfg(windows)]
fn extract_icon_png_win32(file_path: &Path) -> Result<Vec<u8>, String> {
    use image::{ImageBuffer, ImageFormat, Rgba};
    use std::io::Cursor;
    use std::os::windows::ffi::OsStrExt;
    use windows::core::PCWSTR;
    use windows::Win32::Graphics::Gdi::{
        CreateCompatibleDC, DeleteDC, DeleteObject, GetDIBits, GetObjectW, BITMAP, BITMAPINFO,
        BITMAPINFOHEADER, BI_RGB, DIB_RGB_COLORS,
    };
    use windows::Win32::System::Com::{CoInitializeEx, COINIT_APARTMENTTHREADED};
    use windows::Win32::UI::Controls::{IImageList, ILD_TRANSPARENT};
    use windows::Win32::UI::Shell::{
        SHGetFileInfoW, SHGetImageList, SHFILEINFOW, SHGFI_ICON, SHGFI_LARGEICON,
        SHGFI_SYSICONINDEX, SHIL_EXTRALARGE,
    };
    use windows::Win32::UI::WindowsAndMessaging::{DestroyIcon, GetIconInfo, HICON, ICONINFO};

    unsafe {
        let _ = CoInitializeEx(None, COINIT_APARTMENTTHREADED);

        let wide: Vec<u16> = file_path
            .as_os_str()
            .encode_wide()
            .chain(std::iter::once(0))
            .collect();

        let mut sfi = SHFILEINFOW::default();
        let mut hicon = HICON::default();

        let res = SHGetFileInfoW(
            PCWSTR(wide.as_ptr()),
            Default::default(),
            Some(&mut sfi),
            std::mem::size_of::<SHFILEINFOW>() as u32,
            SHGFI_SYSICONINDEX,
        );

        if res != 0 {
            if let Ok(img_list) = SHGetImageList::<IImageList>(SHIL_EXTRALARGE as i32) {
                if let Ok(extracted) = img_list.GetIcon(sfi.iIcon, ILD_TRANSPARENT.0) {
                    if !extracted.is_invalid() {
                        hicon = extracted;
                    }
                }
            }
        }

        if hicon.is_invalid() {
            let mut fallback_sfi = SHFILEINFOW::default();
            let fb = SHGetFileInfoW(
                PCWSTR(wide.as_ptr()),
                Default::default(),
                Some(&mut fallback_sfi),
                std::mem::size_of::<SHFILEINFOW>() as u32,
                SHGFI_ICON | SHGFI_LARGEICON,
            );
            if fb != 0 && !fallback_sfi.hIcon.is_invalid() {
                hicon = fallback_sfi.hIcon;
            }
        }

        if hicon.is_invalid() {
            return Err("无法提取文件图标".to_string());
        }

        let mut icon_info = ICONINFO::default();
        let got_info = GetIconInfo(hicon, &mut icon_info).is_ok();
        let _ = DestroyIcon(hicon);

        if !got_info {
            return Err("GetIconInfo 失败".to_string());
        }

        let hbm_color = icon_info.hbmColor;
        let hbm_mask = icon_info.hbmMask;

        let cleanup = || {
            if !hbm_color.is_invalid() {
                let _ = DeleteObject(hbm_color.into());
            }
            if !hbm_mask.is_invalid() {
                let _ = DeleteObject(hbm_mask.into());
            }
        };

        if hbm_color.is_invalid() {
            cleanup();
            return Err("图标无颜色位图".to_string());
        }

        let mut bmp = BITMAP::default();
        if GetObjectW(
            hbm_color.into(),
            std::mem::size_of::<BITMAP>() as i32,
            Some(&mut bmp as *mut _ as *mut _),
        ) == 0
        {
            cleanup();
            return Err("GetObjectW 失败".to_string());
        }

        let width = bmp.bmWidth.max(1) as u32;
        let height = bmp.bmHeight.max(1) as u32;

        let hdc = CreateCompatibleDC(None);
        if hdc.is_invalid() {
            cleanup();
            return Err("CreateCompatibleDC 失败".to_string());
        }

        let mut bmi = BITMAPINFO {
            bmiHeader: BITMAPINFOHEADER {
                biSize: std::mem::size_of::<BITMAPINFOHEADER>() as u32,
                biWidth: width as i32,
                biHeight: -(height as i32),
                biPlanes: 1,
                biBitCount: 32,
                biCompression: BI_RGB.0,
                ..Default::default()
            },
            ..Default::default()
        };

        let mut bgra = vec![0u8; (width * height * 4) as usize];
        let lines = GetDIBits(
            hdc,
            hbm_color,
            0,
            height,
            Some(bgra.as_mut_ptr() as *mut _),
            &mut bmi,
            DIB_RGB_COLORS,
        );

        let has_alpha = bgra.chunks_exact(4).any(|px| px[3] != 0);
        let mut mask_buf = vec![0u8; (width * height * 4) as usize];
        let mut has_mask = false;
        if !has_alpha && !hbm_mask.is_invalid() {
            let mask_lines = GetDIBits(
                hdc,
                hbm_mask,
                0,
                height,
                Some(mask_buf.as_mut_ptr() as *mut _),
                &mut bmi,
                DIB_RGB_COLORS,
            );
            has_mask = mask_lines > 0;
        }

        let _ = DeleteDC(hdc);
        cleanup();

        if lines == 0 {
            return Err("GetDIBits 读取像素失败".to_string());
        }

        let mut rgba = vec![0u8; (width * height * 4) as usize];
        for i in 0..(width * height) as usize {
            let b = bgra[i * 4];
            let g = bgra[i * 4 + 1];
            let r = bgra[i * 4 + 2];
            let a = if has_alpha {
                bgra[i * 4 + 3]
            } else if has_mask {
                if mask_buf[i * 4] == 0 { 255 } else { 0 }
            } else {
                255
            };
            rgba[i * 4] = r;
            rgba[i * 4 + 1] = g;
            rgba[i * 4 + 2] = b;
            rgba[i * 4 + 3] = a;
        }

        let img: ImageBuffer<Rgba<u8>, Vec<u8>> =
            ImageBuffer::from_raw(width, height, rgba).ok_or("构造图像缓冲失败")?;
        let mut out = Cursor::new(Vec::new());
        img.write_to(&mut out, ImageFormat::Png)
            .map_err(|e| format!("PNG 编码失败: {e}"))?;
        Ok(out.into_inner())
    }
}

#[cfg(not(windows))]
fn extract_icon_png_win32(_file_path: &Path) -> Result<Vec<u8>, String> {
    Err("仅 Windows 支持原生图标提取".to_string())
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::tempdir;

    #[test]
    fn extracts_icon_data_url_from_real_sibling_exe_if_present() {
        let exe = r"D:\Develop\Build\cargo-target\glarelay\release\GlaRelay.exe";
        if !Path::new(exe).is_file() {
            return;
        }
        let cache = tempdir().unwrap();
        let data_url = resolve_app_icon_data_url(cache.path(), Some(exe), None)
            .expect("should extract PNG data URL from GlaRelay.exe");
        assert!(data_url.starts_with("data:image/png;base64,"));
        assert!(data_url.len() > 200);
    }
}
