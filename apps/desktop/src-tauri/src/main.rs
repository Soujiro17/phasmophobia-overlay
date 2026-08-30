#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use std::sync::Mutex;
use tauri::{Emitter, Manager, PhysicalPosition, Window};

const OPACITY_EVENT: &str = "overlay-opacity-changed";
const INTERACTION_RESCUE_EVENT: &str = "overlay-interaction-rescue";
const INTERACTION_RESCUE_SHORTCUT: &str = "ctrl+shift+i";

#[derive(Default)]
struct InteractionRescueRegistration {
    failure: Mutex<Option<String>>,
}

fn validate_opacity(value: f64) -> Result<f64, String> {
    if !value.is_finite() || !(0.0..=1.0).contains(&value) {
        return Err("opacity must be a finite number between 0 and 1".to_owned());
    }
    Ok(value)
}

#[tauri::command]
fn overlay_show(window: Window) -> Result<(), String> {
    window.show().map_err(|error| error.to_string())
}

#[tauri::command]
fn overlay_hide(window: Window) -> Result<(), String> {
    window.hide().map_err(|error| error.to_string())
}

#[tauri::command]
fn overlay_set_always_on_top(window: Window, value: bool) -> Result<(), String> {
    window
        .set_always_on_top(value)
        .map_err(|error| error.to_string())
}

#[tauri::command]
fn overlay_set_click_through(window: Window, value: bool) -> Result<(), String> {
    window
        .set_ignore_cursor_events(value)
        .map_err(|error| error.to_string())
}

/// Returns the optional rescue shortcut registration failure without making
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
    failure.map_or(Ok(()), Err)
}

#[tauri::command]
fn overlay_start_dragging(window: Window) -> Result<(), String> {
    window.start_dragging().map_err(|error| error.to_string())
}

/// Tauri 2 does not expose a cross-platform native opacity setter. The validated event
/// is the IPC seam for the renderer's CSS opacity until a platform-specific implementation
/// is selected; it intentionally does not claim OS-level opacity behavior.
#[tauri::command]
fn overlay_set_opacity(window: Window, value: f64) -> Result<(), String> {
    let value = validate_opacity(value)?;
    window
        .emit(OPACITY_EVENT, value)
        .map_err(|error| error.to_string())
}

#[tauri::command]
fn overlay_set_position(window: Window, x: i32, y: i32) -> Result<(), String> {
    window
        .set_position(PhysicalPosition::new(x, y))
        .map_err(|error| error.to_string())
}

#[tauri::command]
fn overlay_reset_position(window: Window) -> Result<(), String> {
    window.center().map_err(|error| error.to_string())
}

fn register_interaction_rescue<R: tauri::Runtime>(app: &tauri::AppHandle<R>) {
    use tauri_plugin_global_shortcut::{GlobalShortcutExt, ShortcutState};

    let result =
        app.global_shortcut()
            .on_shortcut(INTERACTION_RESCUE_SHORTCUT, |app, _shortcut, event| {
                if event.state != ShortcutState::Pressed {
                    return;
                }
                if let Some(window) = app.get_webview_window("main") {
                    let _ = window.set_always_on_top(true);
                    let _ = window.set_ignore_cursor_events(false);
                    let _ = window.set_focus();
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
    #[cfg(feature = "test-harness")]
    let builder = tauri::Builder::default().invoke_handler(tauri::generate_handler![
        overlay_show,
        overlay_hide,
        overlay_set_always_on_top,
        overlay_set_click_through,
        overlay_get_interaction_rescue_status,
        overlay_start_dragging,
        overlay_set_opacity,
        overlay_set_position,
        overlay_reset_position,
        test_harness_state,
        test_harness_scenario,
    ]);

    #[cfg(not(feature = "test-harness"))]
    let builder = tauri::Builder::default().invoke_handler(tauri::generate_handler![
        overlay_show,
        overlay_hide,
        overlay_set_always_on_top,
        overlay_set_click_through,
        overlay_get_interaction_rescue_status,
        overlay_start_dragging,
        overlay_set_opacity,
        overlay_set_position,
        overlay_reset_position,
    ]);

    builder
        .plugin(tauri_plugin_global_shortcut::Builder::new().build())
        .setup(|app| {
            app.manage(InteractionRescueRegistration::default());
            if let Some(window) = app.get_webview_window("main") {
                // Establish the safe Edit baseline before the renderer loads.
                let _ = window.set_always_on_top(true);
                let _ = window.set_ignore_cursor_events(false);
            }
            register_interaction_rescue(app.handle());
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error while running Phasmo Overlay");
}

#[cfg(test)]
mod tests {
    use super::validate_opacity;
    #[cfg(feature = "test-harness")]
    use super::{test_harness_scenario, test_harness_state};

    #[test]
    fn opacity_validation_accepts_boundaries() {
        assert_eq!(validate_opacity(0.0), Ok(0.0));
        assert_eq!(validate_opacity(1.0), Ok(1.0));
    }

    #[test]
    fn opacity_validation_rejects_invalid_values() {
        assert!(validate_opacity(-0.01).is_err());
        assert!(validate_opacity(1.01).is_err());
        assert!(validate_opacity(f64::NAN).is_err());
    }

    #[cfg(feature = "test-harness")]
    #[test]
    fn test_harness_rejects_unknown_scenarios() {
        assert!(test_harness_state().is_ok());
        assert!(test_harness_scenario("hunt-started".to_owned()).is_ok());
        assert!(test_harness_scenario("unknown".to_owned()).is_err());
    }
}
