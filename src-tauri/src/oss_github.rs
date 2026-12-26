use crate::git_build::CREATE_NO_WINDOW;
use crate::oss_models::{
    CachedGitHubRelease, CachedGitHubRepo, OssApp, OssAssetInfo, OssAuthSource, OssCache,
    OssGitHubAuthStatus, OssInstallKind, OssInstallPreview, OssReleaseInfo, OssRepoSuggestion,
    OssUpdateState,
};
use crate::oss_scanner::parse_user_repo_input;
use crate::oss_storage::decrypt_secret;
use crate::proxy::{self, ProxyConfig};
use chrono::Utc;
use reqwest::header::{HeaderMap, HeaderValue, ACCEPT, AUTHORIZATION, IF_NONE_MATCH};
use serde::Deserialize;
use std::cmp::Ordering;
use std::path::Path;
use std::process::Command;
use std::sync::RwLock;

const GITHUB_API_BASE: &str = "https://api.github.com";
const USER_AGENT: &str = concat!("AppManager-OSS/", env!("CARGO_PKG_VERSION"));

#[derive(Debug, Default)]
struct RateLimitSnapshot {
    remaining: Option<u32>,
    limit: Option<u32>,
    reset: Option<i64>,
}

#[derive(Debug, Default)]
pub struct GitHubAuthManager {
    gh_token_mem: RwLock<Option<String>>,
    gh_probed: RwLock<Option<(bool, Option<String>)>>,
    rate_limit: RwLock<RateLimitSnapshot>,
}

impl GitHubAuthManager {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn invalidate_gh_cache(&self) {
        *self.gh_token_mem.write().unwrap() = None;
        *self.gh_probed.write().unwrap() = None;
    }

    fn probe_gh_cli(&self) -> (bool, Option<String>) {
        if let Some(cached) = self.gh_probed.read().unwrap().clone() {
            return cached;
        }
        let mut cmd = Command::new("gh");
        cmd.args(["auth", "status"]);
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            cmd.creation_flags(CREATE_NO_WINDOW);
        }
        let result = match cmd.output() {
            Ok(out) => {
                let combined = format!(
                    "{}\n{}",
                    String::from_utf8_lossy(&out.stdout),
                    String::from_utf8_lossy(&out.stderr)
                );
                let account = parse_gh_account_from_status(&combined);
                (out.status.success(), account)
            }
            Err(_) => (false, None),
        };
        *self.gh_probed.write().unwrap() = Some(result.clone());
        result
    }

    fn read_gh_token(&self) -> Option<String> {
        if let Some(tok) = self.gh_token_mem.read().unwrap().clone() {
            if !tok.is_empty() {
                return Some(tok);
            }
        }
        let mut cmd = Command::new("gh");
        cmd.args(["auth", "token"]);
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            cmd.creation_flags(CREATE_NO_WINDOW);
        }
        let output = cmd.output().ok()?;
        if !output.status.success() {
            return None;
        }
        let tok = String::from_utf8_lossy(&output.stdout).trim().to_string();
        if tok.is_empty() {
            return None;
        }
        *self.gh_token_mem.write().unwrap() = Some(tok.clone());
        Some(tok)
    }

    pub fn resolve_token(&self, manual_pat_encrypted: &str) -> (Option<String>, OssAuthSource) {
        if let Some(pat) = decrypt_secret(manual_pat_encrypted) {
            return (Some(pat), OssAuthSource::ManualPat);
        }
        if let Some(gh_tok) = self.read_gh_token() {
            return (Some(gh_tok), OssAuthSource::GhCli);
        }
        (None, OssAuthSource::Anonymous)
    }

    pub fn record_rate_limit_headers(&self, headers: &HeaderMap) {
        let parse_u32 = |name: &str| {
            headers
                .get(name)
                .and_then(|v| v.to_str().ok())
                .and_then(|s| s.trim().parse::<u32>().ok())
        };
        let parse_i64 = |name: &str| {
            headers
                .get(name)
                .and_then(|v| v.to_str().ok())
                .and_then(|s| s.trim().parse::<i64>().ok())
        };
        let rem = parse_u32("x-ratelimit-remaining");
        let lim = parse_u32("x-ratelimit-limit");
        let rst = parse_i64("x-ratelimit-reset");
        if rem.is_some() || lim.is_some() || rst.is_some() {
            let mut rl = self.rate_limit.write().unwrap();
            if rem.is_some() {
                rl.remaining = rem;
            }
            if lim.is_some() {
                rl.limit = lim;
            }
            if rst.is_some() {
                rl.reset = rst;
            }
        }
    }

    pub fn auth_status(&self, manual_pat_encrypted: &str) -> OssGitHubAuthStatus {
        let has_manual_pat = decrypt_secret(manual_pat_encrypted).is_some();
        let (gh_available, gh_account) = self.probe_gh_cli();
        let source = if has_manual_pat {
            OssAuthSource::ManualPat
        } else if gh_available {
            OssAuthSource::GhCli
        } else {
            OssAuthSource::Anonymous
        };
        let rl = self.rate_limit.read().unwrap();
        OssGitHubAuthStatus {
            source,
            has_manual_pat,
            gh_available,
            gh_account,
            rate_limit_remaining: rl.remaining,
            rate_limit_limit: rl.limit,
            rate_limit_reset: rl.reset,
        }
    }
}

fn parse_gh_account_from_status(text: &str) -> Option<String> {
    for line in text.lines() {
        if let Some(idx) = line.find("account ") {
            let rest = line[idx + "account ".len()..].trim();
            let acct = rest.split_whitespace().next()?.trim();
            if !acct.is_empty() {
                return Some(acct.to_string());
            }
        }
    }
    None
}

// ===== Version Parsing & Comparison =====

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ParsedVersion {
    pub numbers: Vec<u64>,
    pub prerelease: Option<String>,
}

/// Extracts a normalized comparable version from arbitrary GitHub tag or Windows DisplayVersion strings
/// (e.g. `v4.0.60`, `0.9.7+2026122018`, `26100.9711.71.3`, `desktop-v1.2.0-beta.1`).
pub fn parse_flexible_version(raw: &str) -> Option<ParsedVersion> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return None;
    }
    // Strip +build metadata first
    let without_build = trimmed.split('+').next().unwrap_or(trimmed).trim();

    // Locate the first digit starting a version segment
    let start_idx = without_build.find(|c: char| c.is_ascii_digit())?;
    let tail = &without_build[start_idx..];

    // Separate numeric core from optional `-prerelease` or trailing tag
    let (core_part, pre_part) = if let Some(dash) = tail.find('-') {
        (&tail[..dash], Some(tail[dash + 1..].trim()))
    } else {
        (tail, None)
    };

    let mut numbers = Vec::new();
    for seg in core_part.split('.') {
        let digits: String = seg.chars().take_while(|c| c.is_ascii_digit()).collect();
        if digits.is_empty() {
            break;
        }
        if let Ok(n) = digits.parse::<u64>() {
            numbers.push(n);
        } else {
            break;
        }
    }

    if numbers.is_empty() {
        return None;
    }

    let prerelease = pre_part
        .filter(|p| !p.is_empty())
        .map(|p| p.to_ascii_lowercase());

    Some(ParsedVersion {
        numbers,
        prerelease,
    })
}

pub fn normalize_version_display(raw: &str) -> String {
    let trimmed = raw.trim();
    let stripped = trimmed
        .strip_prefix('v')
        .or_else(|| trimmed.strip_prefix('V'))
        .unwrap_or(trimmed);
    stripped.to_string()
}

pub fn compare_versions(a: &str, b: &str) -> Option<Ordering> {
    let pa = parse_flexible_version(a)?;
    let pb = parse_flexible_version(b)?;

    let max_len = pa.numbers.len().max(pb.numbers.len());
    for i in 0..max_len {
        let na = *pa.numbers.get(i).unwrap_or(&0);
        let nb = *pb.numbers.get(i).unwrap_or(&0);
        match na.cmp(&nb) {
            Ordering::Equal => continue,
            ord => return Some(ord),
        }
    }

    match (&pa.prerelease, &pb.prerelease) {
        (None, None) => Some(Ordering::Equal),
        (Some(_), None) => Some(Ordering::Less),
        (None, Some(_)) => Some(Ordering::Greater),
        (Some(sa), Some(sb)) => Some(compare_prerelease_strings(sa, sb)),
    }
}

fn compare_prerelease_strings(a: &str, b: &str) -> Ordering {
    let parts_a: Vec<&str> = a.split(['.', '-', '_']).filter(|s| !s.is_empty()).collect();
    let parts_b: Vec<&str> = b.split(['.', '-', '_']).filter(|s| !s.is_empty()).collect();
    let max_len = parts_a.len().max(parts_b.len());
    for i in 0..max_len {
        match (parts_a.get(i), parts_b.get(i)) {
            (None, None) => return Ordering::Equal,
            (None, Some(_)) => return Ordering::Less,
            (Some(_), None) => return Ordering::Greater,
            (Some(xa), Some(xb)) => {
                let ord = match (xa.parse::<u64>(), xb.parse::<u64>()) {
                    (Ok(na), Ok(nb)) => na.cmp(&nb),
                    _ => xa.cmp(xb),
                };
                if ord != Ordering::Equal {
                    return ord;
                }
            }
        }
    }
    Ordering::Equal
}

pub fn is_remote_version_newer(remote: &str, installed: &str) -> bool {
    matches!(compare_versions(remote, installed), Some(Ordering::Greater))
}

pub fn compute_oss_update_state(
    installed_version: Option<&str>,
    exe_exists: bool,
    has_install_dir: bool,
    latest_release: Option<&OssReleaseInfo>,
    skipped_version: Option<&str>,
) -> OssUpdateState {
    if !exe_exists && !has_install_dir && installed_version.is_none() {
        return OssUpdateState::NotInstalled;
    }
    let Some(rel) = latest_release else {
        return OssUpdateState::Unknown;
    };
    let Some(inst) = installed_version.filter(|s| !s.trim().is_empty()) else {
        return OssUpdateState::Unknown;
    };
    if is_remote_version_newer(&rel.version, inst) {
        if let Some(skip) = skipped_version.filter(|s| !s.trim().is_empty()) {
            if matches!(compare_versions(&rel.version, skip), Some(Ordering::Equal))
                || normalize_version_display(&rel.version)
                    .eq_ignore_ascii_case(&normalize_version_display(skip))
            {
                return OssUpdateState::Skipped;
            }
        }
        OssUpdateState::UpdateAvailable
    } else {
        OssUpdateState::UpToDate
    }
}

// ===== Windows Asset Classification & Scoring =====

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum AssetRankMode {
    /// New installation: Installer (MSI / Inno / NSIS) ranked first, portable second.
    NewInstallInstallerFirst,
    /// Updating existing app: Match current install kind first.
    UpdateMatching(OssInstallKind),
}

const EXCLUDED_ASSET_EXTS: &[&str] = &[
    ".dmg",
    ".pkg",
    ".appimage",
    ".deb",
    ".rpm",
    ".apk",
    ".ipa",
    ".sig",
    ".asc",
    ".sha256",
    ".sha512",
    ".sha1",
    ".md5",
    ".txt",
    ".md",
    ".json",
    ".yml",
    ".yaml",
    ".blockmap",
    ".tar.xz",
    ".tar.bz2",
    ".tar.gz",
    ".tgz",
    ".nupkg",
    ".pdb",
    ".symbols.zip",
];

const NON_WINDOWS_OS_TOKENS: &[&str] = &[
    "macos",
    "darwin",
    "osx",
    "linux",
    "ubuntu",
    "fedora",
    "debian",
    "freebsd",
    "android",
    "ios",
    "apple-",
    "-mac-",
    "_mac_",
    ".mac.",
    "-mac.",
];

pub fn classify_windows_asset_kind(name: &str) -> Option<OssInstallKind> {
    let lower = name.to_ascii_lowercase();
    if EXCLUDED_ASSET_EXTS.iter().any(|ext| lower.ends_with(ext)) {
        return None;
    }
    if NON_WINDOWS_OS_TOKENS.iter().any(|tok| lower.contains(tok)) {
        return None;
    }
    if lower.ends_with(".msi") {
        return Some(OssInstallKind::Msi);
    }
    if lower.ends_with(".msix") || lower.ends_with(".msixbundle") || lower.ends_with(".appx") {
        return Some(OssInstallKind::Msix);
    }
    if lower.ends_with(".zip") || lower.ends_with(".7z") {
        // Reject source archives or pure non-Windows zips if obvious
        if lower.contains("source") || lower.contains("-src") {
            return None;
        }
        return Some(OssInstallKind::PortableDir);
    }
    if lower.ends_with(".exe") {
        if lower.contains("inno") {
            return Some(OssInstallKind::Inno);
        }
        if lower.contains("setup") || lower.contains("installer") || lower.contains("nsis") {
            return Some(OssInstallKind::Nsis);
        }
        if lower.contains("portable") {
            return Some(OssInstallKind::PortableSingle);
        }
        // Heuristic: single-exe releases with `-setup` absent are often portable single-file binaries
        // or NSIS installers; classify as PortableSingle unless matched by installer hints.
        return Some(OssInstallKind::PortableSingle);
    }
    None
}

pub fn rank_windows_assets(raw_assets: &[OssAssetInfo], mode: AssetRankMode) -> Vec<OssAssetInfo> {
    let mut scored: Vec<OssAssetInfo> = raw_assets
        .iter()
        .filter_map(|a| {
            let kind = classify_windows_asset_kind(&a.name)?;
            let score = score_windows_asset(&a.name, kind, mode);
            let mut item = a.clone();
            item.inferred_kind = kind;
            item.score = score;
            item.recommended = false;
            Some(item)
        })
        .collect();

    scored.sort_by(|a, b| b.score.cmp(&a.score).then_with(|| a.name.cmp(&b.name)));
    if let Some(first) = scored.first_mut() {
        if first.score > 0 {
            first.recommended = true;
        }
    }
    scored
}

fn score_windows_asset(name: &str, kind: OssInstallKind, mode: AssetRankMode) -> i32 {
    let lower = name.to_ascii_lowercase();
    let mut score = 0i32;

    let looks_like_installer_exe = lower.ends_with(".exe")
        && (lower.contains("setup")
            || lower.contains("installer")
            || lower.contains("inno")
            || lower.contains("nsis")
            || lower.contains("install"));

    match mode {
        AssetRankMode::NewInstallInstallerFirst => {
            if kind == OssInstallKind::Msi || looks_like_installer_exe || kind.is_installer() {
                score += 120;
                if lower.ends_with(".exe") {
                    // Slight preference for Inno/NSIS setup.exe over MSI when both exist so /DIR= works cleanly
                    score += 8;
                }
            } else if kind == OssInstallKind::PortableDir {
                score += 75;
                if lower.ends_with(".zip") {
                    score += 10;
                }
            } else if kind == OssInstallKind::PortableSingle {
                score += 70;
            } else if kind == OssInstallKind::Msix {
                score += 55;
            }
        }
        AssetRankMode::UpdateMatching(current) => match current {
            OssInstallKind::Msi => {
                if kind == OssInstallKind::Msi {
                    score += 150;
                } else if kind.is_installer() || looks_like_installer_exe {
                    score += 95;
                } else {
                    score += 50;
                }
            }
            OssInstallKind::Inno | OssInstallKind::Nsis => {
                if looks_like_installer_exe || matches!(kind, OssInstallKind::Inno | OssInstallKind::Nsis) {
                    score += 150;
                    if current == OssInstallKind::Inno && lower.contains("inno") {
                        score += 15;
                    }
                    if current == OssInstallKind::Nsis && lower.contains("nsis") {
                        score += 15;
                    }
                } else if kind == OssInstallKind::Msi {
                    score += 95;
                } else {
                    score += 50;
                }
            }
            OssInstallKind::PortableDir => {
                if kind == OssInstallKind::PortableDir {
                    score += 150;
                    if lower.ends_with(".zip") {
                        score += 15;
                    }
                    if lower.contains("portable") {
                        score += 15;
                    }
                } else if kind == OssInstallKind::PortableSingle {
                    score += 80;
                } else {
                    score += 45;
                }
            }
            OssInstallKind::PortableSingle => {
                if kind == OssInstallKind::PortableSingle && !looks_like_installer_exe {
                    score += 150;
                } else if kind == OssInstallKind::PortableDir {
                    score += 90;
                } else {
                    score += 50;
                }
            }
            OssInstallKind::Msix => {
                if kind == OssInstallKind::Msix {
                    score += 150;
                } else if kind.is_installer() {
                    score += 90;
                } else {
                    score += 50;
                }
            }
            OssInstallKind::Unknown => {
                return score_windows_asset(name, kind, AssetRankMode::NewInstallInstallerFirst);
            }
        },
    }

    // Platform & architecture scoring (x64 Windows host)
    if lower.contains("x86_64")
        || lower.contains("amd64")
        || lower.contains("x64")
        || lower.contains("win64")
    {
        score += 40;
    }
    if lower.contains("windows") || lower.contains("win-") || lower.contains("-win") || lower.contains("_win") {
        score += 20;
    }
    if lower.contains("arm64") || lower.contains("aarch64") {
        score -= 90;
    }
    if lower.contains("ia32")
        || lower.contains("i686")
        || lower.contains("i386")
        || lower.contains("win32")
        || lower.contains("32bit")
        || (lower.contains("x86") && !lower.contains("x86_64"))
    {
        score -= 45;
    }
    if lower.contains("debug") || lower.contains("symbols") || lower.contains("msvc-dev") {
        score -= 80;
    }

    score
}

// ===== GitHub REST API Client =====

#[derive(Debug, Deserialize)]
struct GhRepoApiResp {
    full_name: String,
    #[serde(default)]
    description: Option<String>,
    #[serde(default)]
    stargazers_count: u64,
    #[serde(default)]
    license: Option<GhLicenseApi>,
    #[serde(default)]
    homepage: Option<String>,
    #[serde(default)]
    default_branch: Option<String>,
    #[serde(default)]
    archived: bool,
    #[serde(default)]
    html_url: String,
    #[serde(default)]
    updated_at: Option<String>,
}

#[derive(Debug, Deserialize)]
struct GhLicenseApi {
    #[serde(default)]
    spdx_id: Option<String>,
    #[serde(default)]
    name: Option<String>,
}

#[derive(Debug, Deserialize)]
struct GhReleaseApiResp {
    tag_name: String,
    #[serde(default)]
    name: Option<String>,
    #[serde(default)]
    body: Option<String>,
    html_url: String,
    #[serde(default)]
    published_at: Option<String>,
    #[serde(default)]
    draft: bool,
    #[serde(default)]
    prerelease: bool,
    #[serde(default)]
    assets: Vec<GhReleaseAssetApi>,
}

#[derive(Debug, Deserialize)]
struct GhReleaseAssetApi {
    name: String,
    browser_download_url: String,
    #[serde(default)]
    size: u64,
    #[serde(default)]
    content_type: String,
}

#[derive(Debug, Deserialize)]
struct GhSearchResp {
    #[serde(default)]
    items: Vec<GhRepoApiResp>,
}

fn convert_release_api(r: GhReleaseApiResp) -> OssReleaseInfo {
    let version = normalize_version_display(&r.tag_name);
    let raw_assets: Vec<OssAssetInfo> = r
        .assets
        .into_iter()
        .map(|a| OssAssetInfo {
            name: a.name,
            download_url: a.browser_download_url,
            size_bytes: a.size,
            content_type: a.content_type,
            inferred_kind: OssInstallKind::Unknown,
            score: 0,
            recommended: false,
        })
        .collect();
    let ranked = rank_windows_assets(&raw_assets, AssetRankMode::NewInstallInstallerFirst);
    OssReleaseInfo {
        tag_name: r.tag_name.clone(),
        version,
        name: r.name.filter(|s| !s.trim().is_empty()).unwrap_or(r.tag_name),
        body: r.body.unwrap_or_default(),
        html_url: r.html_url,
        published_at: r.published_at,
        prerelease: r.prerelease,
        assets: ranked,
    }
}

fn build_gh_headers(token: Option<&str>, etag: Option<&str>) -> HeaderMap {
    let mut headers = HeaderMap::new();
    headers.insert(
        ACCEPT,
        HeaderValue::from_static("application/vnd.github+json"),
    );
    headers.insert(
        "X-GitHub-Api-Version",
        HeaderValue::from_static("2022-11-28"),
    );
    if let Some(tok) = token.filter(|s| !s.trim().is_empty()) {
        if let Ok(val) = HeaderValue::from_str(&format!("Bearer {tok}")) {
            headers.insert(AUTHORIZATION, val);
        }
    }
    if let Some(et) = etag.filter(|s| !s.trim().is_empty()) {
        if let Ok(val) = HeaderValue::from_str(et) {
            headers.insert(IF_NONE_MATCH, val);
        }
    }
    headers
}

fn extract_etag(headers: &HeaderMap) -> Option<String> {
    headers
        .get("etag")
        .and_then(|v| v.to_str().ok())
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
}

pub async fn fetch_github_repo_info(
    client: &reqwest::Client,
    auth_mgr: &GitHubAuthManager,
    token: Option<&str>,
    repo_full_name: &str,
    cached: Option<&CachedGitHubRepo>,
) -> Result<CachedGitHubRepo, String> {
    let url = format!("{GITHUB_API_BASE}/repos/{repo_full_name}");
    let etag = cached.and_then(|c| c.etag.as_deref());
    let resp = client
        .get(&url)
        .headers(build_gh_headers(token, etag))
        .send()
        .await
        .map_err(|e| format!("请求仓库信息失败 ({repo_full_name}): {e}"))?;

    auth_mgr.record_rate_limit_headers(resp.headers());
    let status = resp.status().as_u16();
    if status == 304 {
        if let Some(prev) = cached {
            let mut refreshed = prev.clone();
            refreshed.fetched_at = Utc::now().timestamp_millis();
            return Ok(refreshed);
        }
    }
    if status == 401 {
        auth_mgr.invalidate_gh_cache();
        return Err("GitHub 认证失败（HTTP 401），请检查 Token 或 gh 登录状态".to_string());
    }
    if status == 403 {
        return Err("GitHub API 速率受限（HTTP 403），请稍后重试或配置 Token".to_string());
    }
    if status == 404 {
        return Err(format!("未找到 GitHub 仓库: {repo_full_name}"));
    }
    if !resp.status().is_success() {
        return Err(format!("获取仓库信息失败 ({repo_full_name}, HTTP {status})"));
    }

    let new_etag = extract_etag(resp.headers());
    let body: GhRepoApiResp = resp
        .json()
        .await
        .map_err(|e| format!("解析仓库信息失败 ({repo_full_name}): {e}"))?;

    let license = body.license.and_then(|l| {
        l.spdx_id
            .filter(|s| !s.is_empty() && s != "NOASSERTION")
            .or(l.name)
    });

    Ok(CachedGitHubRepo {
        repo_full_name: body.full_name,
        description: body.description.filter(|s| !s.trim().is_empty()),
        stars: body.stargazers_count,
        license,
        homepage: body.homepage.filter(|s| !s.trim().is_empty()),
        default_branch: body.default_branch,
        archived: body.archived,
        etag: new_etag,
        fetched_at: Utc::now().timestamp_millis(),
    })
}

pub async fn fetch_github_release_info(
    client: &reqwest::Client,
    auth_mgr: &GitHubAuthManager,
    token: Option<&str>,
    repo_full_name: &str,
    include_prerelease: bool,
    cached: Option<&CachedGitHubRelease>,
) -> Result<CachedGitHubRelease, String> {
    let url = if include_prerelease {
        format!("{GITHUB_API_BASE}/repos/{repo_full_name}/releases?per_page=10")
    } else {
        format!("{GITHUB_API_BASE}/repos/{repo_full_name}/releases/latest")
    };
    let etag = cached
        .filter(|c| c.include_prerelease == include_prerelease)
        .and_then(|c| c.etag.as_deref());

    let resp = client
        .get(&url)
        .headers(build_gh_headers(token, etag))
        .send()
        .await
        .map_err(|e| format!("检查 Release 失败 ({repo_full_name}): {e}"))?;

    auth_mgr.record_rate_limit_headers(resp.headers());
    let status = resp.status().as_u16();
    let now_ms = Utc::now().timestamp_millis();

    if status == 304 {
        if let Some(prev) = cached {
            let mut refreshed = prev.clone();
            refreshed.fetched_at = now_ms;
            return Ok(refreshed);
        }
    }
    if status == 404 {
        // Repo exists or has no stable release yet; if stable returned 404, try checking list once for prereleases only when requested.
        return Ok(CachedGitHubRelease {
            repo_full_name: repo_full_name.to_string(),
            include_prerelease,
            release: None,
            etag: None,
            fetched_at: now_ms,
        });
    }
    if status == 401 {
        auth_mgr.invalidate_gh_cache();
        return Err("GitHub 认证失败（HTTP 401），请检查 Token 或 gh 登录状态".to_string());
    }
    if status == 403 {
        return Err("GitHub API 速率受限（HTTP 403），请稍后重试或配置 Token".to_string());
    }
    if !resp.status().is_success() {
        return Err(format!("获取 Release 失败 ({repo_full_name}, HTTP {status})"));
    }

    let new_etag = extract_etag(resp.headers());
    let release = if include_prerelease {
        let list: Vec<GhReleaseApiResp> = resp
            .json()
            .await
            .map_err(|e| format!("解析 Release 列表失败 ({repo_full_name}): {e}"))?;
        list.into_iter()
            .find(|r| !r.draft)
            .map(convert_release_api)
    } else {
        let single: GhReleaseApiResp = resp
            .json()
            .await
            .map_err(|e| format!("解析最新 Release 失败 ({repo_full_name}): {e}"))?;
        (!single.draft).then(|| convert_release_api(single))
    };

    Ok(CachedGitHubRelease {
        repo_full_name: repo_full_name.to_string(),
        include_prerelease,
        release,
        etag: new_etag,
        fetched_at: now_ms,
    })
}

pub fn build_github_client(proxy_cfg: &ProxyConfig) -> Result<reqwest::Client, String> {
    let (client, _) = proxy::build_http_client(proxy_cfg, 10, Some(25), Some(USER_AGENT))?;
    Ok(client)
}

pub fn release_cache_key(repo_full_name: &str, include_prerelease: bool) -> String {
    format!(
        "{}::{}",
        repo_full_name.to_ascii_lowercase(),
        if include_prerelease { "pre" } else { "stable" }
    )
}

/// On-demand GitHub Search returning top matching repositories for claiming an unrecognized candidate.
pub async fn search_github_repo_suggestions(
    proxy_cfg: &ProxyConfig,
    auth_mgr: &GitHubAuthManager,
    manual_pat_encrypted: &str,
    query: &str,
    limit: usize,
) -> Result<Vec<OssRepoSuggestion>, String> {
    let trimmed = query.trim();
    if trimmed.is_empty() {
        return Ok(Vec::new());
    }
    let client = build_github_client(proxy_cfg)?;
    let (token, _) = auth_mgr.resolve_token(manual_pat_encrypted);
    let url = format!("{GITHUB_API_BASE}/search/repositories");
    let resp = client
        .get(&url)
        .query(&[
            ("q", trimmed.to_string()),
            ("sort", "stars".to_string()),
            ("order", "desc".to_string()),
            ("per_page", limit.clamp(1, 5).to_string()),
        ])
        .headers(build_gh_headers(token.as_deref(), None))
        .send()
        .await
        .map_err(|e| format!("搜索 GitHub 仓库失败: {e}"))?;

    auth_mgr.record_rate_limit_headers(resp.headers());
    let status = resp.status().as_u16();
    if status == 403 {
        return Err("GitHub 搜索频率受限（HTTP 403），请稍后重试或检查 Token".to_string());
    }
    if !resp.status().is_success() {
        return Err(format!("搜索 GitHub 仓库失败（HTTP {status}）"));
    }

    let parsed: GhSearchResp = resp
        .json()
        .await
        .map_err(|e| format!("解析搜索结果失败: {e}"))?;

    Ok(parsed
        .items
        .into_iter()
        .map(|item| {
            let license = item.license.and_then(|l| {
                l.spdx_id
                    .filter(|s| !s.is_empty() && s != "NOASSERTION")
                    .or(l.name)
            });
            OssRepoSuggestion {
                repo_full_name: item.full_name,
                description: item.description.filter(|s| !s.trim().is_empty()),
                stars: item.stargazers_count,
                license,
                html_url: item.html_url,
                updated_at: item.updated_at,
            }
        })
        .collect())
}

/// Resolves a pasted GitHub URL/slug into an install preview with installer-first ranked Windows assets.
pub async fn preview_github_repo_for_install(
    proxy_cfg: &ProxyConfig,
    auth_mgr: &GitHubAuthManager,
    manual_pat_encrypted: &str,
    cache: &OssCache,
    repo_input: &str,
    include_prerelease: bool,
    default_install_root: &str,
    existing_apps: &[OssApp],
) -> Result<(OssInstallPreview, CachedGitHubRepo, CachedGitHubRelease), String> {
    let repo_full_name = parse_user_repo_input(repo_input)
        .ok_or_else(|| "请输入有效的 GitHub 仓库地址（如 https://github.com/owner/repo 或 owner/repo）".to_string())?;

    let client = build_github_client(proxy_cfg)?;
    let (token, _) = auth_mgr.resolve_token(manual_pat_encrypted);

    let repo_key = repo_full_name.to_ascii_lowercase();
    let cached_repo = cache.github_repos.get(&repo_key);
    let repo_info = fetch_github_repo_info(
        &client,
        auth_mgr,
        token.as_deref(),
        &repo_full_name,
        cached_repo,
    )
    .await?;

    let rel_key = release_cache_key(&repo_info.repo_full_name, include_prerelease);
    let cached_rel = cache.github_releases.get(&rel_key);
    let mut rel_cached = fetch_github_release_info(
        &client,
        auth_mgr,
        token.as_deref(),
        &repo_info.repo_full_name,
        include_prerelease,
        cached_rel,
    )
    .await?;

    // If stable release returned None, fall back to listing recent releases (some repos only publish prereleases)
    if rel_cached.release.is_none() && !include_prerelease {
        if let Ok(fallback) = fetch_github_release_info(
            &client,
            auth_mgr,
            token.as_deref(),
            &repo_info.repo_full_name,
            true,
            None,
        )
        .await
        {
            if fallback.release.is_some() {
                rel_cached = fallback;
            }
        }
    }

    let assets = rel_cached
        .release
        .as_ref()
        .map(|r| rank_windows_assets(&r.assets, AssetRankMode::NewInstallInstallerFirst))
        .unwrap_or_default();

    let repo_short_name = repo_info
        .repo_full_name
        .split('/')
        .nth(1)
        .unwrap_or(&repo_info.repo_full_name);
    let root = if default_install_root.trim().is_empty() {
        r"D:\Tools"
    } else {
        default_install_root.trim()
    };
    let default_install_dir = Path::new(root)
        .join(repo_short_name)
        .to_string_lossy()
        .to_string();

    let already_managed_app_id = existing_apps
        .iter()
        .find(|a| a.repo_full_name.eq_ignore_ascii_case(&repo_info.repo_full_name))
        .map(|a| a.id.clone());

    let preview = OssInstallPreview {
        repo_info: repo_info.clone(),
        release: rel_cached.release.clone(),
        assets,
        default_install_dir,
        already_managed_app_id,
    };

    Ok((preview, repo_info, rel_cached))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn compares_flexible_versions_including_pe_and_build_meta_and_prerelease() {
        assert_eq!(compare_versions("v4.0.60", "4.0.59"), Some(Ordering::Greater));
        assert_eq!(
            compare_versions("0.9.7", "0.9.7+2026122018"),
            Some(Ordering::Equal)
        );
        assert_eq!(
            compare_versions("26100.9711.71.3", "26100.9711.71.1"),
            Some(Ordering::Greater)
        );
        assert_eq!(
            compare_versions("v1.19.1", "1.18.2"),
            Some(Ordering::Greater)
        );
        assert_eq!(
            compare_versions("v2.0.0-beta.2", "2.0.0-beta.1"),
            Some(Ordering::Greater)
        );
        assert_eq!(
            compare_versions("v2.0.0-rc.1", "2.0.0"),
            Some(Ordering::Less)
        );
        assert_eq!(compare_versions("1.2", "1.2.0"), Some(Ordering::Equal));
    }

    #[test]
    fn ranks_assets_installer_first_for_new_install_and_portable_first_for_portable_update() {
        let assets = vec![
            OssAssetInfo {
                name: "Tool-1.5.0-macos-arm64.dmg".into(),
                download_url: "https://example.com/mac".into(),
                size_bytes: 100,
                content_type: "".into(),
                inferred_kind: OssInstallKind::Unknown,
                score: 0,
                recommended: false,
            },
            OssAssetInfo {
                name: "Tool-1.5.0-win-x64-portable.zip".into(),
                download_url: "https://example.com/zip".into(),
                size_bytes: 200,
                content_type: "".into(),
                inferred_kind: OssInstallKind::Unknown,
                score: 0,
                recommended: false,
            },
            OssAssetInfo {
                name: "Tool-1.5.0-win-x64-setup.exe".into(),
                download_url: "https://example.com/setup".into(),
                size_bytes: 300,
                content_type: "".into(),
                inferred_kind: OssInstallKind::Unknown,
                score: 0,
                recommended: false,
            },
            OssAssetInfo {
                name: "Tool-1.5.0-win-arm64-setup.exe".into(),
                download_url: "https://example.com/arm64".into(),
                size_bytes: 300,
                content_type: "".into(),
                inferred_kind: OssInstallKind::Unknown,
                score: 0,
                recommended: false,
            },
            OssAssetInfo {
                name: "Tool-1.5.0-win-x64.msi".into(),
                download_url: "https://example.com/msi".into(),
                size_bytes: 310,
                content_type: "".into(),
                inferred_kind: OssInstallKind::Unknown,
                score: 0,
                recommended: false,
            },
        ];

        let new_install = rank_windows_assets(&assets, AssetRankMode::NewInstallInstallerFirst);
        assert_eq!(new_install.len(), 4); // dmg filtered out
        assert_eq!(new_install[0].name, "Tool-1.5.0-win-x64-setup.exe");
        assert!(new_install[0].recommended);

        let msi_update = rank_windows_assets(
            &assets,
            AssetRankMode::UpdateMatching(OssInstallKind::Msi),
        );
        assert_eq!(msi_update[0].name, "Tool-1.5.0-win-x64.msi");

        let port_update = rank_windows_assets(
            &assets,
            AssetRankMode::UpdateMatching(OssInstallKind::PortableDir),
        );
        assert_eq!(port_update[0].name, "Tool-1.5.0-win-x64-portable.zip");
    }

    #[test]
    fn skipped_version_suppresses_update_available_badge() {
        let rel = OssReleaseInfo {
            tag_name: "v1.19.1".into(),
            version: "1.19.1".into(),
            name: "v1.19.1".into(),
            body: "".into(),
            html_url: "https://github.com/localsend/localsend/releases/tag/v1.19.1".into(),
            published_at: None,
            prerelease: false,
            assets: vec![],
        };
        assert_eq!(
            compute_oss_update_state(Some("1.18.2"), true, true, Some(&rel), None),
            OssUpdateState::UpdateAvailable
        );
        assert_eq!(
            compute_oss_update_state(Some("1.18.2"), true, true, Some(&rel), Some("1.19.1")),
            OssUpdateState::Skipped
        );
        assert_eq!(
            compute_oss_update_state(Some("1.19.1"), true, true, Some(&rel), None),
            OssUpdateState::UpToDate
        );
    }
}
