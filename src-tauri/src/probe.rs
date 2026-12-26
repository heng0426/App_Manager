use crate::models::{ManagedApp, ProbeKind, ServiceProbeStatus};
use std::fs;
use std::net::{IpAddr, SocketAddr, TcpStream};
use std::path::Path;
use std::time::{Duration, Instant};

pub fn resolve_glarelay_bridge_port(heng_doc_root: &Path, fallback: Option<u16>) -> u16 {
    let path = heng_doc_root.join("GlaRelay").join("data.json");
    if let Ok(raw) = fs::read_to_string(path) {
        if let Ok(json) = serde_json::from_str::<serde_json::Value>(&raw) {
            if let Some(settings) = json.get("settings") {
                if let Some(p) = settings
                    .get("bridgePort")
                    .or_else(|| settings.get("bridge_port"))
                    .and_then(|v| v.as_u64())
                {
                    if (1..=65535).contains(&p) {
                        return p as u16;
                    }
                }
            }
        }
    }
    fallback.unwrap_or(23456)
}

pub fn probe_app_service(
    app: &ManagedApp,
    heng_doc_root: &Path,
    is_running: bool,
) -> ServiceProbeStatus {
    match app.probe.kind {
        ProbeKind::None => ServiceProbeStatus::default(),
        ProbeKind::Tcp | ProbeKind::GlaRelayDynamic => {
            let port = match app.probe.kind {
                ProbeKind::GlaRelayDynamic => {
                    Some(resolve_glarelay_bridge_port(heng_doc_root, app.probe.port))
                }
                ProbeKind::Tcp => app.probe.port,
                ProbeKind::None => None,
            };

            let label = app
                .probe
                .label
                .as_deref()
                .filter(|s| !s.trim().is_empty())
                .unwrap_or("本地服务")
                .to_string();

            let Some(port_num) = port else {
                return ServiceProbeStatus {
                    configured: true,
                    online: false,
                    port: None,
                    label,
                    latency_ms: None,
                };
            };

            if !is_running {
                return ServiceProbeStatus {
                    configured: true,
                    online: false,
                    port: Some(port_num),
                    label,
                    latency_ms: None,
                };
            }

            let host = if app.probe.host.trim().is_empty() {
                "127.0.0.1"
            } else {
                app.probe.host.trim()
            };

            let ip: IpAddr = host
                .parse()
                .unwrap_or(IpAddr::V4(std::net::Ipv4Addr::LOCALHOST));
            let addr = SocketAddr::new(ip, port_num);
            let started = Instant::now();
            match TcpStream::connect_timeout(&addr, Duration::from_millis(220)) {
                Ok(_) => ServiceProbeStatus {
                    configured: true,
                    online: true,
                    port: Some(port_num),
                    label,
                    latency_ms: Some(started.elapsed().as_millis() as u64),
                },
                Err(_) => ServiceProbeStatus {
                    configured: true,
                    online: false,
                    port: Some(port_num),
                    label,
                    latency_ms: None,
                },
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::models::{AppSourceKind, ServiceProbeConfig};
    use std::net::TcpListener;
    use tempfile::tempdir;

    #[test]
    fn reads_glarelay_dynamic_port_from_data_json() {
        let dir = tempdir().unwrap();
        let gr = dir.path().join("GlaRelay");
        fs::create_dir_all(&gr).unwrap();
        fs::write(gr.join("data.json"), r#"{"settings":{"bridgePort":34567}}"#).unwrap();
        assert_eq!(resolve_glarelay_bridge_port(dir.path(), Some(23456)), 34567);
    }

    #[test]
    fn probes_live_tcp_listener() {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let port = listener.local_addr().unwrap().port();
        let app = ManagedApp {
            id: "test".into(),
            name: "Test".into(),
            source_kind: AppSourceKind::Manual,
            repo_dir: None,
            build_dir: None,
            build_output_exe: None,
            deployed_exe: None,
            deployed_commit: None,
            custom_exe: None,
            build_command: None,
            launch_args: vec![],
            silent_args: vec![],
            working_dir: None,
            tray_resident: false,
            heng_doc_dir_name: None,
            source_icon_path: None,
            probe: ServiceProbeConfig {
                kind: ProbeKind::Tcp,
                host: "127.0.0.1".into(),
                port: Some(port),
                label: Some("测试端口".into()),
            },
            oss_app_id: None,
            hidden: false,
            order: 0,
        };
        let status = probe_app_service(&app, Path::new("."), true);
        assert!(status.configured);
        assert!(status.online);
        assert_eq!(status.port, Some(port));

        let stopped = probe_app_service(&app, Path::new("."), false);
        assert!(!stopped.online);
    }
}
