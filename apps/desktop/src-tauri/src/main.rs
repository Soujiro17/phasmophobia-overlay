#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use std::sync::Mutex;

use tauri::{
    Emitter, Manager, PhysicalPosition, PhysicalSize, WebviewUrl, WebviewWindow,
    WebviewWindowBuilder,
};

const INTERACTION_RESCUE_EVENT: &str = "overlay-interaction-rescue";
const INTERACTION_RESCUE_SHORTCUT: &str = "ctrl+shift+i";
const MAX_VIRTUAL_COORDINATE: f64 = 10_000_000.0;
const MAX_RECT_DIMENSION: f64 = 10_000_000.0;
const DPI_BASELINE: f64 = 96.0;

const PANEL_IDS: [&str; 4] = ["evidence", "timers", "bpm", "controls"];

#[derive(Default)]
struct InteractionRescueRegistration {
    failure: Mutex<Option<String>>,
    pressed: Mutex<bool>,
}

#[derive(Default)]
struct LayoutSnapshot(Mutex<Option<String>>);

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
enum PanelId {
    Evidence,
    Timers,
    Bpm,
    Controls,
}

impl PanelId {
    fn parse(value: &str) -> Result<Self, String> {
        match value {
            "evidence" => Ok(Self::Evidence),
            "timers" => Ok(Self::Timers),
            "bpm" => Ok(Self::Bpm),
            "controls" => Ok(Self::Controls),
            _ => Err(format!("unknown panel id: {value}")),
        }
    }

    fn id(self) -> &'static str {
        match self {
            Self::Evidence => "evidence",
            Self::Timers => "timers",
            Self::Bpm => "bpm",
            Self::Controls => "controls",
        }
    }

    fn label(self) -> String {
        format!("panel-{}", self.id())
    }
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
struct PhysicalRect {
    x: i32,
    y: i32,
    width: u32,
    height: u32,
}

/// Validate untrusted IPC geometry before it reaches a native window call.
/// Coordinates may be negative for monitors left/above the primary display.
fn validate_physical_rect(x: f64, y: f64, width: f64, height: f64) -> Result<PhysicalRect, String> {
    if !x.is_finite() || !y.is_finite() || !width.is_finite() || !height.is_finite() {
        return Err("panel bounds must contain finite numbers".to_owned());
    }
    if x.fract() != 0.0 || y.fract() != 0.0 || width.fract() != 0.0 || height.fract() != 0.0 {
        return Err("panel bounds must use integer physical coordinates".to_owned());
    }
    if !(-MAX_VIRTUAL_COORDINATE..=MAX_VIRTUAL_COORDINATE).contains(&x)
        || !(-MAX_VIRTUAL_COORDINATE..=MAX_VIRTUAL_COORDINATE).contains(&y)
    {
        return Err("panel coordinates are outside the virtual-screen range".to_owned());
    }
    if !(1.0..=MAX_RECT_DIMENSION).contains(&width) || !(1.0..=MAX_RECT_DIMENSION).contains(&height)
    {
        return Err("panel dimensions must be positive and bounded".to_owned());
    }
    Ok(PhysicalRect {
        x: x as i32,
        y: y as i32,
        width: width as u32,
        height: height as u32,
    })
}

fn panel_window<R: tauri::Runtime>(
    app: &tauri::AppHandle<R>,
    id: &str,
) -> Result<WebviewWindow<R>, String> {
    let panel = PanelId::parse(id)?;
    app.get_webview_window(&panel.label())
        .ok_or_else(|| format!("panel window is not created: {}", panel.id()))
}

fn set_physical_bounds<R: tauri::Runtime>(
    window: &WebviewWindow<R>,
    bounds: PhysicalRect,
) -> Result<(), String> {
    window
        .set_size(PhysicalSize::new(bounds.width, bounds.height))
        .map_err(|error| error.to_string())?;
    window
        .set_position(PhysicalPosition::new(bounds.x, bounds.y))
        .map_err(|error| error.to_string())
}

fn create_panel_window<R: tauri::Runtime>(
    app: &tauri::AppHandle<R>,
    id: PanelId,
    bounds: PhysicalRect,
) -> Result<(), String> {
    let label = id.label();
    if let Some(window) = app.get_webview_window(&label) {
        set_physical_bounds(&window, bounds)?;
        window
            .set_always_on_top(true)
            .map_err(|error| error.to_string())?;
        window
            .set_ignore_cursor_events(false)
            .map_err(|error| error.to_string())?;
        return Ok(());
    }

    // The physical rectangle is applied immediately after build and is the
    // source of truth used by the manager.
    let window = WebviewWindowBuilder::new(
        app,
        &label,
        WebviewUrl::App(format!("index.html?panel={}", id.id()).into()),
    )
    .title(format!("Phasmo Overlay — {}", id.id()))
    .inner_size(f64::from(bounds.width), f64::from(bounds.height))
    .position(f64::from(bounds.x), f64::from(bounds.y))
    .resizable(false)
    .decorations(false)
    .transparent(true)
    .always_on_top(true)
    .skip_taskbar(true)
    .shadow(false)
    .focused(false)
    .visible(false)
    .build()
    .map_err(|error| error.to_string())?;

    set_physical_bounds(&window, bounds)?;
    window
        .set_always_on_top(true)
        .map_err(|error| error.to_string())?;
    // Startup is always edit mode. Gameplay fans this out per visible panel.
    window
        .set_ignore_cursor_events(false)
        .map_err(|error| error.to_string())
}

fn monitor_json<R: tauri::Runtime>(app: &tauri::AppHandle<R>) -> Result<String, String> {
    let monitors = app
        .available_monitors()
        .map_err(|error| error.to_string())?;
    let values = monitors
        .iter()
        .enumerate()
        .map(|(index, monitor)| {
            let work_area = monitor.work_area();
            let dpi = monitor.scale_factor() * DPI_BASELINE;
            if !dpi.is_finite() || !(48.0..=768.0).contains(&dpi) {
                return Err("monitor DPI is outside the supported range".to_owned());
            }
            let id = monitor
                .name()
                .map(|name| name.replace('\\', "\\\\").replace('"', "\\\""))
                .unwrap_or_else(|| format!("monitor-{index}"));
            Ok(format!(
                r#"{{"id":"{id}","workArea":{{"x":{},"y":{},"width":{},"height":{}}},"dpi":{dpi}}}"#,
                work_area.position.x,
                work_area.position.y,
                work_area.size.width,
                work_area.size.height,
            ))
        })
        .collect::<Result<Vec<_>, _>>()?;
    Ok(format!("[{}]", values.join(",")))
}

fn default_monitor<R: tauri::Runtime>(
    app: &tauri::AppHandle<R>,
) -> Result<(i32, i32, u32, u32, f64), String> {
    let monitor = app
        .primary_monitor()
        .map_err(|error| error.to_string())?
        .or_else(|| {
            app.available_monitors()
                .ok()
                .and_then(|mut monitors| monitors.drain(..).next())
        })
        .ok_or_else(|| "no display monitor is available".to_owned())?;
    let area = monitor.work_area();
    Ok((
        area.position.x,
        area.position.y,
        area.size.width,
        area.size.height,
        monitor.scale_factor() * DPI_BASELINE,
    ))
}

fn scale(logical: f64, dpi: f64) -> u32 {
    (logical * dpi / DPI_BASELINE).round().max(1.0) as u32
}

fn default_panel_bounds<R: tauri::Runtime>(
    app: &tauri::AppHandle<R>,
    id: PanelId,
) -> Result<PhysicalRect, String> {
    let (left, top, area_width, area_height, dpi) = default_monitor(app)?;
    let inset = scale(24.0, dpi);
    let (logical_width, logical_height) = match id {
        PanelId::Evidence => (360.0, 420.0),
        PanelId::Timers => (300.0, 240.0),
        PanelId::Bpm => (280.0, 180.0),
        PanelId::Controls => (320.0, 160.0),
    };
    let width = scale(logical_width, dpi).min(area_width);
    let height = scale(logical_height, dpi).min(area_height);
    let right = left.saturating_add(area_width as i32);
    let bottom = top.saturating_add(area_height as i32);
    let raw_x = match id {
        PanelId::Evidence | PanelId::Bpm => left.saturating_add(inset as i32),
        PanelId::Timers | PanelId::Controls => right.saturating_sub(inset as i32 + width as i32),
    };
    let raw_y = match id {
        PanelId::Evidence | PanelId::Timers => top.saturating_add(inset as i32),
        PanelId::Bpm | PanelId::Controls => bottom.saturating_sub(inset as i32 + height as i32),
    };
    let x = raw_x.max(left).min(right.saturating_sub(width as i32));
    let y = raw_y.max(top).min(bottom.saturating_sub(height as i32));
    validate_physical_rect(x as f64, y as f64, width as f64, height as f64)
}

#[tauri::command]
fn panel_create<R: tauri::Runtime>(
    app: tauri::AppHandle<R>,
    id: String,
    x: f64,
    y: f64,
    width: f64,
    height: f64,
) -> Result<(), String> {
    let panel = PanelId::parse(&id)?;
    let bounds = validate_physical_rect(x, y, width, height)?;
    create_panel_window(&app, panel, bounds)
}

#[tauri::command]
fn panel_show<R: tauri::Runtime>(app: tauri::AppHandle<R>, id: String) -> Result<(), String> {
    panel_window(&app, &id)?
        .show()
        .map_err(|error| error.to_string())
}

#[tauri::command]
fn panel_hide<R: tauri::Runtime>(app: tauri::AppHandle<R>, id: String) -> Result<(), String> {
    panel_window(&app, &id)?
        .hide()
        .map_err(|error| error.to_string())
}

#[tauri::command]
fn panel_destroy<R: tauri::Runtime>(app: tauri::AppHandle<R>, id: String) -> Result<(), String> {
    panel_window(&app, &id)?
        .close()
        .map_err(|error| error.to_string())
}

#[tauri::command]
fn panel_set_bounds<R: tauri::Runtime>(
    app: tauri::AppHandle<R>,
    id: String,
    x: f64,
    y: f64,
    width: f64,
    height: f64,
) -> Result<(), String> {
    let bounds = validate_physical_rect(x, y, width, height)?;
    set_physical_bounds(&panel_window(&app, &id)?, bounds)
}

#[tauri::command]
fn panel_set_interactive<R: tauri::Runtime>(
    app: tauri::AppHandle<R>,
    id: String,
    interactive: bool,
) -> Result<(), String> {
    panel_window(&app, &id)?
        .set_ignore_cursor_events(!interactive)
        .map_err(|error| error.to_string())
}

#[tauri::command]
fn panel_set_always_on_top<R: tauri::Runtime>(
    app: tauri::AppHandle<R>,
    id: String,
    value: bool,
) -> Result<(), String> {
    panel_window(&app, &id)?
        .set_always_on_top(value)
        .map_err(|error| error.to_string())
}

#[tauri::command]
fn panel_focus<R: tauri::Runtime>(app: tauri::AppHandle<R>, id: String) -> Result<(), String> {
    panel_window(&app, &id)?
        .set_focus()
        .map_err(|error| error.to_string())
}

#[tauri::command]
fn panel_start_dragging<R: tauri::Runtime>(
    app: tauri::AppHandle<R>,
    id: String,
) -> Result<(), String> {
    panel_window(&app, &id)?
        .start_dragging()
        .map_err(|error| error.to_string())
}

#[tauri::command]
fn panel_get_monitors<R: tauri::Runtime>(
    app: tauri::AppHandle<R>,
) -> Result<tauri::ipc::Response, String> {
    Ok(tauri::ipc::Response::new(monitor_json(&app)?))
}

/// Validate the complete V2 shape at the IPC boundary. This intentionally
/// uses the JSON value already parsed by Tauri's invoke machinery, so malformed
/// numbers, extra keys, missing panel records, and invalid monitor metadata are
/// rejected before a snapshot is retained.
fn validate_layout_body(body: &tauri::ipc::InvokeBody) -> Result<String, String> {
    let value = match body {
        tauri::ipc::InvokeBody::Json(value) => value,
        tauri::ipc::InvokeBody::Raw(_) => {
            return Err("layout snapshot must be JSON".to_owned());
        }
    };
    let root = value
        .as_object()
        .ok_or_else(|| "layout snapshot must be a JSON object".to_owned())?;
    if root.len() != 3
        || !root.contains_key("schemaVersion")
        || !root.contains_key("monitor")
        || !root.contains_key("panels")
        || root.get("schemaVersion").and_then(|v| v.as_u64()) != Some(2)
    {
        return Err("layout snapshot must be strict schemaVersion 2".to_owned());
    }

    macro_rules! valid_rect {
        ($rect:expr, $name:expr) => {{
            let rect = $rect
                .as_object()
                .ok_or_else(|| format!("{} must be an object", $name))?;
            if rect.len() != 4
                || !rect.contains_key("x")
                || !rect.contains_key("y")
                || !rect.contains_key("width")
                || !rect.contains_key("height")
            {
                return Err(format!("{} must contain x, y, width, height", $name));
            }
            let x = rect.get("x").and_then(|v| v.as_i64());
            let y = rect.get("y").and_then(|v| v.as_i64());
            let width = rect.get("width").and_then(|v| v.as_u64());
            let height = rect.get("height").and_then(|v| v.as_u64());
            if x.is_none()
                || y.is_none()
                || width.is_none()
                || height.is_none()
                || !(-10_000_000..=10_000_000).contains(&x.unwrap())
                || !(-10_000_000..=10_000_000).contains(&y.unwrap())
                || !(1..=10_000_000).contains(&width.unwrap())
                || !(1..=10_000_000).contains(&height.unwrap())
            {
                return Err(format!("{} contains unsafe physical geometry", $name));
            }
        }};
    }

    let monitor = root
        .get("monitor")
        .and_then(|v| v.as_object())
        .ok_or_else(|| "layout monitor must be an object".to_owned())?;
    if monitor.len() != 3
        || !monitor.contains_key("id")
        || !monitor.contains_key("workArea")
        || !monitor.contains_key("dpi")
        || (!monitor["id"].is_null()
            && monitor["id"]
                .as_str()
                .map_or(true, |id| id.trim().is_empty()))
    {
        return Err("layout monitor has an invalid shape".to_owned());
    }
    valid_rect!(monitor["workArea"], "monitor workArea");
    let dpi = monitor["dpi"].as_f64();
    if dpi.is_none() || !dpi.unwrap().is_finite() || !(48.0..=768.0).contains(&dpi.unwrap()) {
        return Err("layout monitor DPI is invalid".to_owned());
    }

    let panels = root
        .get("panels")
        .and_then(|v| v.as_object())
        .ok_or_else(|| "layout panels must be an object".to_owned())?;
    if panels.len() != PANEL_IDS.len() {
        return Err("layout panels must contain exactly four records".to_owned());
    }
    for id in PANEL_IDS {
        let panel = panels
            .get(id)
            .and_then(|v| v.as_object())
            .ok_or_else(|| format!("layout panel {id} is missing"))?;
        if panel.len() != 6
            || panel.get("id").and_then(|v| v.as_str()) != Some(id)
            || panel.get("visible").and_then(|v| v.as_bool()).is_none()
            || panel.get("collapsed").and_then(|v| v.as_bool()).is_none()
            || panel.get("bounds").is_none()
            || panel.get("expandedBounds").is_none()
            || panel.get("zIndex").and_then(|v| v.as_u64()).is_none()
            || panel["zIndex"].as_u64().unwrap() > 1_000_000
        {
            return Err(format!("layout panel {id} has an invalid shape"));
        }
        valid_rect!(panel["bounds"], &format!("{id} bounds"));
        valid_rect!(panel["expandedBounds"], &format!("{id} expandedBounds"));
    }
    Ok(value.to_string())
}

#[tauri::command]
fn panel_layout_read(
    state: tauri::State<'_, LayoutSnapshot>,
) -> Result<tauri::ipc::Response, String> {
    let snapshot = state
        .0
        .lock()
        .map_err(|_| "layout snapshot unavailable".to_owned())?
        .clone()
        .unwrap_or_else(|| "null".to_owned());
    Ok(tauri::ipc::Response::new(snapshot))
}

#[tauri::command]
fn panel_layout_write(
    request: tauri::ipc::Request<'_>,
    state: tauri::State<'_, LayoutSnapshot>,
) -> Result<(), String> {
    let raw = validate_layout_body(request.body())?;
    *state
        .0
        .lock()
        .map_err(|_| "layout snapshot unavailable".to_owned())? = Some(raw);
    Ok(())
}

#[tauri::command]
fn panel_layout_reset(state: tauri::State<'_, LayoutSnapshot>) -> Result<(), String> {
    *state
        .0
        .lock()
        .map_err(|_| "layout snapshot unavailable".to_owned())? = None;
    Ok(())
}

fn register_interaction_rescue<R: tauri::Runtime>(app: &tauri::AppHandle<R>) {
    use tauri_plugin_global_shortcut::{GlobalShortcutExt, ShortcutState};

    let result =
        app.global_shortcut()
            .on_shortcut(INTERACTION_RESCUE_SHORTCUT, |app, _shortcut, event| {
                let state = app.state::<InteractionRescueRegistration>();
                match event.state {
                    ShortcutState::Released => {
                        if let Ok(mut pressed) = state.pressed.lock() {
                            *pressed = false;
                        }
                        return;
                    }
                    ShortcutState::Pressed => {
                        if let Ok(mut pressed) = state.pressed.lock() {
                            if *pressed {
                                return;
                            }
                            *pressed = true;
                        } else {
                            return;
                        }
                    }
                }

                let mut focus_label = None;
                for id in PANEL_IDS {
                    if let Some(window) = app.get_webview_window(&format!("panel-{id}")) {
                        if window.is_visible().unwrap_or(false) {
                            let _ = window.set_ignore_cursor_events(false);
                            if focus_label.is_none() {
                                focus_label = Some(format!("panel-{id}"));
                            }
                            if id == "controls" {
                                focus_label = Some("panel-controls".to_owned());
                            }
                        }
                    }
                }
                if let Some(label) = focus_label {
                    if let Some(window) = app.get_webview_window(&label) {
                        let _ = window.set_focus();
                    }
                }
                let _ = app.emit(INTERACTION_RESCUE_EVENT, ());
            });
    if let Err(error) = result {
        eprintln!(
            "Could not register interaction rescue shortcut {INTERACTION_RESCUE_SHORTCUT}: {error}"
        );
        if let Ok(mut failure) = app.state::<InteractionRescueRegistration>().failure.lock() {
            *failure = Some(error.to_string());
        }
    }
}

#[tauri::command]
fn overlay_get_interaction_rescue_status(
    state: tauri::State<'_, InteractionRescueRegistration>,
) -> Result<(), String> {
    let failure = state
        .failure
        .lock()
        .map_err(|_| "interaction rescue status unavailable".to_owned())?
        .clone();
    failure.map_or(Ok(()), Err)
}

#[cfg(feature = "test-harness")]
#[tauri::command]
fn test_harness_native_contract() -> tauri::ipc::Response {
    tauri::ipc::Response::new(
        r#"{"panelLabels":["panel-evidence","panel-timers","panel-bpm","panel-controls"],"mainVisible":false,"panelSettings":{"transparent":true,"decorations":false,"alwaysOnTop":true,"skipTaskbar":true,"shadow":false},"startupMode":"edit"}"#
            .to_owned(),
    )
}

fn main() {
    #[cfg(feature = "test-harness")]
    let builder = tauri::Builder::default().invoke_handler(tauri::generate_handler![
        panel_create,
        panel_show,
        panel_hide,
        panel_destroy,
        panel_set_bounds,
        panel_set_interactive,
        panel_set_always_on_top,
        panel_focus,
        panel_start_dragging,
        panel_get_monitors,
        panel_layout_read,
        panel_layout_write,
        panel_layout_reset,
        overlay_get_interaction_rescue_status,
        test_harness_native_contract,
    ]);

    #[cfg(not(feature = "test-harness"))]
    let builder = tauri::Builder::default().invoke_handler(tauri::generate_handler![
        panel_create,
        panel_show,
        panel_hide,
        panel_destroy,
        panel_set_bounds,
        panel_set_interactive,
        panel_set_always_on_top,
        panel_focus,
        panel_start_dragging,
        panel_get_monitors,
        panel_layout_read,
        panel_layout_write,
        panel_layout_reset,
        overlay_get_interaction_rescue_status,
    ]);

    builder
        .plugin(tauri_plugin_global_shortcut::Builder::new().build())
        .setup(|app| {
            app.manage(InteractionRescueRegistration::default());
            app.manage(LayoutSnapshot::default());

            // `main` is an IPC/controller webview only. It is never visible or
            // interactive and therefore cannot become a fifth hit surface.
            if let Some(controller) = app.get_webview_window("main") {
                let _ = controller.hide();
                let _ = controller.set_ignore_cursor_events(true);
            }

            for id in [
                PanelId::Evidence,
                PanelId::Timers,
                PanelId::Bpm,
                PanelId::Controls,
            ] {
                let bounds = default_panel_bounds(app.handle(), id)?;
                create_panel_window(app.handle(), id, bounds)?;
                if let Some(window) = app.get_webview_window(&id.label()) {
                    window.show().map_err(|error| error.to_string())?;
                }
            }
            register_interaction_rescue(app.handle());
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error while running Phasmo Overlay");
}

#[cfg(test)]
mod tests {
    use super::{validate_physical_rect, PanelId, PANEL_IDS};

    #[test]
    fn panel_registry_is_exactly_four_stable_ids() {
        assert_eq!(PANEL_IDS, ["evidence", "timers", "bpm", "controls"]);
        assert!(PanelId::parse("panel-evidence").is_err());
        assert_eq!(
            PanelId::parse("controls").unwrap().label(),
            "panel-controls"
        );
    }

    #[test]
    fn physical_rect_validation_rejects_unsafe_geometry_before_native_calls() {
        assert!(validate_physical_rect(0.0, 0.0, 1.0, 1.0).is_ok());
        assert!(validate_physical_rect(-1920.0, -1080.0, 300.0, 200.0).is_ok());
        assert!(validate_physical_rect(f64::NAN, 0.0, 100.0, 100.0).is_err());
        assert!(validate_physical_rect(0.5, 0.0, 100.0, 100.0).is_err());
        assert!(validate_physical_rect(0.0, 0.0, 0.0, 100.0).is_err());
        assert!(validate_physical_rect(0.0, 0.0, -1.0, 100.0).is_err());
        assert!(validate_physical_rect(10_000_001.0, 0.0, 100.0, 100.0).is_err());
    }
}
