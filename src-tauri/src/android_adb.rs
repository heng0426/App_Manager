use crate::git_build::CREATE_NO_WINDOW;
use crate::models::{AdbDevice, AndroidDeviceAppState, AndroidLogcatSnapshot};
use chrono::{Local, NaiveDateTime, TimeZone};
use std::collections::{HashMap, HashSet};
use std::io::Read;
use std::path::Path;
use std::process::{Command, Stdio};
use std::time::{Duration, Instant};

#[cfg(windows)]
use std::os::windows::process::CommandExt;

pub enum InstallOutcome {
    Installed,
    SignatureConflict(String),
}

fn run_adb_timeout(adb_path: &str, args: &[&str], timeout: Duration) -> Result<String, String> {
    let mut cmd = Command::new(adb_path);
    cmd.args(args)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    #[cfg(windows)]
    cmd.creation_flags(CREATE_NO_WINDOW);

    let mut child = cmd
        .spawn()
        .map_err(|e| format!("无法执行 adb ({adb_path}): {e}"))?;

    let mut stdout_pipe = child.stdout.take();
    let mut stderr_pipe = child.stderr.take();

    let out_handle = std::thread::spawn(move || {
        let mut buf = Vec::new();
        if let Some(ref mut r) = stdout_pipe {
            let _ = r.read_to_end(&mut buf);
        }
        buf
    });
    let err_handle = std::thread::spawn(move || {
        let mut buf = Vec::new();
        if let Some(ref mut r) = stderr_pipe {
            let _ = r.read_to_end(&mut buf);
        }
        buf
    });

    let deadline = Instant::now() + timeout;
    let status = loop {
        match child.try_wait() {
            Ok(Some(st)) => break Some(st),
            Ok(None) => {
                if Instant::now() >= deadline {
                    let _ = child.kill();
                    let _ = child.wait();
                    break None;
                }
                std::thread::sleep(Duration::from_millis(20));
            }
            Err(_) => {
                let _ = child.kill();
                let _ = child.wait();
                break None;
            }
        }
    };

    let stdout_bytes = out_handle.join().unwrap_or_default();
    let stderr_bytes = err_handle.join().unwrap_or_default();

    let Some(st) = status else {
        return Err("adb 命令超时".to_string());
    };

    let stdout = String::from_utf8_lossy(&stdout_bytes).to_string();
    let stderr = String::from_utf8_lossy(&stderr_bytes).to_string();
    if st.success() {
        Ok(stdout)
    } else {
        let combined = format!("{}\n{}", stderr.trim(), stdout.trim())
            .trim()
            .to_string();
        Err(if combined.is_empty() {
            format!("adb 退出码 {:?}", st.code())
        } else {
            combined
        })
    }
}

fn run_adb(adb_path: &str, args: &[&str]) -> Result<String, String> {
    let mut cmd = Command::new(adb_path);
    cmd.args(args);
    #[cfg(windows)]
    cmd.creation_flags(CREATE_NO_WINDOW);

    let out = cmd
        .output()
        .map_err(|e| format!("无法执行 adb ({adb_path}): {e}"))?;
    let stdout = String::from_utf8_lossy(&out.stdout).to_string();
    let stderr = String::from_utf8_lossy(&out.stderr).to_string();
    if out.status.success() {
        Ok(stdout)
    } else {
        let combined = format!("{}\n{}", stderr.trim(), stdout.trim())
            .trim()
            .to_string();
        Err(if combined.is_empty() {
            format!("adb 退出码 {:?}", out.status.code())
        } else {
            combined
        })
    }
}

fn run_adb_raw(adb_path: &str, args: &[&str]) -> Result<(bool, String, String), String> {
    let mut cmd = Command::new(adb_path);
    cmd.args(args);
    #[cfg(windows)]
    cmd.creation_flags(CREATE_NO_WINDOW);

    let out = cmd
        .output()
        .map_err(|e| format!("无法执行 adb ({adb_path}): {e}"))?;
    Ok((
        out.status.success(),
        String::from_utf8_lossy(&out.stdout).to_string(),
        String::from_utf8_lossy(&out.stderr).to_string(),
    ))
}

pub fn parse_adb_devices_output(raw: &str) -> Vec<AdbDevice> {
    let mut devices = Vec::new();
    for line in raw.lines() {
        let trimmed = line.trim();
        if trimmed.is_empty()
            || trimmed.starts_with("List of devices")
            || trimmed.starts_with('*')
        {
            continue;
        }
        let mut parts = trimmed.split_whitespace();
        let Some(serial) = parts.next() else {
            continue;
        };
        let Some(state) = parts.next() else {
            continue;
        };
        let mut model = None;
        let mut product = None;
        for token in parts {
            if let Some(v) = token.strip_prefix("model:") {
                model = Some(v.replace('_', " "));
            } else if let Some(v) = token.strip_prefix("product:") {
                product = Some(v.to_string());
            }
        }
        let is_wifi = serial.contains(':') || serial.contains("_adb-tls-connect");
        devices.push(AdbDevice {
            serial: serial.to_string(),
            state: state.to_string(),
            model,
            product,
            transport: if is_wifi {
                "wifi".to_string()
            } else {
                "usb".to_string()
            },
            android_version: None,
            battery_level: None,
        });
    }
    devices
}

pub fn parse_device_probe_output(raw: &str) -> (Option<String>, Option<u8>) {
    let (ver_part, batt_part) = match raw.split_once("__BATT__") {
        Some((v, b)) => (v, b),
        None => (raw, ""),
    };
    let android_version = ver_part
        .lines()
        .map(str::trim)
        .find(|l| !l.is_empty())
        .map(str::to_string);
    let mut battery_level = None;
    for line in batt_part.lines() {
        let t = line.trim();
        if let Some(rest) = t.strip_prefix("level:") {
            if let Ok(lvl) = rest.trim().parse::<u8>() {
                battery_level = Some(lvl);
                break;
            }
        }
    }
    (android_version, battery_level)
}

pub fn list_adb_devices(adb_path: &str) -> Result<Vec<AdbDevice>, String> {
    let out = run_adb_timeout(adb_path, &["devices", "-l"], Duration::from_secs(4))?;
    let mut devices = parse_adb_devices_output(&out);

    std::thread::scope(|scope| {
        let mut handles = Vec::new();
        for (idx, dev) in devices.iter().enumerate() {
            if dev.state != "device" {
                continue;
            }
            let serial = dev.serial.clone();
            handles.push((
                idx,
                scope.spawn(move || {
                    run_adb_timeout(
                        adb_path,
                        &[
                            "-s",
                            &serial,
                            "shell",
                            "getprop ro.build.version.release; echo __BATT__; dumpsys battery",
                        ],
                        Duration::from_millis(3500),
                    )
                    .ok()
                    .map(|raw| parse_device_probe_output(&raw))
                }),
            ));
        }

        for (idx, handle) in handles {
            if let Ok(Some((ver, batt))) = handle.join() {
                devices[idx].android_version = ver;
                devices[idx].battery_level = batt;
            }
        }
    });

    Ok(devices)
}

pub fn connect_wifi_device(adb_path: &str, endpoint: &str) -> Result<String, String> {
    let ep = endpoint.trim();
    if ep.is_empty() {
        return Err("请输入无线调试地址（如 192.168.1.100:5555）".to_string());
    }
    let out = run_adb(adb_path, &["connect", ep])?;
    let msg = out.trim().to_string();
    let lower = msg.to_ascii_lowercase();
    if lower.contains("unable to connect") || lower.contains("failed to connect") || lower.contains("cannot connect") {
        return Err(msg);
    }
    Ok(if msg.is_empty() {
        format!("已连接 {ep}")
    } else {
        msg
    })
}

pub fn pair_wifi_device(adb_path: &str, endpoint: &str, pairing_code: &str) -> Result<String, String> {
    let ep = endpoint.trim();
    let code = pairing_code.trim();
    if ep.is_empty() || code.is_empty() {
        return Err("请填写配对地址与 6 位配对码".to_string());
    }
    let out = run_adb(adb_path, &["pair", ep, code])?;
    let msg = out.trim().to_string();
    let lower = msg.to_ascii_lowercase();
    if lower.contains("failed") || lower.contains("error") {
        return Err(msg);
    }
    Ok(if msg.is_empty() {
        format!("已配对 {ep}")
    } else {
        msg
    })
}

pub fn disconnect_wifi_device(adb_path: &str, endpoint: &str) -> Result<String, String> {
    let ep = endpoint.trim();
    if ep.is_empty() {
        return Err("设备地址为空".to_string());
    }
    let out = run_adb(adb_path, &["disconnect", ep])?;
    Ok(out.trim().to_string())
}

pub fn parse_wifi_ip_from_ip_output(raw: &str) -> Option<String> {
    for line in raw.lines() {
        let trimmed = line.trim();
        // `ip route` style: `192.168.1.0/24 dev wlan0 proto kernel scope link src 192.168.1.25`
        if let Some(pos) = trimmed.find(" src ") {
            let ip = trimmed[pos + 5..]
                .split_whitespace()
                .next()
                .unwrap_or("")
                .trim();
            if is_valid_ipv4(ip) && !ip.starts_with("127.") {
                return Some(ip.to_string());
            }
        }
        // `ip addr show wlan0` style: `inet 192.168.1.25/24 ...`
        if let Some(rest) = trimmed.strip_prefix("inet ") {
            let ip = rest.split('/').next().unwrap_or("").trim();
            if is_valid_ipv4(ip) && !ip.starts_with("127.") {
                return Some(ip.to_string());
            }
        }
    }
    None
}

fn is_valid_ipv4(s: &str) -> bool {
    let parts: Vec<&str> = s.split('.').collect();
    parts.len() == 4 && parts.iter().all(|p| p.parse::<u8>().is_ok())
}

/// Switches a USB-connected device to TCP/IP mode on port 5555, resolves its wlan0 IP,
/// and connects to `<ip>:5555`. Returns the connected `ip:5555` endpoint.
pub fn enable_usb_wifi_debugging(adb_path: &str, usb_serial: &str) -> Result<String, String> {
    let ip_raw = run_adb(adb_path, &["-s", usb_serial, "shell", "ip", "addr", "show", "wlan0"])
        .or_else(|_| run_adb(adb_path, &["-s", usb_serial, "shell", "ip", "route"]))?;
    let ip = parse_wifi_ip_from_ip_output(&ip_raw)
        .ok_or_else(|| "未能获取手机 Wi-Fi IP，请确认手机已连上同一局域网 Wi-Fi".to_string())?;

    let _ = run_adb(adb_path, &["-s", usb_serial, "tcpip", "5555"])?;
    std::thread::sleep(std::time::Duration::from_millis(900));

    let endpoint = format!("{ip}:5555");
    connect_wifi_device(adb_path, &endpoint)?;
    Ok(endpoint)
}

pub fn parse_dumpsys_package(raw: &str, running: bool) -> AndroidDeviceAppState {
    if raw.contains("Unable to find package") || !raw.contains("Package [") {
        return AndroidDeviceAppState {
            installed: false,
            version_name: None,
            version_code: None,
            running: false,
            last_update_time: None,
        };
    }

    let mut version_code = None;
    let mut version_name = None;
    let mut last_update_time = None;

    for line in raw.lines() {
        let trimmed = line.trim();
        if version_code.is_none() && trimmed.starts_with("versionCode=") {
            if let Some(after) = trimmed.strip_prefix("versionCode=") {
                let token = after.split_whitespace().next().unwrap_or("");
                if let Ok(vc) = token.parse::<i64>() {
                    version_code = Some(vc);
                }
            }
        } else if version_name.is_none() && trimmed.starts_with("versionName=") {
            if let Some(after) = trimmed.strip_prefix("versionName=") {
                let val = after.trim();
                if !val.is_empty() {
                    version_name = Some(val.to_string());
                }
            }
        } else if last_update_time.is_none() && trimmed.starts_with("lastUpdateTime=") {
            if let Some(after) = trimmed.strip_prefix("lastUpdateTime=") {
                let ts_str = after.trim();
                if let Ok(naive) = NaiveDateTime::parse_from_str(ts_str, "%Y-%m-%d %H:%M:%S") {
                    if let Some(dt) = Local.from_local_datetime(&naive).single() {
                        last_update_time = Some(dt.timestamp());
                    }
                }
            }
        }

        if version_code.is_some() && version_name.is_some() && last_update_time.is_some() {
            break;
        }
    }

    AndroidDeviceAppState {
        installed: true,
        version_name,
        version_code,
        running,
        last_update_time,
    }
}

pub fn parse_batched_device_apps_output(
    raw: &str,
    packages: &[String],
) -> HashMap<String, AndroidDeviceAppState> {
    let mut result = HashMap::new();
    let mut running_set: HashSet<String> = HashSet::new();
    let mut pkg_sections: HashMap<String, String> = HashMap::new();
    let mut current_section: Option<String> = None; // None => __PS__, Some(pkg) => package section

    for line in raw.lines() {
        let trimmed = line.trim();
        if trimmed == "__PS__" {
            current_section = None;
            continue;
        }
        if let Some(pkg) = trimmed.strip_prefix("__PKG__:") {
            current_section = Some(pkg.trim().to_string());
            pkg_sections.entry(pkg.trim().to_string()).or_default();
            continue;
        }
        match current_section.as_deref() {
            None => {
                if let Some(name) = line.split_whitespace().last() {
                    if !name.is_empty() {
                        running_set.insert(name.to_string());
                    }
                }
            }
            Some(pkg) => {
                if let Some(buf) = pkg_sections.get_mut(pkg) {
                    buf.push_str(line);
                    buf.push('\n');
                }
            }
        }
    }

    for pkg in packages {
        if pkg.trim().is_empty() {
            continue;
        }
        let running = running_set.contains(pkg.as_str())
            || running_set
                .iter()
                .any(|p| p.starts_with(&format!("{pkg}:")));
        if let Some(section) = pkg_sections.get(pkg.as_str()) {
            result.insert(pkg.clone(), parse_dumpsys_package(section, running));
        } else {
            result.insert(
                pkg.clone(),
                AndroidDeviceAppState {
                    installed: false,
                    running: false,
                    ..Default::default()
                },
            );
        }
    }

    result
}

pub fn inspect_device_apps(
    adb_path: &str,
    serial: &str,
    packages: &[String],
) -> HashMap<String, AndroidDeviceAppState> {
    let valid_pkgs: Vec<String> = packages
        .iter()
        .map(|p| p.trim())
        .filter(|p| {
            !p.is_empty()
                && p.chars()
                    .all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '-'))
        })
        .map(str::to_string)
        .collect();
    if valid_pkgs.is_empty() {
        return HashMap::new();
    }

    // Batch process list + filtered `dumpsys package` for all managed apps into ONE Wi-Fi round-trip.
    let mut script = String::from("echo __PS__; ps -A -o NAME 2>/dev/null || ps -A");
    for pkg in &valid_pkgs {
        script.push_str(&format!(
            "; echo __PKG__:{pkg}; (dumpsys package {pkg} | grep -E 'Package \\[|versionCode=|versionName=|lastUpdateTime=|Unable to find') 2>/dev/null || dumpsys package {pkg}"
        ));
    }

    match run_adb_timeout(adb_path, &["-s", serial, "shell", &script], Duration::from_secs(6)) {
        Ok(out) => parse_batched_device_apps_output(&out, &valid_pkgs),
        Err(_) => valid_pkgs
            .into_iter()
            .map(|pkg| {
                (
                    pkg,
                    AndroidDeviceAppState {
                        installed: false,
                        running: false,
                        ..Default::default()
                    },
                )
            })
            .collect(),
    }
}

pub fn install_apk_on_device(
    adb_path: &str,
    serial: &str,
    apk_path: &Path,
    reinstall_package_on_conflict: Option<&str>,
) -> Result<InstallOutcome, String> {
    if !apk_path.is_file() {
        return Err(format!("找不到要安装的 APK: {}", apk_path.display()));
    }
    let apk_str = apk_path.to_string_lossy().to_string();

    if let Some(pkg) = reinstall_package_on_conflict.filter(|s| !s.trim().is_empty()) {
        let _ = run_adb_raw(adb_path, &["-s", serial, "uninstall", pkg]);
        let (ok, stdout, stderr) =
            run_adb_raw(adb_path, &["-s", serial, "install", &apk_str])?;
        if ok && stdout.contains("Success") {
            return Ok(InstallOutcome::Installed);
        }
        let detail = format!("{}\n{}", stderr.trim(), stdout.trim())
            .trim()
            .to_string();
        return Err(format!("卸载后重新安装失败: {detail}"));
    }

    let (ok, stdout, stderr) =
        run_adb_raw(adb_path, &["-s", serial, "install", "-r", &apk_str])?;
    let combined = format!("{}\n{}", stderr.trim(), stdout.trim());

    if ok && combined.contains("Success") {
        return Ok(InstallOutcome::Installed);
    }

    if combined.contains("INSTALL_FAILED_UPDATE_INCOMPATIBLE")
        || combined.contains("INSTALL_FAILED_VERSION_DOWNGRADE")
        || combined.contains("signatures do not match")
    {
        return Ok(InstallOutcome::SignatureConflict(combined.trim().to_string()));
    }

    Err(format!("ADB 安装失败: {}", combined.trim()))
}

pub fn launch_android_app(
    adb_path: &str,
    serial: &str,
    package_name: &str,
    launch_activity: Option<&str>,
) -> Result<(), String> {
    if let Some(act) = launch_activity.map(str::trim).filter(|s| !s.is_empty()) {
        let component = if act.contains('/') {
            act.to_string()
        } else {
            format!("{package_name}/{act}")
        };
        let (ok, stdout, stderr) = run_adb_raw(
            adb_path,
            &["-s", serial, "shell", "am", "start", "-n", &component],
        )?;
        let combined = format!("{stdout}\n{stderr}");
        if ok && !combined.contains("Error:") && !combined.contains("does not exist") {
            return Ok(());
        }
    }

    // Fallback: let Android resolve the MAIN/LAUNCHER activity via monkey.
    let (ok, stdout, stderr) = run_adb_raw(
        adb_path,
        &[
            "-s",
            serial,
            "shell",
            "monkey",
            "-p",
            package_name,
            "-c",
            "android.intent.category.LAUNCHER",
            "1",
        ],
    )?;
    if ok && !stdout.contains("No activities found") {
        return Ok(());
    }
    Err(format!(
        "无法在真机上启动 {package_name}: {}",
        format!("{}\n{}", stderr.trim(), stdout.trim()).trim()
    ))
}

pub fn force_stop_android_app(
    adb_path: &str,
    serial: &str,
    package_name: &str,
) -> Result<(), String> {
    run_adb(
        adb_path,
        &["-s", serial, "shell", "am", "force-stop", package_name],
    )?;
    Ok(())
}

pub fn uninstall_android_app(
    adb_path: &str,
    serial: &str,
    package_name: &str,
) -> Result<(), String> {
    let out = run_adb(adb_path, &["-s", serial, "uninstall", package_name])?;
    if out.contains("Failure") {
        return Err(format!("卸载失败: {}", out.trim()));
    }
    Ok(())
}

pub fn clear_android_app_data(
    adb_path: &str,
    serial: &str,
    package_name: &str,
) -> Result<(), String> {
    let out = run_adb(
        adb_path,
        &["-s", serial, "shell", "pm", "clear", package_name],
    )?;
    if out.contains("Failed") {
        return Err(format!("清除数据失败: {}", out.trim()));
    }
    Ok(())
}

pub fn capture_android_crash_log(
    adb_path: &str,
    serial: &str,
    package_name: &str,
) -> Result<AndroidLogcatSnapshot, String> {
    let pids: Vec<String> = run_adb(adb_path, &["-s", serial, "shell", "pidof", package_name])
        .unwrap_or_default()
        .split_whitespace()
        .map(str::to_string)
        .collect();

    // Capture crash buffer + main error logs (bounded to recent lines for responsiveness).
    let crash_out = run_adb(
        adb_path,
        &["-s", serial, "logcat", "-b", "crash", "-d", "-v", "time", "-t", "200"],
    )
    .unwrap_or_default();
    let main_out = run_adb(
        adb_path,
        &["-s", serial, "logcat", "-d", "-v", "time", "-t", "600", "*:E"],
    )
    .unwrap_or_default();

    let mut matched = Vec::new();
    let mut in_matching_crash_block = false;

    for line in crash_out.lines().chain(main_out.lines()) {
        let trimmed = line.trim_end();
        if trimmed.is_empty() || trimmed.starts_with("--------- beginning of") {
            continue;
        }
        let mentions_pkg = trimmed.contains(package_name);
        let mentions_pid = pids
            .iter()
            .any(|pid| trimmed.contains(&format!("({pid})")) || trimmed.contains(&format!(" {pid} ")));

        if mentions_pkg || mentions_pid {
            in_matching_crash_block =
                trimmed.contains("AndroidRuntime") || trimmed.contains("FATAL EXCEPTION");
            matched.push(trimmed.to_string());
        } else if in_matching_crash_block {
            if trimmed.contains("AndroidRuntime")
                || trimmed.contains("\tat ")
                || trimmed.contains("Caused by:")
            {
                matched.push(trimmed.to_string());
            } else {
                in_matching_crash_block = false;
            }
        }
    }

    if matched.len() > 300 {
        let excess = matched.len() - 300;
        matched.drain(0..excess);
    }

    Ok(AndroidLogcatSnapshot {
        package_name: package_name.to_string(),
        device_serial: serial.to_string(),
        captured_at: chrono::Utc::now().timestamp(),
        lines: matched,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_adb_devices_usb_and_wifi() {
        let sample = "\
List of devices attached
6fb39951               device product:venus model:M2011K2C device:venus transport_id:1
192.168.1.88:5555      device product:houji model:24129PN74C device:houji transport_id:2
abcdef12               unauthorized transport_id:3
";
        let list = parse_adb_devices_output(sample);
        assert_eq!(list.len(), 3);
        assert_eq!(list[0].serial, "6fb39951");
        assert_eq!(list[0].transport, "usb");
        assert_eq!(list[0].model.as_deref(), Some("M2011K2C"));
        assert_eq!(list[1].serial, "192.168.1.88:5555");
        assert_eq!(list[1].transport, "wifi");
        assert_eq!(list[2].state, "unauthorized");
    }

    #[test]
    fn parses_dumpsys_package_metadata() {
        let sample = "\
  Package [com.xiaofu.daily] (76c38e):
    versionCode=30 minSdk=28 targetSdk=34
    versionName=1.5.6
    lastUpdateTime=2026-12-03 23:22:41
";
        let state = parse_dumpsys_package(sample, true);
        assert!(state.installed);
        assert!(state.running);
        assert_eq!(state.version_code, Some(30));
        assert_eq!(state.version_name.as_deref(), Some("1.5.6"));
        assert!(state.last_update_time.is_some());

        let missing = parse_dumpsys_package("Unable to find package: com.missing", false);
        assert!(!missing.installed);
        assert!(!missing.running);
    }

    #[test]
    fn parses_wifi_ip_from_ip_outputs() {
        let addr_out = "\
24: wlan0: <BROADCAST,MULTICAST,UP,LOWER_UP>
    inet 192.168.31.142/24 brd 192.168.31.255 scope global wlan0
";
        assert_eq!(
            parse_wifi_ip_from_ip_output(addr_out).as_deref(),
            Some("192.168.31.142")
        );

        let route_out = "192.168.1.0/24 dev wlan0 proto kernel scope link src 192.168.1.55";
        assert_eq!(
            parse_wifi_ip_from_ip_output(route_out).as_deref(),
            Some("192.168.1.55")
        );
    }

    #[test]
    fn parses_batched_device_probe_and_apps_output() {
        let probe = "15\n__BATT__\nCurrent Battery Service state:\n  AC powered: false\n  level: 83\n";
        let (ver, batt) = parse_device_probe_output(probe);
        assert_eq!(ver.as_deref(), Some("15"));
        assert_eq!(batt, Some(83));

        let batched = "\
__PS__
NAME
com.musehelm.app
com.xiaofu.daily:remote
__PKG__:com.musehelm.app
  Package [com.musehelm.app] (abc123):
    versionCode=12 minSdk=28 targetSdk=34
    versionName=1.2.0
    lastUpdateTime=2026-12-18 23:45:00
__PKG__:com.missing.app
Unable to find package: com.missing.app
";
        let pkgs = vec![
            "com.musehelm.app".to_string(),
            "com.missing.app".to_string(),
        ];
        let map = parse_batched_device_apps_output(batched, &pkgs);
        let mh = map.get("com.musehelm.app").unwrap();
        assert!(mh.installed);
        assert!(mh.running);
        assert_eq!(mh.version_name.as_deref(), Some("1.2.0"));
        assert_eq!(mh.version_code, Some(12));
        let miss = map.get("com.missing.app").unwrap();
        assert!(!miss.installed);
        assert!(!miss.running);
    }
}
