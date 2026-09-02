#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use std::{collections::BTreeMap, fs, path::PathBuf, sync::Mutex};

use serde::{Deserialize, Serialize};
use tauri::{
    menu::{Menu, MenuItem, PredefinedMenuItem},
    tray::TrayIconBuilder,
    AppHandle, Emitter, Manager, PhysicalPosition, PhysicalSize, WebviewUrl,
};

const INTERACTION_RESCUE_EVENT: &str = "overlay-interaction-rescue";
const ALT_INTERACTION_EVENT: &str = "overlay-alt-interaction";
const RUNTIME_SHORTCUT_EVENT: &str = "overlay-runtime-shortcut";
const PANEL_WINDOW_STATE_EVENT: &str = "overlay-panel-state";
const INTERACTION_RESCUE_SHORTCUT: &str = "ctrl+shift+i";
const LAYOUT_FILE_NAME: &str = "layout-v2.json";
const LAYOUT_BACKUP_NAME: &str = "layout-v2.json.bak";
const LAYOUT_TEMP_NAME: &str = "layout-v2.json.tmp";
const LAYOUT_SCHEMA_VERSION: u32 = 4;
const MIN_VIRTUAL_COORDINATE: i64 = -10_000_000;
const MAX_VIRTUAL_COORDINATE: i64 = 10_000_000;
const MAX_RECT_DIMENSION: i64 = 10_000_000;
const PANEL_IDS: [&str; 7] = [
    "evidence",
    "timer-hunt",
    "timer-incense",
    "timer-cooldown",
    "bpm",
    "controls",
    "maps",
];
const MIN_VISIBLE_WIDTH: i32 = 48;
const MIN_VISIBLE_HEIGHT: i32 = 32;
const COLLAPSED_PANEL_LOGICAL_WIDTH: i32 = 320;
const COLLAPSED_PANEL_LOGICAL_HEIGHT: i32 = 64;
#[cfg(test)]
const STABLE_PANEL_COMMANDS: [&str; 19] = [
    "panel_create",
    "panel_show",
    "panel_hide",
    "panel_toggle_overlay",
    "panel_set_collapsed",
    "panel_destroy",
    "panel_set_bounds",
    "panel_resize_vertical",
    "panel_resize",
    "panel_set_interactive",
    "panel_set_mode",
    "panel_set_always_on_top",
    "panel_focus",
    "panel_start_dragging",
    "panel_get_monitors",
    "panel_layout_read",
    "panel_layout_write",
    "panel_layout_reset",
    "overlay_get_interaction_rescue_status",
];

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum PanelId {
    Evidence,
    TimerHunt,
    TimerIncense,
    TimerCooldown,
    Bpm,
    Controls,
    Maps,
}

impl PanelId {
    fn parse(value: &str) -> Result<Self, String> {
        match value {
            "evidence" => Ok(Self::Evidence),
            "timer-hunt" => Ok(Self::TimerHunt),
            "timer-incense" => Ok(Self::TimerIncense),
            "timer-cooldown" => Ok(Self::TimerCooldown),
            "bpm" => Ok(Self::Bpm),
            "controls" => Ok(Self::Controls),
            "maps" => Ok(Self::Maps),
            _ => Err(format!(
                "unknown panel id `{value}`; expected one of evidence, timer-hunt, timer-incense, timer-cooldown, bpm, controls, maps"
            )),
        }
    }

    const fn label(self) -> &'static str {
        match self {
            Self::Evidence => "panel-evidence",
            Self::TimerHunt => "panel-timer-hunt",
            Self::TimerIncense => "panel-timer-incense",
            Self::TimerCooldown => "panel-timer-cooldown",
            Self::Bpm => "panel-bpm",
            Self::Controls => "panel-controls",
            Self::Maps => "panel-maps",
        }
    }

    const fn as_str(self) -> &'static str {
        match self {
            Self::Evidence => "evidence",
            Self::TimerHunt => "timer-hunt",
            Self::TimerIncense => "timer-incense",
            Self::TimerCooldown => "timer-cooldown",
            Self::Bpm => "bpm",
            Self::Controls => "controls",
            Self::Maps => "maps",
        }
    }

    const fn all() -> [Self; 7] {
        [
            Self::Evidence,
            Self::TimerHunt,
            Self::TimerIncense,
            Self::TimerCooldown,
            Self::Bpm,
            Self::Controls,
            Self::Maps,
        ]
    }
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(deny_unknown_fields)]
#[serde(rename_all = "camelCase")]
struct PhysicalRect {
    x: i32,
    y: i32,
    width: i32,
    height: i32,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(deny_unknown_fields)]
#[serde(rename_all = "camelCase")]
struct LayoutMonitor {
    id: Option<String>,
    work_area: PhysicalRect,
    dpi: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(deny_unknown_fields)]
#[serde(rename_all = "camelCase")]
struct PanelLayout {
    id: String,
    visible: bool,
    collapsed: bool,
    bounds: PhysicalRect,
    expanded_bounds: PhysicalRect,
    z_index: i32,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(deny_unknown_fields)]
#[serde(rename_all = "camelCase")]
struct LayoutDocumentV2 {
    schema_version: u32,
    monitor: LayoutMonitor,
    panels: BTreeMap<String, PanelLayout>,
}

#[derive(Default)]
struct InteractionRescueRegistration {
    failure: Mutex<Option<String>>,
    delivery_failure: Mutex<Option<String>>,
    pressed: Mutex<bool>,
    runtime_pressed: Mutex<BTreeMap<String, bool>>,
}

/// Serializes native window creation/destruction and layout persistence used by
/// concurrent panel renderers. Each renderer initializes the shared seven-window
/// surface, so two first mounts must not both observe a missing label and race
/// WebviewWindowBuilder or overwrite a final drag with a stale layout write.
#[derive(Default)]
struct PanelWindowLifecycle {
    create_lock: Mutex<()>,
    layout_lock: Mutex<()>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct PanelRuntimeSnapshot {
    bounds: PhysicalRect,
    visible: bool,
    collapsed: bool,
    always_on_top: bool,
    #[serde(skip)]
    interactive: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct PanelWindowStateSnapshot {
    mode: String,
    layout: Option<LayoutDocumentV2>,
    panels: BTreeMap<String, PanelRuntimeSnapshot>,
}

struct PanelWindowStateData {
    mode: String,
    layout: Option<LayoutDocumentV2>,
    panels: BTreeMap<String, PanelRuntimeSnapshot>,
}

struct PanelWindowState {
    data: Mutex<PanelWindowStateData>,
}

fn default_panel_runtime() -> PanelRuntimeSnapshot {
    PanelRuntimeSnapshot {
        bounds: PhysicalRect {
            x: 0,
            y: 0,
            width: 1,
            height: 1,
        },
        visible: false,
        collapsed: false,
        always_on_top: true,
        interactive: true,
    }
}

impl Default for PanelWindowState {
    fn default() -> Self {
        Self {
            data: Mutex::new(PanelWindowStateData {
                mode: "edit".to_owned(),
                layout: None,
                panels: BTreeMap::new(),
            }),
        }
    }
}

fn validate_rect(rect: PhysicalRect, context: &str) -> Result<PhysicalRect, String> {
    let x = i64::from(rect.x);
    let y = i64::from(rect.y);
    let width = i64::from(rect.width);
    let height = i64::from(rect.height);
    if width <= 0 || height <= 0 || width > MAX_RECT_DIMENSION || height > MAX_RECT_DIMENSION {
        return Err(format!(
            "{context} width and height must be positive and no greater than {MAX_RECT_DIMENSION}"
        ));
    }
    if x < MIN_VIRTUAL_COORDINATE
        || y < MIN_VIRTUAL_COORDINATE
        || x + width > MAX_VIRTUAL_COORDINATE
        || y + height > MAX_VIRTUAL_COORDINATE
    {
        return Err(format!(
            "{context} must stay within the bounded virtual screen ({MIN_VIRTUAL_COORDINATE}..{MAX_VIRTUAL_COORDINATE})"
        ));
    }
    Ok(rect)
}

fn validate_monitor(monitor: &LayoutMonitor, context: &str) -> Result<(), String> {
    if monitor.id.as_deref().is_some_and(|id| id.trim().is_empty()) {
        return Err(format!("{context} monitor ID must not be empty"));
    }
    validate_rect(monitor.work_area, context)?;
    if !monitor.dpi.is_finite() || !(48.0..=768.0).contains(&monitor.dpi) {
        return Err(format!(
            "{context} DPI must be finite and between 48 and 768"
        ));
    }
    Ok(())
}

fn panel_state_snapshot(state: &PanelWindowState) -> Result<PanelWindowStateSnapshot, String> {
    let data = state
        .data
        .lock()
        .map_err(|_| "panel state is unavailable".to_owned())?;
    let PanelWindowStateData {
        mode,
        layout,
        panels,
    } = &*data;
    Ok(PanelWindowStateSnapshot {
        mode: mode.clone(),
        layout: layout.clone(),
        panels: panels.clone(),
    })
}

fn emit_panel_state<R: tauri::Runtime>(
    app: &AppHandle<R>,
    state: &PanelWindowState,
) -> Result<(), String> {
    let snapshot = panel_state_snapshot(state)?;
    app.emit(PANEL_WINDOW_STATE_EVENT, snapshot)
        .map_err(|error| format!("cannot synchronize panel state: {error}"))
}

fn update_panel_state<F>(state: &PanelWindowState, id: PanelId, update: F) -> Result<(), String>
where
    F: FnOnce(&mut PanelRuntimeSnapshot),
{
    let mut data = state
        .data
        .lock()
        .map_err(|_| "panel state is unavailable".to_owned())?;
    let panel = data
        .panels
        .entry(id.as_str().to_owned())
        .or_insert_with(default_panel_runtime);
    update(panel);
    Ok(())
}

fn update_panel_and_layout<F>(
    state: &PanelWindowState,
    id: PanelId,
    update: F,
) -> Result<(), String>
where
    F: FnOnce(&mut PanelRuntimeSnapshot, Option<&mut PanelLayout>),
{
    let mut data = state
        .data
        .lock()
        .map_err(|_| "panel state is unavailable".to_owned())?;
    let PanelWindowStateData { layout, panels, .. } = &mut *data;
    let panel = panels
        .entry(id.as_str().to_owned())
        .or_insert_with(default_panel_runtime);
    let layout_panel = layout
        .as_mut()
        .and_then(|document| document.panels.get_mut(id.as_str()));
    update(panel, layout_panel);
    Ok(())
}

fn recompute_mode(state: &PanelWindowState) -> Result<(), String> {
    let mut data = state
        .data
        .lock()
        .map_err(|_| "panel state is unavailable".to_owned())?;
    let visible = data.panels.values().filter(|panel| panel.visible);
    let mut any_visible = false;
    let mut all_interactive = true;
    let mut all_click_through = true;
    for panel in visible {
        any_visible = true;
        all_interactive &= panel.interactive;
        all_click_through &= !panel.interactive;
    }
    if any_visible && (all_interactive || all_click_through) {
        data.mode = if all_interactive {
            "edit".to_owned()
        } else {
            "gameplay".to_owned()
        };
    }
    Ok(())
}

fn interactive_for_mode(id: PanelId, mode: &str) -> Result<bool, String> {
    match mode {
        "edit" => Ok(true),
        // Controls remains a real interactive window so the user can leave
        // gameplay mode without relying on a second rescue mechanism.
        "gameplay" => Ok(id == PanelId::Controls),
        _ => Err(format!("unsupported overlay mode: {mode}")),
    }
}

fn sync_layout_state(state: &PanelWindowState, document: LayoutDocumentV2) -> Result<(), String> {
    let mut data = state
        .data
        .lock()
        .map_err(|_| "panel state is unavailable".to_owned())?;
    data.layout = Some(document.clone());
    for id in PANEL_IDS {
        if let Some(panel) = document.panels.get(id) {
            let runtime =
                data.panels
                    .entry(id.to_owned())
                    .or_insert_with(|| PanelRuntimeSnapshot {
                        bounds: panel.bounds,
                        visible: panel.visible,
                        collapsed: panel.collapsed,
                        always_on_top: true,
                        interactive: true,
                    });
            runtime.bounds = panel.bounds;
            runtime.visible = panel.visible;
            runtime.collapsed = panel.collapsed;
        }
    }
    Ok(())
}

fn restore_panel_recovery_state(
    state: &PanelWindowState,
    id: PanelId,
    previous_layout: Option<&LayoutDocumentV2>,
    visible: bool,
    interactive: bool,
    always_on_top: bool,
) -> Result<(), String> {
    if let Some(previous_layout) = previous_layout {
        sync_layout_state(state, previous_layout.clone())?;
    }
    update_panel_and_layout(state, id, |runtime, layout| {
        runtime.visible = visible;
        runtime.interactive = interactive;
        runtime.always_on_top = always_on_top;
        if let Some(panel) = layout {
            panel.visible = visible;
        }
    })
}

fn state_layout(state: &PanelWindowState) -> Result<Option<LayoutDocumentV2>, String> {
    state
        .data
        .lock()
        .map(|data| data.layout.clone())
        .map_err(|_| "panel state is unavailable".to_owned())
}

fn validate_layout(document: LayoutDocumentV2) -> Result<LayoutDocumentV2, String> {
    if document.schema_version != LAYOUT_SCHEMA_VERSION {
        return Err(format!(
            "unsupported panel layout schema {}; expected {LAYOUT_SCHEMA_VERSION}",
            document.schema_version
        ));
    }
    validate_monitor(&document.monitor, "layout monitor")?;
    if document.panels.len() != PANEL_IDS.len() {
        return Err("panel layout must contain exactly the seven supported panels".into());
    }
    for id in PANEL_IDS {
        let panel = document
            .panels
            .get(id)
            .ok_or_else(|| format!("panel layout is missing `{id}`"))?;
        if panel.id != id {
            return Err(format!(
                "panel record `{id}` has mismatched id `{}`",
                panel.id
            ));
        }
        validate_rect(panel.bounds, &format!("{id} bounds"))?;
        validate_rect(panel.expanded_bounds, &format!("{id} expanded bounds"))?;
        if panel.z_index < 0 || panel.z_index > 1_000_000 {
            return Err(format!("{id} zIndex must be between 0 and 1000000"));
        }
    }
    Ok(document)
}

fn layout_path<R: tauri::Runtime>(app: &AppHandle<R>, name: &str) -> Result<PathBuf, String> {
    let directory = app
        .path()
        .app_data_dir()
        .map_err(|error| format!("cannot resolve app data directory: {error}"))?;
    fs::create_dir_all(&directory)
        .map_err(|error| format!("cannot create app data directory: {error}"))?;
    Ok(directory.join(name))
}

fn current_monitors<R: tauri::Runtime>(app: &AppHandle<R>) -> Result<Vec<LayoutMonitor>, String> {
    let monitors = app
        .available_monitors()
        .map_err(|error| format!("cannot enumerate monitors: {error}"))?;
    let mut contexts = monitors
        .into_iter()
        .map(|monitor| {
            let work_area = monitor.work_area();
            Ok(LayoutMonitor {
                id: monitor
                    .name()
                    .filter(|name| !name.trim().is_empty())
                    .cloned()
                    .or_else(|| {
                        Some(format!(
                            "monitor-{}-{}",
                            monitor.position().x,
                            monitor.position().y
                        ))
                    }),
                work_area: PhysicalRect {
                    x: work_area.position.x,
                    y: work_area.position.y,
                    width: i32::try_from(work_area.size.width)
                        .map_err(|_| "monitor work area width is too large".to_owned())?,
                    height: i32::try_from(work_area.size.height)
                        .map_err(|_| "monitor work area height is too large".to_owned())?,
                },
                dpi: monitor.scale_factor() * 96.0,
            })
        })
        .collect::<Result<Vec<_>, String>>()?;
    for monitor in &contexts {
        validate_monitor(monitor, "native monitor")?;
    }
    if contexts.is_empty() {
        return Err("no display monitor is available for panel windows".into());
    }
    // `available_monitors` does not promise ordering. Put the primary display
    // first so the renderer's current-monitor fallback is deterministic and
    // reset/default layout always targets the primary work area.
    if let Some(primary) = app
        .primary_monitor()
        .map_err(|error| format!("cannot resolve primary monitor: {error}"))?
    {
        let primary_position = primary.position();
        contexts.sort_by_key(|monitor| {
            (
                if monitor.work_area.x == primary_position.x
                    && monitor.work_area.y == primary_position.y
                {
                    0
                } else {
                    1
                },
                monitor.work_area.x,
                monitor.work_area.y,
            )
        });
    }
    Ok(contexts)
}

fn scale_logical(value: i32, dpi: f64) -> i32 {
    ((f64::from(value) * dpi) / 96.0).round() as i32
}

/// Keep the native fallback in lockstep with the domain default layout. This
/// is intentionally small and dependency-free because it runs before any
/// renderer lifecycle effect is guaranteed to have mounted.
fn clamp_rect(rect: PhysicalRect, work_area: PhysicalRect) -> PhysicalRect {
    let width = rect.width.min(work_area.width);
    let height = rect.height.min(work_area.height);
    let min_visible_width = MIN_VISIBLE_WIDTH.min(width).min(work_area.width);
    let min_visible_height = MIN_VISIBLE_HEIGHT.min(height).min(work_area.height);
    let min_x = work_area.x - width + min_visible_width;
    let max_x = work_area.x + work_area.width - min_visible_width;
    let min_y = work_area.y - height + min_visible_height;
    let max_y = work_area.y + work_area.height - min_visible_height;
    PhysicalRect {
        x: rect.x.clamp(min_x, max_x),
        y: rect.y.clamp(min_y, max_y),
        width,
        height,
    }
}

fn monitor_for_rect<'a>(
    rect: PhysicalRect,
    monitors: &'a [LayoutMonitor],
) -> Option<&'a LayoutMonitor> {
    monitors
        .iter()
        .filter_map(|monitor| {
            let right = (rect.x as i64 + rect.width as i64)
                .min(monitor.work_area.x as i64 + monitor.work_area.width as i64);
            let bottom = (rect.y as i64 + rect.height as i64)
                .min(monitor.work_area.y as i64 + monitor.work_area.height as i64);
            let left = (rect.x as i64).max(monitor.work_area.x as i64);
            let top = (rect.y as i64).max(monitor.work_area.y as i64);
            let width = right - left;
            let height = bottom - top;
            (width >= i64::from(MIN_VISIBLE_WIDTH) && height >= i64::from(MIN_VISIBLE_HEIGHT))
                .then_some((monitor, width * height))
        })
        .max_by_key(|(_, area)| *area)
        .map(|(monitor, _)| monitor)
}

fn vertical_resize_rect(
    rect: PhysicalRect,
    id: PanelId,
    monitor: &LayoutMonitor,
) -> Result<PhysicalRect, String> {
    validate_rect(rect, "vertical panel resize")?;
    let minimum_height = match id {
        PanelId::Evidence => 0,
        PanelId::TimerHunt | PanelId::TimerIncense | PanelId::TimerCooldown => 240,
        PanelId::Bpm => 360,
        PanelId::Controls => 160,
        PanelId::Maps => 360,
    };
    let height = rect
        .height
        .max(scale_logical(minimum_height, monitor.dpi))
        .min((monitor.work_area.height - scale_logical(24, monitor.dpi) * 2).max(1));
    let inset = scale_logical(24, monitor.dpi);
    let min_y = monitor.work_area.y + inset;
    let max_y = (monitor.work_area.y + monitor.work_area.height - inset - height).max(min_y);
    Ok(PhysicalRect {
        y: rect.y.clamp(min_y, max_y),
        height,
        ..rect
    })
}

fn panel_resize_rect(
    rect: PhysicalRect,
    id: PanelId,
    monitor: &LayoutMonitor,
) -> Result<PhysicalRect, String> {
    validate_rect(rect, "panel resize")?;
    let (minimum_width, minimum_height) = match id {
        PanelId::Evidence => (0, 0),
        PanelId::TimerHunt | PanelId::TimerIncense | PanelId::TimerCooldown => (300, 240),
        PanelId::Bpm => (500, 360),
        PanelId::Controls => (320, 160),
        PanelId::Maps => (480, 360),
    };
    let inset = scale_logical(24, monitor.dpi);
    let max_width = (i64::from(monitor.work_area.x) + i64::from(monitor.work_area.width)
        - i64::from(inset)
        - i64::from(rect.x))
    .clamp(1, i64::from(i32::MAX)) as i32;
    let max_height = (i64::from(monitor.work_area.y) + i64::from(monitor.work_area.height)
        - i64::from(inset)
        - i64::from(rect.y))
    .clamp(1, i64::from(i32::MAX)) as i32;
    let constrained_width = rect
        .width
        .max(scale_logical(minimum_width, monitor.dpi))
        .min(max_width);
    let constrained_height = rect
        .height
        .max(scale_logical(minimum_height, monitor.dpi))
        .min(max_height);
    Ok(PhysicalRect {
        // Resizing from the bottom-right handle keeps the top-left anchor
        // fixed. Avoid moving the same WebView while its resize invoke is
        // still active; only the dimensions need to be capped at the edge.
        x: rect.x,
        y: rect.y,
        width: constrained_width,
        height: constrained_height,
    })
}

fn fit_minimum_rect(rect: PhysicalRect, id: PanelId, monitor: &LayoutMonitor) -> PhysicalRect {
    let (minimum_width, minimum_height) = match id {
        PanelId::Evidence => (0, 0),
        PanelId::TimerHunt | PanelId::TimerIncense | PanelId::TimerCooldown => (300, 240),
        PanelId::Bpm => (500, 360),
        PanelId::Controls => (320, 160),
        PanelId::Maps => (480, 360),
    };
    let width = rect
        .width
        .max(scale_logical(minimum_width, monitor.dpi))
        .min(monitor.work_area.width);
    let height = rect
        .height
        .max(scale_logical(minimum_height, monitor.dpi))
        .min((monitor.work_area.height - scale_logical(24, monitor.dpi) * 2).max(1));
    let clamped = clamp_rect(
        PhysicalRect {
            width,
            height,
            ..rect
        },
        monitor.work_area,
    );
    let inset = scale_logical(24, monitor.dpi);
    let min_y = monitor.work_area.y + inset;
    let max_y = (monitor.work_area.y + monitor.work_area.height - inset - height).max(min_y);
    PhysicalRect {
        y: clamped.y.clamp(min_y, max_y),
        ..clamped
    }
}

fn default_panel_rect(id: PanelId, monitor: &LayoutMonitor) -> PhysicalRect {
    let (logical_width, logical_height) = match id {
        PanelId::Evidence => (1600, 820),
        PanelId::TimerHunt | PanelId::TimerIncense | PanelId::TimerCooldown => (300, 240),
        PanelId::Bpm => (500, 360),
        PanelId::Controls => (320, 160),
        PanelId::Maps => (1000, 720),
    };
    let width = scale_logical(logical_width, monitor.dpi).min(monitor.work_area.width);
    let inset = scale_logical(24, monitor.dpi);
    let height = scale_logical(logical_height, monitor.dpi)
        .min((monitor.work_area.height - inset * 2).max(1));
    let right = monitor.work_area.x + monitor.work_area.width;
    let bottom = monitor.work_area.y + monitor.work_area.height;
    let timer_index = match id {
        PanelId::TimerHunt => Some(0),
        PanelId::TimerIncense => Some(1),
        PanelId::TimerCooldown => Some(2),
        _ => None,
    };
    let timer_gap = scale_logical(10, monitor.dpi);
    let timer_total_width = timer_index.map(|_| width * 3 + timer_gap * 2).unwrap_or(0);
    let raw = PhysicalRect {
        x: if let Some(index) = timer_index {
            monitor.work_area.x
                + (monitor.work_area.width - timer_total_width) / 2
                + index * (width + timer_gap)
        } else if matches!(id, PanelId::Evidence | PanelId::Bpm) {
            monitor.work_area.x + inset
        } else {
            right - inset - width
        },
        y: if matches!(
            id,
            PanelId::Evidence | PanelId::TimerHunt | PanelId::TimerIncense | PanelId::TimerCooldown
        ) {
            monitor.work_area.y + inset
        } else {
            bottom - inset - height
        },
        width,
        height,
    };
    fit_minimum_rect(clamp_rect(raw, monitor.work_area), id, monitor)
}

fn native_default_layout(monitor: &LayoutMonitor) -> LayoutDocumentV2 {
    let panels = PanelId::all()
        .into_iter()
        .enumerate()
        .map(|(index, id)| {
            let bounds = default_panel_rect(id, monitor);
            (
                id.as_str().to_owned(),
                PanelLayout {
                    id: id.as_str().to_owned(),
                    visible: true,
                    collapsed: false,
                    bounds,
                    expanded_bounds: bounds,
                    z_index: index as i32,
                },
            )
        })
        .collect();
    LayoutDocumentV2 {
        schema_version: LAYOUT_SCHEMA_VERSION,
        monitor: monitor.clone(),
        panels,
    }
}

fn normalize_bootstrap_layout(
    document: LayoutDocumentV2,
    monitor: &LayoutMonitor,
    monitors: &[LayoutMonitor],
) -> LayoutDocumentV2 {
    let defaults = native_default_layout(monitor);
    let panels = PanelId::all()
        .into_iter()
        .map(|id| {
            let panel = &document.panels[id.as_str()];
            let bounds_monitor = monitor_for_rect(panel.bounds, monitors);
            let expanded_monitor = monitor_for_rect(panel.expanded_bounds, monitors);
            let normalized = if bounds_monitor.is_none() || expanded_monitor.is_none() {
                let default_bounds = defaults.panels[id.as_str()].bounds;
                PanelLayout {
                    bounds: default_bounds,
                    expanded_bounds: default_bounds,
                    ..panel.clone()
                }
            } else {
                let bounds_monitor = bounds_monitor.unwrap_or(monitor);
                let expanded_monitor = expanded_monitor.unwrap_or(monitor);
                let bounds = if panel.collapsed {
                    clamp_rect(
                        PhysicalRect {
                            width: panel
                                .bounds
                                .width
                                .min(scale_logical(
                                    COLLAPSED_PANEL_LOGICAL_WIDTH,
                                    bounds_monitor.dpi,
                                ))
                                .min(bounds_monitor.work_area.width)
                                .max(MIN_VISIBLE_WIDTH.min(bounds_monitor.work_area.width)),
                            height: panel.bounds.height.max(scale_logical(
                                COLLAPSED_PANEL_LOGICAL_HEIGHT,
                                bounds_monitor.dpi,
                            )),
                            ..panel.bounds
                        },
                        bounds_monitor.work_area,
                    )
                } else {
                    fit_minimum_rect(
                        clamp_rect(panel.bounds, bounds_monitor.work_area),
                        id,
                        bounds_monitor,
                    )
                };
                let expanded_bounds = fit_minimum_rect(
                    clamp_rect(panel.expanded_bounds, expanded_monitor.work_area),
                    id,
                    expanded_monitor,
                );
                PanelLayout {
                    bounds,
                    expanded_bounds,
                    ..panel.clone()
                }
            };
            (id.as_str().to_owned(), normalized)
        })
        .collect();
    LayoutDocumentV2 {
        schema_version: LAYOUT_SCHEMA_VERSION,
        monitor: monitor.clone(),
        panels,
    }
}

fn migrate_previous_layout(bytes: &[u8], monitor: &LayoutMonitor) -> Option<LayoutDocumentV2> {
    let value: serde_json::Value = serde_json::from_slice(bytes).ok()?;
    if value.get("schemaVersion")?.as_u64()? != 3 {
        return None;
    }
    let panels = value.get("panels")?.as_object()?;
    let previous_panel_ids = [
        "evidence",
        "timer-hunt",
        "timer-incense",
        "timer-cooldown",
        "bpm",
        "controls",
    ];
    if panels.len() != previous_panel_ids.len() {
        return None;
    }

    let mut migrated = native_default_layout(monitor);
    for id in previous_panel_ids {
        let panel: PanelLayout = serde_json::from_value(panels.get(id)?.clone()).ok()?;
        if panel.id != id {
            return None;
        }
        migrated.panels.insert(id.to_owned(), panel);
    }
    Some(migrated)
}

/// Resolve persisted data without relying on a renderer. Invalid or absent
/// data intentionally recovers to the same safe, visible seven-panel default.
fn resolve_bootstrap_layout(
    bytes: Option<&[u8]>,
    monitor: &LayoutMonitor,
    monitors: &[LayoutMonitor],
) -> (LayoutDocumentV2, bool) {
    let Some(bytes) = bytes else {
        return (native_default_layout(monitor), true);
    };
    let Some(document) = serde_json::from_slice::<LayoutDocumentV2>(bytes)
        .ok()
        .and_then(|document| validate_layout(document).ok())
    else {
        if let Some(previous) = migrate_previous_layout(bytes, monitor) {
            let normalized = normalize_bootstrap_layout(previous, monitor, monitors);
            return (normalized, true);
        }
        return (native_default_layout(monitor), true);
    };
    let normalized = normalize_bootstrap_layout(document.clone(), monitor, monitors);
    let changed = normalized != document;
    (normalized, changed)
}

fn panel_window<R: tauri::Runtime>(
    app: &AppHandle<R>,
    id: PanelId,
) -> Result<tauri::WebviewWindow<R>, String> {
    app.get_webview_window(id.label())
        .ok_or_else(|| format!("{} window is not available; create it first", id.as_str()))
}

fn panel_id_from_label(label: &str) -> Option<PanelId> {
    PanelId::all().into_iter().find(|id| id.label() == label)
}

fn handle_panel_moved<R: tauri::Runtime>(
    window: &tauri::Window<R>,
    position: PhysicalPosition<i32>,
) {
    let Some(id) = panel_id_from_label(window.label()) else {
        return;
    };
    let app = window.app_handle();
    let state = app.state::<PanelWindowState>();
    let lifecycle = app.state::<PanelWindowLifecycle>();
    let Ok(_layout_guard) = lifecycle.layout_lock.lock() else {
        eprintln!(
            "Panel layout persistence is unavailable while moving {}",
            id.as_str()
        );
        return;
    };
    let (previous, updated) = {
        let Ok(data) = state.data.lock() else {
            eprintln!("Panel state is unavailable while moving {}", id.as_str());
            return;
        };
        let Some(document) = data.layout.as_ref() else {
            return;
        };
        let previous = document.clone();
        let mut updated = previous.clone();
        apply_moved_position(&mut updated, id, position);
        raise_panel_z_index(&mut updated, id);
        (previous, updated)
    };
    if let Err(error) = write_layout_document(app, &updated) {
        eprintln!(
            "Could not persist final {} panel bounds: {error}",
            id.as_str()
        );
        return;
    }
    if let Err(error) = apply_panel_z_order(app, &updated) {
        eprintln!(
            "Could not apply final {} panel z-order: {error}",
            id.as_str()
        );
        let _ = write_layout_document(app, &previous);
        let _ = apply_panel_z_order(app, &previous);
        return;
    }
    if let Err(error) = sync_layout_state(&state, updated) {
        eprintln!(
            "Could not synchronize final {} panel bounds: {error}",
            id.as_str()
        );
        return;
    }
    if let Err(error) = emit_panel_state(app, &state) {
        eprintln!("Could not emit final {} panel bounds: {error}", id.as_str());
    }
}

fn handle_panel_focused<R: tauri::Runtime>(window: &tauri::Window<R>) {
    let Some(id) = panel_id_from_label(window.label()) else {
        return;
    };
    let app = window.app_handle();
    let state = app.state::<PanelWindowState>();
    let lifecycle = app.state::<PanelWindowLifecycle>();
    let Ok(_layout_guard) = lifecycle.layout_lock.lock() else {
        eprintln!(
            "Panel layout persistence is unavailable while focusing {}",
            id.as_str()
        );
        return;
    };
    let (previous, updated) = {
        let Ok(data) = state.data.lock() else {
            eprintln!("Panel state is unavailable while focusing {}", id.as_str());
            return;
        };
        let Some(document) = data.layout.as_ref() else {
            return;
        };
        let previous = document.clone();
        let mut updated = previous.clone();
        raise_panel_z_index(&mut updated, id);
        if updated.panels.get(id.as_str()).map(|panel| panel.z_index)
            == previous.panels.get(id.as_str()).map(|panel| panel.z_index)
        {
            return;
        }
        (previous, updated)
    };
    if let Err(error) = write_layout_document(app, &updated) {
        eprintln!("Could not persist focused {} panel: {error}", id.as_str());
        return;
    }
    if let Err(error) = apply_panel_z_order(app, &updated) {
        eprintln!(
            "Could not apply focused {} panel z-order: {error}",
            id.as_str()
        );
        let _ = write_layout_document(app, &previous);
        let _ = apply_panel_z_order(app, &previous);
        return;
    }
    if let Err(error) = sync_layout_state(&state, updated) {
        eprintln!(
            "Could not synchronize focused {} panel: {error}",
            id.as_str()
        );
        return;
    }
    if let Err(error) = emit_panel_state(app, &state) {
        eprintln!(
            "Could not emit focused {} panel state: {error}",
            id.as_str()
        );
    }
}

fn apply_moved_position(
    document: &mut LayoutDocumentV2,
    id: PanelId,
    position: PhysicalPosition<i32>,
) -> LayoutDocumentV2 {
    if let Some(panel) = document.panels.get_mut(id.as_str()) {
        let dx = position.x - panel.bounds.x;
        let dy = position.y - panel.bounds.y;
        panel.bounds.x = position.x;
        panel.bounds.y = position.y;
        if panel.collapsed {
            panel.expanded_bounds.x += dx;
            panel.expanded_bounds.y += dy;
        } else {
            panel.expanded_bounds.x = position.x;
            panel.expanded_bounds.y = position.y;
        }
    }
    document.clone()
}

/// Raise a panel above the current maximum using a stable, bounded integer.
/// Normal layouts stay sparse and preserve the relative order of every other
/// panel. Once the bound is reached, compact the order deterministically before
/// putting the requested panel last.
fn raise_panel_z_index(document: &mut LayoutDocumentV2, id: PanelId) {
    const MAX_Z_INDEX: i32 = 1_000_000;
    let maximum = document
        .panels
        .values()
        .map(|panel| panel.z_index)
        .max()
        .unwrap_or(0);
    if document
        .panels
        .get(id.as_str())
        .is_some_and(|panel| panel.z_index == maximum)
    {
        return;
    }
    if maximum < MAX_Z_INDEX {
        if let Some(panel) = document.panels.get_mut(id.as_str()) {
            panel.z_index = maximum + 1;
        }
        return;
    }

    let mut ordered = PanelId::all();
    ordered.sort_by_key(|panel_id| {
        document
            .panels
            .get(panel_id.as_str())
            .map(|panel| panel.z_index)
            .unwrap_or(0)
    });
    for (index, panel_id) in ordered
        .into_iter()
        .filter(|panel_id| *panel_id != id)
        .enumerate()
    {
        if let Some(panel) = document.panels.get_mut(panel_id.as_str()) {
            panel.z_index = index as i32;
        }
    }
    if let Some(panel) = document.panels.get_mut(id.as_str()) {
        panel.z_index = (PANEL_IDS.len() - 1) as i32;
    }
}

/// Apply the authoritative order to the native windows. Tauri exposes the
/// cross-platform topmost primitive rather than a portable insert-after API;
/// applying windows in ascending zIndex leaves the highest panel foremost while
/// keeping every visible panel above the game.
fn apply_panel_z_order<R: tauri::Runtime>(
    app: &AppHandle<R>,
    document: &LayoutDocumentV2,
) -> Result<(), String> {
    let mut ordered = PanelId::all();
    ordered.sort_by_key(|panel_id| {
        document
            .panels
            .get(panel_id.as_str())
            .map(|panel| panel.z_index)
            .unwrap_or(0)
    });
    for id in ordered {
        let Some(panel) = document.panels.get(id.as_str()) else {
            continue;
        };
        if !panel.visible {
            continue;
        }
        if let Some(window) = app.get_webview_window(id.label()) {
            window
                .set_always_on_top(true)
                .map_err(|error| format!("cannot apply {} panel z-order: {error}", id.as_str()))?;
        }
    }
    Ok(())
}

fn apply_bounds<R: tauri::Runtime>(
    window: &tauri::WebviewWindow<R>,
    rect: PhysicalRect,
) -> Result<(), String> {
    validate_rect(rect, "panel bounds")?;
    window
        .set_position(PhysicalPosition::new(rect.x, rect.y))
        .map_err(|error| format!("cannot set panel position: {error}"))?;
    window
        .set_size(PhysicalSize::new(
            u32::try_from(rect.width).map_err(|_| "panel width is out of range".to_owned())?,
            u32::try_from(rect.height).map_err(|_| "panel height is out of range".to_owned())?,
        ))
        .map_err(|error| format!("cannot set panel size: {error}"))
}

fn apply_resize_bounds<R: tauri::Runtime>(
    window: &tauri::WebviewWindow<R>,
    rect: PhysicalRect,
) -> Result<(), String> {
    validate_rect(rect, "vertical panel bounds")?;
    let width = u32::try_from(rect.width).map_err(|_| "panel width is out of range".to_owned())?;
    let height =
        u32::try_from(rect.height).map_err(|_| "panel height is out of range".to_owned())?;
    let target = window.clone();
    std::thread::Builder::new()
        .name("panel-resize".to_owned())
        .spawn(move || {
            if let Err(error) = target.set_size(PhysicalSize::new(width, height)) {
                eprintln!("cannot apply deferred panel size: {error}");
            }
        })
        .map(|_| ())
        .map_err(|error| format!("cannot schedule panel size: {error}"))
}

fn schedule_apply_bounds<R: tauri::Runtime>(
    window: &tauri::WebviewWindow<R>,
    rect: PhysicalRect,
) -> Result<(), String> {
    validate_rect(rect, "panel bounds")?;
    let width = u32::try_from(rect.width).map_err(|_| "panel width is out of range".to_owned())?;
    let height =
        u32::try_from(rect.height).map_err(|_| "panel height is out of range".to_owned())?;
    let position = PhysicalPosition::new(rect.x, rect.y);
    let target = window.clone();
    std::thread::Builder::new()
        .name("panel-bounds".to_owned())
        .spawn(move || {
            if let Err(error) = target.set_size(PhysicalSize::new(width, height)) {
                eprintln!("cannot apply deferred panel size: {error}");
                return;
            }
            if let Err(error) = target.set_position(position) {
                eprintln!("cannot apply deferred panel position: {error}");
            }
        })
        .map(|_| ())
        .map_err(|error| format!("cannot schedule panel bounds: {error}"))
}

fn create_panel_if_missing<R: tauri::Runtime>(
    app: &AppHandle<R>,
    id: PanelId,
    bounds: PhysicalRect,
) -> Result<tauri::WebviewWindow<R>, String> {
    if let Some(window) = app.get_webview_window(id.label()) {
        apply_bounds(&window, bounds)?;
        window
            .set_always_on_top(true)
            .map_err(|error| format!("cannot configure {} panel z-order: {error}", id.as_str()))?;
        window.set_ignore_cursor_events(false).map_err(|error| {
            format!(
                "cannot configure {} panel interaction: {error}",
                id.as_str()
            )
        })?;
        return Ok(window);
    }
    validate_rect(bounds, "panel bounds")?;
    let window = tauri::WebviewWindowBuilder::new(
        app,
        id.label(),
        WebviewUrl::App(format!("index.html?panel={}", id.as_str()).into()),
    )
    .title(format!("Phasmo Overlay — {}", id.as_str()))
    .inner_size(f64::from(bounds.width), f64::from(bounds.height))
    .position(f64::from(bounds.x), f64::from(bounds.y))
    .resizable(false)
    .decorations(false)
    .transparent(true)
    .always_on_top(true)
    .visible(false)
    .focused(false)
    .focusable(true)
    .skip_taskbar(true)
    .shadow(false)
    .build()
    .map_err(|error| format!("cannot create {} window: {error}", id.as_str()))?;
    apply_bounds(&window, bounds)?;
    window
        .set_ignore_cursor_events(false)
        .map_err(|error| format!("cannot enable {} panel interaction: {error}", id.as_str()))?;
    Ok(window)
}

fn bootstrap_panel_windows<R: tauri::Runtime>(app: &AppHandle<R>) -> Result<(), String> {
    let lifecycle = app.state::<PanelWindowLifecycle>();
    let _create_guard = lifecycle
        .create_lock
        .lock()
        .map_err(|_| "panel window lifecycle is unavailable".to_owned())?;
    let monitors = current_monitors(app)?;
    let monitor = monitors
        .first()
        .cloned()
        .ok_or_else(|| "no display monitor is available for panel windows".to_owned())?;
    let path = layout_path(app, LAYOUT_FILE_NAME)?;
    let bytes = path
        .exists()
        .then(|| fs::read(&path))
        .transpose()
        .map_err(|error| format!("cannot read panel layout: {error}"))?;
    let (document, should_persist) =
        resolve_bootstrap_layout(bytes.as_deref(), &monitor, &monitors);
    if should_persist {
        write_layout_document(app, &document)?;
    }

    let state = app.state::<PanelWindowState>();
    sync_layout_state(&state, document.clone())?;
    for id in PanelId::all() {
        let panel = &document.panels[id.as_str()];
        let window = create_panel_if_missing(app, id, panel.bounds)?;
        window
            .set_always_on_top(true)
            .map_err(|error| format!("cannot configure {} panel z-order: {error}", id.as_str()))?;
        window.set_ignore_cursor_events(false).map_err(|error| {
            format!(
                "cannot configure {} panel interaction: {error}",
                id.as_str()
            )
        })?;
        if panel.visible {
            window
                .show()
                .map_err(|error| format!("cannot show {} panel: {error}", id.as_str()))?;
        } else {
            window
                .hide()
                .map_err(|error| format!("cannot hide {} panel: {error}", id.as_str()))?;
        }
        update_panel_state(&state, id, |runtime| {
            runtime.bounds = panel.bounds;
            runtime.visible = panel.visible;
            runtime.collapsed = panel.collapsed;
            runtime.always_on_top = true;
            runtime.interactive = true;
        })?;
    }
    apply_panel_z_order(app, &document)?;
    emit_panel_state(app, &state)
}

#[tauri::command]
#[allow(clippy::too_many_arguments)]
fn panel_create(
    app: AppHandle,
    lifecycle: tauri::State<'_, PanelWindowLifecycle>,
    state: tauri::State<'_, PanelWindowState>,
    id: String,
    x: i32,
    y: i32,
    width: i32,
    height: i32,
) -> Result<(), String> {
    let id = PanelId::parse(&id)?;
    let _guard = lifecycle
        .create_lock
        .lock()
        .map_err(|_| "panel window lifecycle is unavailable".to_owned())?;
    create_panel_if_missing(
        &app,
        id,
        PhysicalRect {
            x,
            y,
            width,
            height,
        },
    )?;
    update_panel_state(&state, id, |panel| {
        panel.bounds = PhysicalRect {
            x,
            y,
            width,
            height,
        };
    })?;
    emit_panel_state(&app, &state)
}

#[tauri::command]
fn panel_show(
    app: AppHandle,
    lifecycle: tauri::State<'_, PanelWindowLifecycle>,
    state: tauri::State<'_, PanelWindowState>,
    id: String,
) -> Result<(), String> {
    let id = PanelId::parse(&id)?;
    let _layout_guard = lifecycle
        .layout_lock
        .lock()
        .map_err(|_| "panel layout persistence is unavailable".to_owned())?;
    let previous_layout = state_layout(&state)?;
    panel_window(&app, id)?.show().map_err(|error| {
        format!(
            "cannot show {} panel; verify its native window exists: {error}",
            id.as_str()
        )
    })?;
    update_panel_and_layout(&state, id, |runtime, layout| {
        runtime.visible = true;
        if let Some(panel) = layout {
            panel.visible = true;
        }
    })?;
    if let Some(layout) = state_layout(&state)? {
        if let Err(error) = write_layout_document(&app, &layout) {
            let _ = panel_window(&app, id)?.hide();
            if let Some(previous) = previous_layout {
                sync_layout_state(&state, previous)?;
            }
            return Err(format!(
                "cannot persist showing {} panel: {error}",
                id.as_str()
            ));
        }
    }
    emit_panel_state(&app, &state)
}

#[tauri::command]
fn panel_hide(
    app: AppHandle,
    lifecycle: tauri::State<'_, PanelWindowLifecycle>,
    state: tauri::State<'_, PanelWindowState>,
    id: String,
) -> Result<(), String> {
    let id = PanelId::parse(&id)?;
    let _layout_guard = lifecycle
        .layout_lock
        .lock()
        .map_err(|_| "panel layout persistence is unavailable".to_owned())?;
    let previous_layout = state_layout(&state)?;
    panel_window(&app, id)?.hide().map_err(|error| {
        format!(
            "cannot hide {} panel; verify its native window exists: {error}",
            id.as_str()
        )
    })?;
    update_panel_and_layout(&state, id, |runtime, layout| {
        runtime.visible = false;
        if let Some(panel) = layout {
            panel.visible = false;
        }
    })?;
    if let Some(layout) = state_layout(&state)? {
        if let Err(error) = write_layout_document(&app, &layout) {
            let _ = panel_window(&app, id)?.show();
            if let Some(previous) = previous_layout {
                sync_layout_state(&state, previous)?;
            }
            return Err(format!(
                "cannot persist hiding {} panel: {error}",
                id.as_str()
            ));
        }
    }
    emit_panel_state(&app, &state)
}

/// Hides or shows the complete panel surface in one native operation. This
/// avoids the visible stagger caused by sending one IPC request per window.
#[tauri::command]
fn panel_toggle_overlay(
    app: AppHandle,
    lifecycle: tauri::State<'_, PanelWindowLifecycle>,
    state: tauri::State<'_, PanelWindowState>,
) -> Result<(), String> {
    let _layout_guard = lifecycle
        .layout_lock
        .lock()
        .map_err(|_| "panel layout persistence is unavailable".to_owned())?;
    let previous_layout = state_layout(&state)?;
    let visible = state
        .data
        .lock()
        .map_err(|_| "panel state is unavailable".to_owned())?
        .panels
        .iter()
        .filter_map(|(id, panel)| panel.visible.then(|| PanelId::parse(id).ok()).flatten())
        .collect::<Vec<_>>();
    let show_all = visible.is_empty();
    let target: Vec<PanelId> = if show_all {
        PanelId::all().to_vec()
    } else {
        visible.clone()
    };
    let mut changed = Vec::new();
    for id in &target {
        let window = match panel_window(&app, *id) {
            Ok(window) => window,
            Err(error) => {
                for (changed_id, was_visible) in changed.into_iter().rev() {
                    if let Ok(window) = panel_window(&app, changed_id) {
                        let _ = if was_visible {
                            window.show()
                        } else {
                            window.hide()
                        };
                    }
                }
                return Err(error);
            }
        };
        let result = if show_all {
            window.show()
        } else {
            window.hide()
        };
        if let Err(error) = result {
            for (changed_id, was_visible) in changed.into_iter().rev() {
                if let Ok(window) = panel_window(&app, changed_id) {
                    let _ = if was_visible {
                        window.show()
                    } else {
                        window.hide()
                    };
                }
            }
            return Err(format!(
                "cannot {} {} panel: {error}",
                if show_all { "show" } else { "hide" },
                id.as_str()
            ));
        }
        changed.push((*id, !show_all));
    }

    let mut data = match state.data.lock() {
        Ok(data) => data,
        Err(_) => {
            for (changed_id, was_visible) in changed.into_iter().rev() {
                if let Ok(window) = panel_window(&app, changed_id) {
                    let _ = if was_visible {
                        window.show()
                    } else {
                        window.hide()
                    };
                }
            }
            return Err("panel state is unavailable".to_owned());
        }
    };
    for id in &target {
        if let Some(panel) = data.panels.get_mut(id.as_str()) {
            panel.visible = show_all;
        }
        if let Some(layout) = data.layout.as_mut() {
            if let Some(panel) = layout.panels.get_mut(id.as_str()) {
                panel.visible = show_all;
            }
        }
    }
    let next_layout = data.layout.clone();
    drop(data);

    if let Some(layout) = next_layout {
        if let Err(error) = write_layout_document(&app, &layout) {
            for (changed_id, was_visible) in changed.into_iter().rev() {
                if let Ok(window) = panel_window(&app, changed_id) {
                    let _ = if was_visible {
                        window.show()
                    } else {
                        window.hide()
                    };
                }
            }
            if let Some(previous_layout) = previous_layout {
                sync_layout_state(&state, previous_layout)?;
            }
            return Err(format!("cannot persist global panel visibility: {error}"));
        }
    }
    emit_panel_state(&app, &state)
}

#[tauri::command]
fn panel_destroy(app: AppHandle, id: String) -> Result<(), String> {
    let state = app.state::<PanelWindowState>();
    let lifecycle = app.state::<PanelWindowLifecycle>();
    let id = PanelId::parse(&id)?;
    let _create_guard = lifecycle
        .create_lock
        .lock()
        .map_err(|_| "panel window lifecycle is unavailable".to_owned())?;
    let _layout_guard = lifecycle
        .layout_lock
        .lock()
        .map_err(|_| "panel layout persistence is unavailable".to_owned())?;
    if let Some(window) = app.get_webview_window(id.label()) {
        window
            .close()
            .map_err(|error| format!("cannot destroy {} panel: {error}", id.as_str()))?;
    }
    update_panel_and_layout(&state, id, |runtime, layout| {
        runtime.visible = false;
        if let Some(panel) = layout {
            panel.visible = false;
        }
    })?;
    emit_panel_state(&app, &state)
}

#[tauri::command]
#[allow(clippy::too_many_arguments)]
fn panel_set_bounds(
    app: AppHandle,
    lifecycle: tauri::State<'_, PanelWindowLifecycle>,
    state: tauri::State<'_, PanelWindowState>,
    id: String,
    x: i32,
    y: i32,
    width: i32,
    height: i32,
) -> Result<(), String> {
    let id = PanelId::parse(&id)?;
    let rect = validate_rect(
        PhysicalRect {
            x,
            y,
            width,
            height,
        },
        "panel bounds",
    )?;
    let _layout_guard = lifecycle
        .layout_lock
        .lock()
        .map_err(|_| "panel layout persistence is unavailable".to_owned())?;
    let previous_layout = state_layout(&state)?;
    let previous_bounds = previous_layout
        .as_ref()
        .and_then(|layout| layout.panels.get(id.as_str()).map(|panel| panel.bounds));
    apply_bounds(&panel_window(&app, id)?, rect)?;
    update_panel_and_layout(&state, id, |runtime, layout| {
        runtime.bounds = rect;
        if let Some(panel) = layout {
            let dx = rect.x - panel.bounds.x;
            let dy = rect.y - panel.bounds.y;
            panel.bounds = rect;
            if panel.collapsed {
                panel.expanded_bounds.x += dx;
                panel.expanded_bounds.y += dy;
            } else {
                panel.expanded_bounds = rect;
            }
        }
    })?;
    if let Some(layout) = state_layout(&state)? {
        if let Err(error) = write_layout_document(&app, &layout) {
            if let Some(previous) = previous_bounds {
                let _ = apply_bounds(&panel_window(&app, id)?, previous);
            }
            if let Some(previous) = previous_layout {
                sync_layout_state(&state, previous)?;
            }
            return Err(format!(
                "cannot persist {} panel bounds: {error}",
                id.as_str()
            ));
        }
    }
    emit_panel_state(&app, &state)
}

/// Collapse or expand a panel as one native transaction. Keeping the bounds,
/// collapsed flag, and expanded rectangle together prevents a move/resize
/// event from publishing an intermediate state between the two clicks.
#[tauri::command]
#[allow(clippy::too_many_arguments)]
fn panel_set_collapsed(
    app: AppHandle,
    lifecycle: tauri::State<'_, PanelWindowLifecycle>,
    state: tauri::State<'_, PanelWindowState>,
    id: String,
    collapsed: bool,
    x: i32,
    y: i32,
    width: i32,
    height: i32,
    expanded_x: i32,
    expanded_y: i32,
    expanded_width: i32,
    expanded_height: i32,
) -> Result<(), String> {
    let id = PanelId::parse(&id)?;
    let bounds = validate_rect(
        PhysicalRect {
            x,
            y,
            width,
            height,
        },
        "panel collapsed bounds",
    )?;
    let expanded_bounds = validate_rect(
        PhysicalRect {
            x: expanded_x,
            y: expanded_y,
            width: expanded_width,
            height: expanded_height,
        },
        "panel expanded bounds",
    )?;
    let _layout_guard = lifecycle
        .layout_lock
        .lock()
        .map_err(|_| "panel layout persistence is unavailable".to_owned())?;
    let previous_layout = state_layout(&state)?;
    let previous_bounds = previous_layout
        .as_ref()
        .and_then(|layout| layout.panels.get(id.as_str()).map(|panel| panel.bounds));
    schedule_apply_bounds(&panel_window(&app, id)?, bounds)?;
    update_panel_and_layout(&state, id, |runtime, layout| {
        runtime.bounds = bounds;
        runtime.collapsed = collapsed;
        if let Some(panel) = layout {
            panel.bounds = bounds;
            panel.collapsed = collapsed;
            panel.expanded_bounds = expanded_bounds;
        }
    })?;
    if let Some(layout) = state_layout(&state)? {
        if let Err(error) = write_layout_document(&app, &layout) {
            if let Some(previous) = previous_bounds {
                let _ = apply_bounds(&panel_window(&app, id)?, previous);
            }
            if let Some(previous_layout) = previous_layout {
                sync_layout_state(&state, previous_layout)?;
            }
            return Err(format!(
                "cannot persist {} panel collapse state: {error}",
                id.as_str()
            ));
        }
    }
    emit_panel_state(&app, &state)
}

/// Apply a constrained vertical-only resize. Horizontal coordinates and width
/// are preserved, while minimum size, monitor bounds, and recovery visibility
/// are enforced by the native boundary.
#[tauri::command]
#[allow(clippy::too_many_arguments)]
fn panel_resize_vertical(
    app: AppHandle,
    lifecycle: tauri::State<'_, PanelWindowLifecycle>,
    state: tauri::State<'_, PanelWindowState>,
    id: String,
    x: i32,
    y: i32,
    width: i32,
    height: i32,
) -> Result<(), String> {
    let id = PanelId::parse(&id)?;
    let monitors = current_monitors(&app)?;
    let rect = PhysicalRect {
        x,
        y,
        width,
        height,
    };
    let monitor = monitors
        .iter()
        .find(|monitor| {
            let right = i64::from(rect.x) + i64::from(rect.width);
            let bottom = i64::from(rect.y) + i64::from(rect.height);
            right > i64::from(monitor.work_area.x)
                && i64::from(rect.x) < i64::from(monitor.work_area.x + monitor.work_area.width)
                && bottom > i64::from(monitor.work_area.y)
                && i64::from(rect.y) < i64::from(monitor.work_area.y + monitor.work_area.height)
        })
        .or_else(|| monitors.first())
        .ok_or_else(|| "no monitor is available for panel resize".to_owned())?;
    let constrained = vertical_resize_rect(rect, id, monitor)?;
    let _layout_guard = lifecycle
        .layout_lock
        .lock()
        .map_err(|_| "panel layout persistence is unavailable".to_owned())?;
    let previous_layout = state_layout(&state)?;
    let previous_bounds = previous_layout
        .as_ref()
        .and_then(|layout| layout.panels.get(id.as_str()).map(|panel| panel.bounds));
    if previous_bounds == Some(constrained) {
        return Ok(());
    }
    apply_resize_bounds(&panel_window(&app, id)?, constrained)?;
    update_panel_and_layout(&state, id, |runtime, layout| {
        runtime.bounds = constrained;
        if let Some(panel) = layout {
            panel.bounds = constrained;
            if !panel.collapsed {
                panel.expanded_bounds = constrained;
            } else {
                panel.expanded_bounds.height = constrained.height;
            }
        }
    })?;
    let layout = state
        .data
        .lock()
        .map_err(|_| "panel state is unavailable".to_owned())?
        .layout
        .clone();
    if let Some(layout) = layout {
        if let Err(error) = write_layout_document(&app, &layout) {
            if let Some(previous) = previous_bounds {
                let _ = apply_bounds(&panel_window(&app, id)?, previous);
                if let Some(previous_layout) = previous_layout {
                    let _ = sync_layout_state(&state, previous_layout);
                }
            }
            return Err(format!(
                "cannot persist vertical {} panel resize: {error}",
                id.as_str()
            ));
        }
    }
    emit_panel_state(&app, &state)
}

/// Apply a constrained two-axis resize without repeatedly repositioning the
/// window when the drag keeps its top-left anchor stable.
#[tauri::command]
#[allow(clippy::too_many_arguments)]
fn panel_resize(
    app: AppHandle,
    lifecycle: tauri::State<'_, PanelWindowLifecycle>,
    state: tauri::State<'_, PanelWindowState>,
    id: String,
    x: i32,
    y: i32,
    width: i32,
    height: i32,
) -> Result<PhysicalRect, String> {
    let id = PanelId::parse(&id)?;
    let monitors = current_monitors(&app)?;
    let rect = validate_rect(
        PhysicalRect {
            x,
            y,
            width,
            height,
        },
        "panel resize",
    )?;
    let monitor = monitors
        .iter()
        .find(|monitor| {
            let right = i64::from(rect.x) + i64::from(rect.width);
            let bottom = i64::from(rect.y) + i64::from(rect.height);
            right > i64::from(monitor.work_area.x)
                && i64::from(rect.x) < i64::from(monitor.work_area.x + monitor.work_area.width)
                && bottom > i64::from(monitor.work_area.y)
                && i64::from(rect.y) < i64::from(monitor.work_area.y + monitor.work_area.height)
        })
        .or_else(|| monitors.first())
        .ok_or_else(|| "no monitor is available for panel resize".to_owned())?;
    let constrained = panel_resize_rect(rect, id, monitor)?;
    let _layout_guard = lifecycle
        .layout_lock
        .lock()
        .map_err(|_| "panel layout persistence is unavailable".to_owned())?;
    let previous_layout = state_layout(&state)?;
    let previous_bounds = previous_layout
        .as_ref()
        .and_then(|layout| layout.panels.get(id.as_str()).map(|panel| panel.bounds));
    if previous_bounds == Some(constrained) {
        return Ok(constrained);
    }
    apply_resize_bounds(&panel_window(&app, id)?, constrained)?;
    update_panel_and_layout(&state, id, |runtime, layout| {
        runtime.bounds = constrained;
        if let Some(panel) = layout {
            panel.bounds = constrained;
            if !panel.collapsed {
                panel.expanded_bounds = constrained;
            } else {
                panel.expanded_bounds.width = constrained.width;
                panel.expanded_bounds.height = constrained.height;
            }
        }
    })?;
    let layout = state
        .data
        .lock()
        .map_err(|_| "panel state is unavailable".to_owned())?
        .layout
        .clone();
    if let Some(layout) = layout {
        if let Err(error) = write_layout_document(&app, &layout) {
            if let Some(previous) = previous_bounds {
                let _ = apply_bounds(&panel_window(&app, id)?, previous);
                if let Some(previous_layout) = previous_layout {
                    let _ = sync_layout_state(&state, previous_layout);
                }
            }
            return Err(format!(
                "cannot persist {} panel resize: {error}",
                id.as_str()
            ));
        }
    }
    emit_panel_state(&app, &state)?;
    Ok(constrained)
}

#[tauri::command]
fn panel_set_interactive(
    app: AppHandle,
    state: tauri::State<'_, PanelWindowState>,
    id: String,
    interactive: bool,
) -> Result<(), String> {
    let id = PanelId::parse(&id)?;
    panel_window(&app, id)?
        .set_ignore_cursor_events(!interactive)
        .map_err(|error| {
            format!(
                "cannot set {} panel interaction to {interactive}; native click-through failed: {error}",
                id.as_str()
            )
        })?;
    update_panel_state(&state, id, |panel| panel.interactive = interactive)?;
    recompute_mode(&state)?;
    emit_panel_state(&app, &state)
}

/// Applies the shared interaction mode atomically. Gameplay uses native
/// click-through for every visible panel except Controls, whose buttons must
/// remain available to return to edit mode.
#[tauri::command]
fn panel_set_mode(
    app: AppHandle,
    lifecycle: tauri::State<'_, PanelWindowLifecycle>,
    state: tauri::State<'_, PanelWindowState>,
    mode: String,
) -> Result<(), String> {
    interactive_for_mode(PanelId::Controls, &mode)?;
    let _layout_guard = lifecycle
        .layout_lock
        .lock()
        .map_err(|_| "panel layout persistence is unavailable".to_owned())?;
    let visible = state
        .data
        .lock()
        .map_err(|_| "panel state is unavailable".to_owned())?
        .panels
        .iter()
        .filter_map(|(id, panel)| {
            panel
                .visible
                .then(|| {
                    PanelId::parse(id)
                        .ok()
                        .map(|parsed| (parsed, panel.interactive))
                })
                .flatten()
        })
        .collect::<Vec<_>>();

    let mut changed: Vec<(PanelId, bool)> = Vec::new();
    for (id, previous) in &visible {
        let interactive = interactive_for_mode(*id, &mode)?;
        let window = match panel_window(&app, *id) {
            Ok(window) => window,
            Err(error) => {
                for (changed_id, previous_interactive) in changed.into_iter().rev() {
                    if let Ok(window) = panel_window(&app, changed_id) {
                        let _ = window.set_ignore_cursor_events(!previous_interactive);
                    }
                }
                return Err(error);
            }
        };
        if let Err(error) = window.set_ignore_cursor_events(!interactive) {
            for (changed_id, previous_interactive) in changed.into_iter().rev() {
                if let Ok(window) = panel_window(&app, changed_id) {
                    let _ = window.set_ignore_cursor_events(!previous_interactive);
                }
            }
            return Err(format!(
                "cannot set {} panel interaction for {mode} mode: {error}",
                id.as_str()
            ));
        }
        changed.push((*id, *previous));
    }

    let mut data = match state.data.lock() {
        Ok(data) => data,
        Err(_) => {
            for (changed_id, previous_interactive) in changed.into_iter().rev() {
                if let Ok(window) = panel_window(&app, changed_id) {
                    let _ = window.set_ignore_cursor_events(!previous_interactive);
                }
            }
            return Err("panel state is unavailable".to_owned());
        }
    };
    data.mode = mode;
    let applied_mode = data.mode.clone();
    for (id, _) in visible {
        if let Some(panel) = data.panels.get_mut(id.as_str()) {
            panel.interactive = interactive_for_mode(id, &applied_mode)?;
        }
    }
    drop(data);
    emit_panel_state(&app, &state)
}

#[tauri::command]
fn panel_set_always_on_top(
    app: AppHandle,
    state: tauri::State<'_, PanelWindowState>,
    id: String,
    value: bool,
) -> Result<(), String> {
    let id = PanelId::parse(&id)?;
    panel_window(&app, id)?
        .set_always_on_top(value)
        .map_err(|error| format!("cannot set {} panel z-order: {error}", id.as_str()))?;
    update_panel_state(&state, id, |panel| panel.always_on_top = value)?;
    emit_panel_state(&app, &state)
}

#[tauri::command]
fn panel_focus(
    app: AppHandle,
    lifecycle: tauri::State<'_, PanelWindowLifecycle>,
    state: tauri::State<'_, PanelWindowState>,
    id: String,
) -> Result<(), String> {
    let id = PanelId::parse(&id)?;
    let window = panel_window(&app, id)?;
    if !window
        .is_visible()
        .map_err(|error| format!("cannot inspect {} panel visibility: {error}", id.as_str()))?
    {
        return Err(format!(
            "cannot focus hidden {} panel; show it first",
            id.as_str()
        ));
    }
    window
        .set_focus()
        .map_err(|error| format!("cannot focus {} panel: {error}", id.as_str()))?;

    // Focus is an activation/reorder operation, not merely an OS focus call.
    // Commit the raised zIndex through the same serialized path as native move
    // events so every renderer receives the persisted authoritative snapshot.
    let _layout_guard = lifecycle
        .layout_lock
        .lock()
        .map_err(|_| "panel layout persistence is unavailable".to_owned())?;
    let (previous, updated) = {
        let data = state
            .data
            .lock()
            .map_err(|_| "panel state is unavailable".to_owned())?;
        let Some(document) = data.layout.as_ref() else {
            return Ok(());
        };
        let previous = document.clone();
        let mut updated = previous.clone();
        raise_panel_z_index(&mut updated, id);
        (previous, updated)
    };
    if let Err(error) = write_layout_document(&app, &updated) {
        return Err(format!(
            "cannot persist {} panel focus: {error}",
            id.as_str()
        ));
    }
    if let Err(error) = apply_panel_z_order(&app, &updated) {
        let _ = write_layout_document(&app, &previous);
        let _ = apply_panel_z_order(&app, &previous);
        return Err(error);
    }
    sync_layout_state(&state, updated)?;
    emit_panel_state(&app, &state)
}

#[tauri::command]
fn panel_start_dragging(app: AppHandle, id: String) -> Result<(), String> {
    let id = PanelId::parse(&id)?;
    panel_window(&app, id)?
        .start_dragging()
        .map_err(|error| format!("cannot start dragging {} panel: {error}", id.as_str()))
}

#[tauri::command]
fn panel_get_monitors(app: AppHandle) -> Result<Vec<LayoutMonitor>, String> {
    current_monitors(&app)
}

fn write_layout_document<R: tauri::Runtime>(
    app: &AppHandle<R>,
    document: &LayoutDocumentV2,
) -> Result<(), String> {
    let directory = layout_path(app, LAYOUT_FILE_NAME)?
        .parent()
        .map(PathBuf::from)
        .ok_or_else(|| "cannot resolve panel layout directory".to_owned())?;
    let path = directory.join(LAYOUT_FILE_NAME);
    let backup = directory.join(LAYOUT_BACKUP_NAME);
    let temporary = directory.join(LAYOUT_TEMP_NAME);
    let bytes = serde_json::to_vec_pretty(document)
        .map_err(|error| format!("cannot encode panel layout: {error}"))?;
    fs::write(&temporary, bytes).map_err(|error| format!("cannot stage panel layout: {error}"))?;
    if path.exists() {
        if backup.exists() {
            fs::remove_file(&backup)
                .map_err(|error| format!("cannot rotate panel layout backup: {error}"))?;
        }
        fs::rename(&path, &backup)
            .map_err(|error| format!("cannot preserve panel layout backup: {error}"))?;
    }
    if let Err(error) = fs::rename(&temporary, &path) {
        if backup.exists() && !path.exists() {
            let _ = fs::rename(&backup, &path);
        }
        return Err(format!("cannot commit panel layout atomically: {error}"));
    }
    Ok(())
}

#[tauri::command]
fn panel_layout_read(
    app: AppHandle,
    lifecycle: tauri::State<'_, PanelWindowLifecycle>,
    state: tauri::State<'_, PanelWindowState>,
) -> Result<Option<LayoutDocumentV2>, String> {
    let _layout_guard = lifecycle
        .layout_lock
        .lock()
        .map_err(|_| "panel layout persistence is unavailable".to_owned())?;
    let path = layout_path(&app, LAYOUT_FILE_NAME)?;
    if !path.exists() {
        return Ok(None);
    }
    let bytes = fs::read(&path).map_err(|error| format!("cannot read panel layout: {error}"))?;
    let document: LayoutDocumentV2 = serde_json::from_slice(&bytes).map_err(|error| {
        format!(
            "panel layout is invalid JSON or has unknown fields; reset layout and retry: {error}"
        )
    })?;
    let document = validate_layout(document)?;
    sync_layout_state(&state, document.clone())?;
    emit_panel_state(&app, &state)?;
    Ok(Some(document))
}

#[tauri::command]
fn panel_layout_write(
    app: AppHandle,
    lifecycle: tauri::State<'_, PanelWindowLifecycle>,
    state: tauri::State<'_, PanelWindowState>,
    document: LayoutDocumentV2,
) -> Result<(), String> {
    let document = validate_layout(document)?;
    let _layout_guard = lifecycle
        .layout_lock
        .lock()
        .map_err(|_| "panel layout persistence is unavailable".to_owned())?;
    write_layout_document(&app, &document)?;
    sync_layout_state(&state, document)?;
    emit_panel_state(&app, &state)?;
    Ok(())
}

#[tauri::command]
fn panel_layout_reset(
    app: AppHandle,
    lifecycle: tauri::State<'_, PanelWindowLifecycle>,
    state: tauri::State<'_, PanelWindowState>,
) -> Result<(), String> {
    let _layout_guard = lifecycle
        .layout_lock
        .lock()
        .map_err(|_| "panel layout persistence is unavailable".to_owned())?;
    let path = layout_path(&app, LAYOUT_FILE_NAME)?;
    let backup = layout_path(&app, LAYOUT_BACKUP_NAME)?;
    if path.exists() {
        if backup.exists() {
            fs::remove_file(&backup)
                .map_err(|error| format!("cannot rotate panel layout backup: {error}"))?;
        }
        fs::rename(&path, &backup)
            .map_err(|error| format!("cannot back up reset panel layout: {error}"))?;
    }
    {
        let mut data = state
            .data
            .lock()
            .map_err(|_| "panel state is unavailable".to_owned())?;
        data.layout = None;
        data.mode = "edit".to_owned();
        for panel in data.panels.values_mut() {
            panel.visible = false;
            panel.interactive = true;
            panel.always_on_top = true;
        }
    }
    emit_panel_state(&app, &state)
}

/// Returns actionable rescue registration or delivery failures without making
/// startup depend on global shortcut ownership.
#[tauri::command]
fn overlay_get_interaction_rescue_status(
    state: tauri::State<'_, InteractionRescueRegistration>,
) -> Result<(), String> {
    let failure = state
        .failure
        .lock()
        .map_err(|_| "interaction rescue status unavailable".to_owned())?
        .clone();
    if let Some(error) = failure {
        return Err(format!(
            "Rescue shortcut unavailable; use Enter edit mode in Controls. Native error: {error}"
        ));
    }
    let delivery_failure = state
        .delivery_failure
        .lock()
        .map_err(|_| "interaction rescue status unavailable".to_owned())?
        .clone();
    delivery_failure.map_or(Ok(()), |error| {
        Err(format!(
            "Rescue shortcut delivery unavailable; use Enter edit mode in Controls. Native error: {error}"
        ))
    })
}

fn register_interaction_rescue<R: tauri::Runtime>(app: &AppHandle<R>) {
    use tauri_plugin_global_shortcut::{GlobalShortcutExt, ShortcutState};

    let result =
        app.global_shortcut()
            .on_shortcut(INTERACTION_RESCUE_SHORTCUT, |app, _shortcut, event| {
                let state = app.state::<InteractionRescueRegistration>();
                let Ok(mut pressed) = state.pressed.lock() else {
                    return;
                };
                if event.state == ShortcutState::Released {
                    *pressed = false;
                    return;
                }
                if event.state != ShortcutState::Pressed || *pressed {
                    return;
                }
                *pressed = true;
                drop(pressed);

                let mut focus_label: Option<String> = None;
                let mut rescue_succeeded = true;
                let mut changed: Vec<(PanelId, bool, bool)> = Vec::new();
                let all_hidden = app
                    .state::<PanelWindowState>()
                    .data
                    .lock()
                    .ok()
                    .map(|data| data.panels.values().all(|panel| !panel.visible))
                    .unwrap_or(false);
                if all_hidden {
                    // A fully hidden layout must remain recoverable. Reveal the
                    // controls window before the normal visible-panel fan-out.
                    let state = app.state::<PanelWindowState>();
                    let previous_layout =
                        state.data.lock().ok().and_then(|data| data.layout.clone());
                    let previous_controls = state
                        .data
                        .lock()
                        .ok()
                        .and_then(|data| {
                            data.panels.get(PanelId::Controls.as_str()).map(|panel| {
                                (panel.visible, panel.interactive, panel.always_on_top)
                            })
                        })
                        .unwrap_or((false, true, true));
                    let controls = app.get_webview_window(PanelId::Controls.label());
                    if let Some(window) = controls {
                        let configured = window
                            .show()
                            .and_then(|_| window.set_ignore_cursor_events(false))
                            .and_then(|_| window.set_always_on_top(true));
                        if configured.is_err() {
                            let _ = window.hide();
                            let _ = window.set_ignore_cursor_events(!previous_controls.1);
                            let _ = window.set_always_on_top(previous_controls.2);
                            let _ = restore_panel_recovery_state(
                                &state,
                                PanelId::Controls,
                                previous_layout.as_ref(),
                                previous_controls.0,
                                previous_controls.1,
                                previous_controls.2,
                            );
                            rescue_succeeded = false;
                        } else {
                            if restore_panel_recovery_state(
                                &state,
                                PanelId::Controls,
                                None,
                                true,
                                true,
                                true,
                            )
                            .is_err()
                            {
                                let _ = window.hide();
                                let _ = window.set_ignore_cursor_events(!previous_controls.1);
                                let _ = window.set_always_on_top(previous_controls.2);
                                let _ = restore_panel_recovery_state(
                                    &state,
                                    PanelId::Controls,
                                    previous_layout.as_ref(),
                                    previous_controls.0,
                                    previous_controls.1,
                                    previous_controls.2,
                                );
                                rescue_succeeded = false;
                            } else if let Some(layout) =
                                state.data.lock().ok().and_then(|data| data.layout.clone())
                            {
                                if let Err(error) = write_layout_document(app, &layout) {
                                    let _ = window.hide();
                                    let _ = window.set_ignore_cursor_events(!previous_controls.1);
                                    let _ = window.set_always_on_top(previous_controls.2);
                                    if let Some(previous) = previous_layout.as_ref() {
                                        let _ = write_layout_document(app, previous);
                                    }
                                    let _ = restore_panel_recovery_state(
                                        &state,
                                        PanelId::Controls,
                                        previous_layout.as_ref(),
                                        previous_controls.0,
                                        previous_controls.1,
                                        previous_controls.2,
                                    );
                                    rescue_succeeded = false;
                                    eprintln!("Could not persist controls panel recovery: {error}");
                                }
                            }
                        }
                    } else {
                        rescue_succeeded = false;
                    }
                }
                for id in PanelId::all() {
                    if let Some(window) = app.get_webview_window(id.label()) {
                        let visible = match window.is_visible() {
                            Ok(visible) => visible,
                            Err(_) => {
                                rescue_succeeded = false;
                                continue;
                            }
                        };
                        if visible {
                            let state = app.state::<PanelWindowState>();
                            let previous = state
                                .data
                                .lock()
                                .ok()
                                .and_then(|data| {
                                    data.panels
                                        .get(id.as_str())
                                        .map(|panel| (panel.interactive, panel.always_on_top))
                                })
                                .unwrap_or((true, true));
                            if window.set_ignore_cursor_events(false).is_err() {
                                rescue_succeeded = false;
                                continue;
                            }
                            if window.set_always_on_top(true).is_err() {
                                let _ = window.set_ignore_cursor_events(!previous.0);
                                let _ = window.set_always_on_top(previous.1);
                                rescue_succeeded = false;
                                continue;
                            }
                            changed.push((id, previous.0, previous.1));
                            if focus_label.is_none() {
                                focus_label = Some(id.label().to_owned());
                            }
                            let _ = update_panel_state(&state, id, |panel| {
                                panel.interactive = true;
                                panel.always_on_top = true;
                            });
                        }
                    } else if app
                        .state::<PanelWindowState>()
                        .data
                        .lock()
                        .ok()
                        .and_then(|data| data.panels.get(id.as_str()).map(|panel| panel.visible))
                        .unwrap_or(false)
                    {
                        // A state-visible panel with no native window is a
                        // partial lifecycle; do not report rescue success.
                        rescue_succeeded = false;
                    }
                }
                if !rescue_succeeded {
                    let state = app.state::<PanelWindowState>();
                    for (id, interactive, always_on_top) in changed.into_iter().rev() {
                        if let Some(window) = app.get_webview_window(id.label()) {
                            let _ = window.set_ignore_cursor_events(!interactive);
                            let _ = window.set_always_on_top(always_on_top);
                        }
                        let _ = update_panel_state(&state, id, |panel| {
                            panel.interactive = interactive;
                            panel.always_on_top = always_on_top;
                        });
                    }
                }
                let preferred = app
                    .get_webview_window(PanelId::Controls.label())
                    .filter(|window| window.is_visible().unwrap_or(false))
                    .map(|window| window.label().to_owned())
                    .or(focus_label);
                if rescue_succeeded {
                    if let Some(label) = preferred {
                        if let Some(window) = app.get_webview_window(&label) {
                            let _ = window.set_focus();
                        }
                    }
                }
                let state = app.state::<PanelWindowState>();
                if rescue_succeeded {
                    if let Ok(mut data) = state.data.lock() {
                        data.mode = "edit".to_owned();
                    }
                }
                if let Err(error) = emit_panel_state(app, &state) {
                    rescue_succeeded = false;
                    if let Ok(mut failure) = app
                        .state::<InteractionRescueRegistration>()
                        .delivery_failure
                        .lock()
                    {
                        *failure = Some(error);
                    }
                }
                if rescue_succeeded {
                    if let Err(error) = app.emit(INTERACTION_RESCUE_EVENT, ()) {
                        if let Ok(mut failure) = app
                            .state::<InteractionRescueRegistration>()
                            .delivery_failure
                            .lock()
                        {
                            *failure = Some(error.to_string());
                        }
                    }
                }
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

/// Alt is intentionally handled as a global toggle rather than a global
/// shortcut. The global-shortcut plugin rejects modifier-only accelerators;
/// this listener turns one Alt press into an interaction-mode event and
/// suppresses key-repeat until the key is released.
#[cfg(target_os = "windows")]
fn register_alt_interaction<R: tauri::Runtime>(app: &AppHandle<R>) {
    use rdev::{listen, EventType, Key};
    use std::sync::{
        atomic::{AtomicU8, Ordering},
        Arc,
    };

    let app = app.clone();
    std::thread::Builder::new()
        .name("phasmo-alt-interaction".to_owned())
        .spawn(move || {
            const LEFT_ALT: u8 = 1;
            const RIGHT_ALT: u8 = 2;
            let pressed = Arc::new(AtomicU8::new(0));
            let callback_pressed = Arc::clone(&pressed);
            let callback = move |event: rdev::Event| match event.event_type {
                EventType::KeyPress(key @ (Key::Alt | Key::AltGr)) => {
                    let flag = if key == Key::Alt { LEFT_ALT } else { RIGHT_ALT };
                    if callback_pressed.fetch_or(flag, Ordering::AcqRel) == 0 {
                        let _ = app.emit(ALT_INTERACTION_EVENT, true);
                    }
                }
                EventType::KeyRelease(key @ (Key::Alt | Key::AltGr)) => {
                    let flag = if key == Key::Alt { LEFT_ALT } else { RIGHT_ALT };
                    let previous = callback_pressed.fetch_and(!flag, Ordering::AcqRel);
                    if previous != 0 && previous & !flag == 0 {
                        let _ = app.emit(ALT_INTERACTION_EVENT, false);
                    }
                }
                _ => {}
            };
            if let Err(error) = listen(callback) {
                eprintln!("Could not listen for Alt interaction: {error:?}");
            }
        })
        .expect("could not start Alt interaction listener");
}

#[cfg(not(target_os = "windows"))]
fn register_alt_interaction<R: tauri::Runtime>(_app: &AppHandle<R>) {}

/// Register one configurable runtime shortcut. The plugin owns OS-level
/// collision detection; this command never unregisters an existing binding.
#[tauri::command]
fn shortcut_register<R: tauri::Runtime>(
    app: AppHandle<R>,
    shortcut: String,
    action: String,
) -> Result<(), String> {
    let normalized = shortcut.trim().to_ascii_lowercase();
    if normalized.is_empty() {
        return Err("shortcut cannot be empty".to_owned());
    }
    if normalized == INTERACTION_RESCUE_SHORTCUT {
        return Err("Ctrl+Shift+I is reserved for interaction rescue".to_owned());
    }
    if action.trim().is_empty() {
        return Err("shortcut action cannot be empty".to_owned());
    }
    use tauri_plugin_global_shortcut::{GlobalShortcutExt, ShortcutState};
    let runtime_key = normalized.clone();
    let runtime_action = action.clone();
    app.global_shortcut()
        .on_shortcut(normalized.as_str(), move |app, _shortcut, event| {
            let state = app.state::<InteractionRescueRegistration>();
            let Ok(mut pressed) = state.runtime_pressed.lock() else {
                return;
            };
            if event.state == ShortcutState::Released {
                pressed.insert(runtime_key.clone(), false);
                return;
            }
            if event.state != ShortcutState::Pressed
                || pressed.get(&runtime_key).copied().unwrap_or(false)
            {
                return;
            }
            pressed.insert(runtime_key.clone(), true);
            drop(pressed);
            let _ = app.emit(RUNTIME_SHORTCUT_EVENT, runtime_action.clone());
        })
        .map_err(|error| format!("could not register shortcut {shortcut}: {error}"))
}

#[tauri::command]
fn shortcut_unregister<R: tauri::Runtime>(
    app: AppHandle<R>,
    shortcut: String,
) -> Result<(), String> {
    use tauri_plugin_global_shortcut::GlobalShortcutExt;
    let normalized = shortcut.trim().to_ascii_lowercase();
    app.global_shortcut()
        .unregister(normalized.as_str())
        .map_err(|error| format!("could not unregister shortcut {shortcut}: {error}"))
}

#[cfg(feature = "test-harness")]
#[tauri::command]
fn test_harness_state() -> Result<String, String> {
    Ok(r#"{"enabled":true,"scenario":"fresh-install"}"#.to_owned())
}

#[cfg(feature = "test-harness")]
#[tauri::command]
fn test_harness_scenario(name: String) -> Result<String, String> {
    const SCENARIOS: [&str; 9] = [
        "fresh-install",
        "phasmophobia-running",
        "phasmophobia-focused",
        "hunt-started",
        "hunt-stopped",
        "smudge-triggered",
        "keyboard-shortcut",
        "timer-tick",
        "sleep-resume",
    ];
    if !SCENARIOS.contains(&name.as_str()) {
        return Err(format!("unknown test harness scenario: {name}"));
    }
    Ok(format!(r#"{{"enabled":true,"scenario":"{name}"}}"#))
}

fn main() {
    let builder = tauri::Builder::default()
        .manage(InteractionRescueRegistration::default())
        .manage(PanelWindowLifecycle::default())
        .manage(PanelWindowState::default())
        .on_window_event(|window, event| match event {
            tauri::WindowEvent::Moved(position) => handle_panel_moved(window, *position),
            tauri::WindowEvent::Focused(true) => handle_panel_focused(window),
            _ => {}
        })
        .invoke_handler(tauri::generate_handler![
            panel_create,
            panel_show,
            panel_hide,
            panel_toggle_overlay,
            panel_destroy,
            panel_set_bounds,
            panel_set_collapsed,
            panel_resize_vertical,
            panel_resize,
            panel_set_interactive,
            panel_set_mode,
            panel_set_always_on_top,
            panel_focus,
            panel_start_dragging,
            panel_get_monitors,
            panel_layout_read,
            panel_layout_write,
            panel_layout_reset,
            overlay_get_interaction_rescue_status,
            shortcut_register,
            shortcut_unregister,
            #[cfg(feature = "test-harness")]
            test_harness_state,
            #[cfg(feature = "test-harness")]
            test_harness_scenario,
        ]);

    builder
        .plugin(tauri_plugin_global_shortcut::Builder::new().build())
        .setup(|app| {
            setup_tray(app)?;
            register_alt_interaction(&app.handle());
            // The controller is intentionally hidden and 1x1. It owns shared IPC and
            // shortcut state but must never become a fifth overlay hit surface.
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.hide();
                let _ = window.set_focusable(false);
                let _ = window.set_ignore_cursor_events(true);
            }
            // Materialize the authoritative panel surface before the hidden
            // controller renderer gets a chance to mount. Renderer effects
            // remain consumers of this state, never the startup prerequisite.
            bootstrap_panel_windows(app.handle())?;
            register_interaction_rescue(app.handle());
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error while running Phasmo Overlay");
}

/// Keep a visible application entry in the Windows notification area while the
/// actual overlay surfaces remain taskbar-free and transparent.
fn setup_tray(app: &mut tauri::App) -> tauri::Result<()> {
    let show_controls = MenuItem::with_id(
        app,
        "show-controls",
        "Mostrar controles",
        true,
        None::<&str>,
    )?;
    let toggle_overlay = MenuItem::with_id(
        app,
        "toggle-overlay",
        "Mostrar/Ocultar paneles",
        true,
        None::<&str>,
    )?;
    let separator = PredefinedMenuItem::separator(app)?;
    let quit = MenuItem::with_id(app, "quit", "Cerrar Phasmo Overlay", true, None::<&str>)?;
    let menu = Menu::with_items(app, &[&show_controls, &toggle_overlay, &separator, &quit])?;

    let mut tray = TrayIconBuilder::with_id("main-tray")
        .menu(&menu)
        .tooltip("Phasmo Overlay")
        .on_menu_event(|app, event| match event.id().as_ref() {
            "show-controls" => {
                if let Err(error) =
                    panel_show(app.clone(), app.state(), app.state(), "controls".to_owned())
                {
                    eprintln!("could not show controls from tray: {error}");
                }
                if let Some(window) = app.get_webview_window(PanelId::Controls.label()) {
                    let _ = window.set_focus();
                }
            }
            "toggle-overlay" => {
                if let Err(error) = panel_toggle_overlay(app.clone(), app.state(), app.state()) {
                    eprintln!("could not toggle panels from tray: {error}");
                }
            }
            "quit" => app.exit(0),
            _ => {}
        });

    if let Some(icon) = app.default_window_icon().cloned() {
        tray = tray.icon(icon);
    }
    tray.build(app)?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn panel_ids_are_strict_and_stable() {
        assert_eq!(
            PanelId::parse("evidence").unwrap().label(),
            "panel-evidence"
        );
        assert_eq!(PanelId::parse("controls").unwrap().as_str(), "controls");
        assert!(PanelId::parse("main").is_err());
        assert_eq!(PanelId::all().len(), 7);
        assert!(PanelId::parse(" Evidence").is_err());
        assert!(PanelId::parse("EVIDENCE").is_err());
    }

    #[test]
    fn gameplay_keeps_controls_interactive() {
        assert!(interactive_for_mode(PanelId::Controls, "edit").unwrap());
        assert!(interactive_for_mode(PanelId::Controls, "gameplay").unwrap());
        assert!(!interactive_for_mode(PanelId::Maps, "gameplay").unwrap());
        assert!(interactive_for_mode(PanelId::Controls, "paused").is_err());
    }

    #[test]
    fn stable_ipc_command_contract_is_complete_and_panel_qualified() {
        assert_eq!(STABLE_PANEL_COMMANDS.len(), 19);
        assert!(STABLE_PANEL_COMMANDS
            .iter()
            .take(14)
            .all(|command| command.starts_with("panel_")));
        assert_eq!(
            STABLE_PANEL_COMMANDS.last(),
            Some(&"overlay_get_interaction_rescue_status")
        );
    }

    #[test]
    fn physical_bounds_reject_invalid_and_unbounded_values() {
        let good = PhysicalRect {
            x: -100,
            y: 20,
            width: 360,
            height: 420,
        };
        assert_eq!(validate_rect(good, "test"), Ok(good));
        assert!(validate_rect(PhysicalRect { width: 0, ..good }, "test").is_err());
        assert!(validate_rect(
            PhysicalRect {
                x: -10_000_001,
                ..good
            },
            "test"
        )
        .is_err());
        assert!(validate_rect(
            PhysicalRect {
                x: 9_999_900,
                ..good
            },
            "test"
        )
        .is_err());
        assert_eq!(
            validate_rect(
                PhysicalRect {
                    x: MIN_VIRTUAL_COORDINATE as i32,
                    y: MAX_VIRTUAL_COORDINATE as i32 - 1,
                    width: 1,
                    height: 1,
                },
                "test"
            ),
            Ok(PhysicalRect {
                x: MIN_VIRTUAL_COORDINATE as i32,
                y: MAX_VIRTUAL_COORDINATE as i32 - 1,
                width: 1,
                height: 1,
            })
        );
        for rect in [
            PhysicalRect { width: -1, ..good },
            PhysicalRect { height: -1, ..good },
            PhysicalRect {
                x: MAX_VIRTUAL_COORDINATE as i32,
                ..good
            },
            PhysicalRect {
                y: MIN_VIRTUAL_COORDINATE as i32 - 1,
                ..good
            },
        ] {
            assert!(validate_rect(rect, "test").is_err());
        }
    }

    #[test]
    fn vertical_resize_preserves_horizontal_geometry_and_clamps_dpi_minimum() {
        let monitor = LayoutMonitor {
            id: Some("primary".into()),
            work_area: PhysicalRect {
                x: 0,
                y: 0,
                width: 1920,
                height: 1040,
            },
            dpi: 144.0,
        };
        let resized = vertical_resize_rect(
            PhysicalRect {
                x: 100,
                y: -1_000,
                width: 320,
                height: 1,
            },
            PanelId::TimerHunt,
            &monitor,
        )
        .unwrap();
        assert_eq!(resized.x, 100);
        assert_eq!(resized.width, 320);
        assert_eq!(resized.height, 360);
        assert_eq!(resized.y, 36);
    }

    #[test]
    fn two_axis_resize_keeps_edge_clamping_range_valid() {
        let monitor = LayoutMonitor {
            id: Some("primary".into()),
            work_area: PhysicalRect {
                x: 0,
                y: 0,
                width: 1920,
                height: 1040,
            },
            dpi: 96.0,
        };
        let resized = panel_resize_rect(
            PhysicalRect {
                x: 100,
                y: 100,
                width: 10_000,
                height: 10_000,
            },
            PanelId::Maps,
            &monitor,
        )
        .unwrap();
        assert_eq!(
            resized,
            PhysicalRect {
                x: 100,
                y: 100,
                width: 1796,
                height: 916
            }
        );
    }

    #[test]
    fn two_axis_resize_returns_a_stable_rect_at_the_edge() {
        let monitor = LayoutMonitor {
            id: Some("primary".into()),
            work_area: PhysicalRect {
                x: 0,
                y: 0,
                width: 1920,
                height: 1040,
            },
            dpi: 96.0,
        };
        let edge = PhysicalRect {
            x: 24,
            y: 24,
            width: 1872,
            height: 992,
        };
        assert_eq!(panel_resize_rect(edge, PanelId::Maps, &monitor), Ok(edge));
    }

    #[test]
    fn monitor_validation_rejects_bad_work_areas_and_dpi() {
        let base = LayoutMonitor {
            id: Some("primary".into()),
            work_area: PhysicalRect {
                x: 0,
                y: 0,
                width: 1920,
                height: 1040,
            },
            dpi: 96.0,
        };
        assert!(validate_monitor(&base, "test").is_ok());
        assert!(validate_monitor(
            &LayoutMonitor {
                id: Some("  ".into()),
                ..base.clone()
            },
            "test"
        )
        .is_err());
        for dpi in [f64::NAN, f64::INFINITY, 47.9, 768.1] {
            assert!(validate_monitor(
                &LayoutMonitor {
                    dpi,
                    ..base.clone()
                },
                "test"
            )
            .is_err());
        }
        assert!(validate_monitor(
            &LayoutMonitor {
                work_area: PhysicalRect {
                    width: 0,
                    ..base.work_area
                },
                ..base
            },
            "test"
        )
        .is_err());
    }

    #[test]
    fn serde_rejects_fractional_and_non_finite_rectangles() {
        for value in [
            r#"{"x":0.5,"y":0,"width":10,"height":10}"#,
            r#"{"x":NaN,"y":0,"width":10,"height":10}"#,
            r#"{"x":0,"y":0,"width":10,"height":Infinity}"#,
        ] {
            assert!(serde_json::from_str::<PhysicalRect>(value).is_err());
        }
    }

    #[test]
    fn layout_validation_requires_all_seven_matching_panel_records() {
        let monitor = LayoutMonitor {
            id: Some("primary".into()),
            work_area: PhysicalRect {
                x: 0,
                y: 0,
                width: 1920,
                height: 1040,
            },
            dpi: 96.0,
        };
        let panel = |id: &str| PanelLayout {
            id: id.into(),
            visible: true,
            collapsed: false,
            bounds: PhysicalRect {
                x: 24,
                y: 24,
                width: 320,
                height: 160,
            },
            expanded_bounds: PhysicalRect {
                x: 24,
                y: 24,
                width: 320,
                height: 160,
            },
            z_index: 0,
        };
        let panels = PANEL_IDS
            .into_iter()
            .map(|id| (id.into(), panel(id)))
            .collect();
        let document = LayoutDocumentV2 {
            schema_version: LAYOUT_SCHEMA_VERSION,
            monitor,
            panels,
        };
        assert!(validate_layout(document).is_ok());
    }

    #[test]
    fn layout_validation_rejects_missing_extra_and_duplicate_panel_records() {
        let monitor = LayoutMonitor {
            id: Some("primary".into()),
            work_area: PhysicalRect {
                x: 0,
                y: 0,
                width: 1920,
                height: 1040,
            },
            dpi: 96.0,
        };
        let panel = |id: &str| PanelLayout {
            id: id.into(),
            visible: true,
            collapsed: false,
            bounds: PhysicalRect {
                x: 24,
                y: 24,
                width: 320,
                height: 160,
            },
            expanded_bounds: PhysicalRect {
                x: 24,
                y: 24,
                width: 320,
                height: 160,
            },
            z_index: 0,
        };
        let document = || LayoutDocumentV2 {
            schema_version: LAYOUT_SCHEMA_VERSION,
            monitor: monitor.clone(),
            panels: PANEL_IDS
                .into_iter()
                .map(|id| (id.into(), panel(id)))
                .collect(),
        };

        let mut missing = document();
        missing.panels.remove("bpm");
        assert!(validate_layout(missing).is_err());

        let mut extra = document();
        extra.panels.remove("bpm");
        extra.panels.insert("other".into(), panel("other"));
        assert!(validate_layout(extra).is_err());

        let mut mismatched = document();
        mismatched.panels.insert("bpm".into(), panel("timer-hunt"));
        assert!(validate_layout(mismatched).is_err());
    }

    #[test]
    fn tauri_config_declares_only_hidden_controller_and_seven_panel_windows() {
        let config: serde_json::Value =
            serde_json::from_str(include_str!("../tauri.conf.json")).unwrap();
        let windows = config["app"]["windows"].as_array().unwrap();
        let labels: Vec<&str> = windows
            .iter()
            .map(|window| window["label"].as_str().unwrap())
            .collect();
        assert_eq!(
            labels,
            vec![
                "main",
                "panel-evidence",
                "panel-timer-hunt",
                "panel-timer-incense",
                "panel-timer-cooldown",
                "panel-bpm",
                "panel-controls",
                "panel-maps"
            ]
        );
        let main = &windows[0];
        assert_eq!(main["visible"], false);
        assert_eq!(main["width"], 1);
        assert_eq!(main["height"], 1);
        for window in windows.iter().skip(1) {
            assert_eq!(window["alwaysOnTop"], true);
            assert_eq!(window["decorations"], false);
            assert_eq!(window["transparent"], true);
            assert_eq!(window["visible"], false);
            assert_eq!(window["skipTaskbar"], true);
            assert_eq!(window["shadow"], false);
        }
    }

    #[test]
    fn native_bootstrap_without_layout_materializes_visible_seven_panel_default() {
        let monitor = LayoutMonitor {
            id: Some("primary".into()),
            work_area: PhysicalRect {
                x: 0,
                y: 0,
                width: 1920,
                height: 1040,
            },
            dpi: 96.0,
        };
        let (document, should_persist) =
            resolve_bootstrap_layout(None, &monitor, std::slice::from_ref(&monitor));

        assert!(should_persist);
        assert_eq!(document.monitor, monitor);
        assert_eq!(document.panels.len(), PANEL_IDS.len());
        for (index, id) in PANEL_IDS.into_iter().enumerate() {
            let panel = &document.panels[id];
            assert!(panel.visible);
            assert!(!panel.collapsed);
            assert_eq!(panel.z_index, index as i32);
            assert_eq!(panel.bounds, panel.expanded_bounds);
            assert!(panel.bounds.x >= monitor.work_area.x);
            assert!(panel.bounds.y >= monitor.work_area.y);
        }
    }

    #[test]
    fn native_bootstrap_normalizes_saved_bounds_to_current_monitor() {
        let monitor = LayoutMonitor {
            id: Some("primary".into()),
            work_area: PhysicalRect {
                x: 0,
                y: 0,
                width: 1920,
                height: 1040,
            },
            dpi: 96.0,
        };
        let mut saved = native_default_layout(&monitor);
        saved.monitor.id = Some("removed-monitor".into());
        saved.panels.get_mut("evidence").unwrap().bounds.x = 20_000;
        saved.panels.get_mut("evidence").unwrap().expanded_bounds.x = 20_000;
        let bytes = serde_json::to_vec(&saved).unwrap();

        let (document, should_persist) =
            resolve_bootstrap_layout(Some(&bytes), &monitor, std::slice::from_ref(&monitor));

        assert!(should_persist);
        assert_eq!(document.monitor, monitor);
        assert_eq!(
            document.panels["evidence"].bounds,
            native_default_layout(&monitor).panels["evidence"].bounds
        );
    }

    #[test]
    fn native_bootstrap_preserves_saved_bounds_on_a_connected_secondary_monitor() {
        let primary = LayoutMonitor {
            id: Some("primary".into()),
            work_area: PhysicalRect {
                x: 0,
                y: 0,
                width: 1920,
                height: 1040,
            },
            dpi: 96.0,
        };
        let secondary = LayoutMonitor {
            id: Some("secondary".into()),
            work_area: PhysicalRect {
                x: 1920,
                y: 0,
                width: 1920,
                height: 1080,
            },
            dpi: 96.0,
        };
        let mut saved = native_default_layout(&primary);
        let controls = saved.panels.get_mut("controls").unwrap();
        controls.bounds = PhysicalRect {
            x: 2000,
            y: 100,
            width: 480,
            height: 240,
        };
        controls.expanded_bounds = controls.bounds;
        let saved_controls_bounds = controls.bounds;
        let bytes = serde_json::to_vec(&saved).unwrap();

        let (document, should_persist) =
            resolve_bootstrap_layout(Some(&bytes), &primary, &[primary.clone(), secondary]);

        assert!(!should_persist);
        assert_eq!(document.panels["controls"].bounds, saved_controls_bounds);
        assert_eq!(
            document.panels["controls"].expanded_bounds,
            saved_controls_bounds
        );
    }

    #[test]
    fn all_hidden_recovery_rollback_restores_runtime_and_layout_visibility() {
        let monitor = LayoutMonitor {
            id: Some("primary".into()),
            work_area: PhysicalRect {
                x: 0,
                y: 0,
                width: 1920,
                height: 1040,
            },
            dpi: 96.0,
        };
        let state = PanelWindowState::default();
        let mut previous = native_default_layout(&monitor);
        previous.panels.get_mut("controls").unwrap().visible = false;
        sync_layout_state(&state, previous.clone()).unwrap();
        update_panel_and_layout(&state, PanelId::Controls, |runtime, layout| {
            runtime.visible = true;
            runtime.interactive = true;
            runtime.always_on_top = true;
            if let Some(panel) = layout {
                panel.visible = true;
            }
        })
        .unwrap();

        restore_panel_recovery_state(
            &state,
            PanelId::Controls,
            Some(&previous),
            false,
            true,
            true,
        )
        .unwrap();

        let snapshot = panel_state_snapshot(&state).unwrap();
        assert!(!snapshot.panels["controls"].visible);
        assert!(!snapshot.layout.unwrap().panels["controls"].visible);
    }

    #[test]
    fn moved_panel_position_updates_final_and_expanded_bounds() {
        let monitor = LayoutMonitor {
            id: Some("primary".into()),
            work_area: PhysicalRect {
                x: 0,
                y: 0,
                width: 1920,
                height: 1040,
            },
            dpi: 96.0,
        };
        let panel = |id: &str| PanelLayout {
            id: id.into(),
            visible: true,
            collapsed: id == "controls",
            bounds: PhysicalRect {
                x: 100,
                y: 200,
                width: 320,
                height: if id == "controls" { 32 } else { 160 },
            },
            expanded_bounds: PhysicalRect {
                x: 100,
                y: 200,
                width: 320,
                height: 160,
            },
            z_index: 0,
        };
        let mut document = LayoutDocumentV2 {
            schema_version: LAYOUT_SCHEMA_VERSION,
            monitor,
            panels: PANEL_IDS
                .into_iter()
                .map(|id| (id.into(), panel(id)))
                .collect(),
        };

        let moved = apply_moved_position(
            &mut document,
            PanelId::Controls,
            PhysicalPosition::new(640, 720),
        );

        assert_eq!(moved.panels["controls"].bounds.x, 640);
        assert_eq!(moved.panels["controls"].bounds.y, 720);
        assert_eq!(moved.panels["controls"].expanded_bounds.x, 640);
        assert_eq!(moved.panels["controls"].expanded_bounds.y, 720);
        assert_eq!(moved.panels["evidence"].bounds.x, 100);
    }

    #[test]
    fn raising_panel_z_index_is_bounded_and_deterministic() {
        let monitor = LayoutMonitor {
            id: Some("primary".into()),
            work_area: PhysicalRect {
                x: 0,
                y: 0,
                width: 1920,
                height: 1040,
            },
            dpi: 96.0,
        };
        let mut document = LayoutDocumentV2 {
            schema_version: LAYOUT_SCHEMA_VERSION,
            monitor,
            panels: PANEL_IDS
                .into_iter()
                .enumerate()
                .map(|(index, id)| {
                    (
                        id.into(),
                        PanelLayout {
                            id: id.into(),
                            visible: true,
                            collapsed: false,
                            bounds: PhysicalRect {
                                x: 10,
                                y: 10,
                                width: 100,
                                height: 100,
                            },
                            expanded_bounds: PhysicalRect {
                                x: 10,
                                y: 10,
                                width: 100,
                                height: 100,
                            },
                            z_index: index as i32,
                        },
                    )
                })
                .collect(),
        };

        raise_panel_z_index(&mut document, PanelId::Evidence);
        assert_eq!(document.panels["evidence"].z_index, 7);
        assert_eq!(document.panels["controls"].z_index, 5);

        for (index, id) in PANEL_IDS.into_iter().enumerate() {
            document.panels.get_mut(id).unwrap().z_index = 1_000_000 - index as i32;
        }
        raise_panel_z_index(&mut document, PanelId::Bpm);
        assert_eq!(document.panels["bpm"].z_index, 6);
        assert_eq!(document.panels["maps"].z_index, 0);
        assert_eq!(document.panels["controls"].z_index, 1);
        assert_eq!(document.panels["timer-hunt"].z_index, 4);
        assert_eq!(document.panels["evidence"].z_index, 5);
    }

    #[test]
    fn layout_json_rejects_unknown_fields() {
        let unknown = r#"{"x":1}"#;
        assert!(serde_json::from_str::<PhysicalRect>(unknown).is_err());
    }
}
