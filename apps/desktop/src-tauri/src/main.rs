#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use tauri::{Emitter, PhysicalPosition, Window};

const OPACITY_EVENT: &str = "overlay-opacity-changed";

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

fn main() {
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![
            overlay_show,
            overlay_hide,
            overlay_set_always_on_top,
            overlay_set_click_through,
            overlay_set_opacity,
            overlay_set_position,
            overlay_reset_position,
        ])
        .run(tauri::generate_context!())
        .expect("error while running Phasmo Overlay");
}

#[cfg(test)]
mod tests {
    use super::validate_opacity;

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
}
