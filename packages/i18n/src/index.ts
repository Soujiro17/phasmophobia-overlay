import type { Evidence, EvidenceKind, EvidenceState, Ghost, Locale } from "@phasmo/domain";

export const I18N_PACKAGE = "@phasmo/i18n" as const;
export const supportedLocales = ["en", "es"] as const;
export type TranslationLocale = (typeof supportedLocales)[number];

export const messages = {
  en: {
    "app.eyebrow": "Offline investigation companion",
    "app.ready": "Foundation shell ready.",
    "app.loading": "Loading local investigation data…",
    "app.fullJournal": "Full Journal",
    "app.compactHud": "Compact HUD",
    "app.reset": "Reset",
    "app.resetInvestigation": "Reset investigation",
    "app.dismiss": "Dismiss",
    "app.retry": "Retry",
    "app.attention": "Something needs attention.",
    "nav.label": "Investigation panels",
    "nav.journal": "Journal",
    "nav.hud": "HUD",
    "nav.maps": "Maps",
    "nav.settings": "Settings",
    "settings.title": "Settings",
    "settings.description": "Personalize the overlay. Changes are saved locally.",
    "settings.locale": "Language",
    "settings.english": "English",
    "settings.spanish": "Español",
    "settings.theme": "Theme",
    "settings.dark": "Dark",
    "settings.light": "Light",
    "settings.system": "System",
    "settings.opacity": "Overlay opacity",
    "settings.scale": "Overlay scale",
    "settings.clickThrough": "Click-through by default",
    "settings.reducedMotion": "Reduce motion",
    "settings.highContrast": "High contrast",
    "settings.volume": "Audio volume",
    "settings.footsteps": "Footstep type",
    "settings.wood": "Wood",
    "settings.concrete": "Concrete",
    "settings.carpet": "Carpet",
    "settings.timerAudio": "Timer audio",
    "settings.autoCooldown": "Auto cooldown",
    "settings.bpmPrecision": "BPM precision",
    "settings.selectedMap": "Selected map ID",
    "settings.displayMode": "Display mode",
    "settings.windowed": "Windowed",
    "settings.borderless": "Borderless",
    "settings.hotkeys": "Hotkeys",
    "settings.hideEvidence": "Show/hide evidence panel",
    "settings.hideTimerHunt": "Show/hide hunt timer panel",
    "settings.hideTimerIncense": "Show/hide incense timer panel",
    "settings.hideTimerCooldown": "Show/hide cooldown timer panel",
    "settings.hideBpm": "Show/hide BPM panel",
    "settings.hideControls": "Show/hide controls panel",
    "settings.hideMaps": "Show/hide maps panel",
    "settings.startHunt": "Start hunt timer",
    "settings.stopHunt": "Stop hunt timer",
    "settings.resetHunt": "Reset hunt timer",
    "settings.stopIncense": "Stop incense",
    "settings.resetIncense": "Reset incense",
    "settings.stopCooldown": "Stop cooldown",
    "settings.resetCooldown": "Reset cooldown",
    "settings.startBpm": "Start BPM",
    "settings.stopBpm": "Stop BPM",
    "settings.toggleOverlay": "Show/hide all panels",
    "settings.toggleInteraction": "Toggle interaction",
    "settings.startStopHunt": "Start/stop hunt",
    "settings.startIncense": "Start incense",
    "settings.startCooldown": "Start cooldown",
    "settings.bpmTap": "Tap BPM",
    "settings.resetBpm": "Reset BPM",
    "settings.reset": "Reset all settings",
    "settings.resetDescription": "Restore safe defaults and clear saved preferences.",
    "settings.saved": "Settings saved",
    "journal.eyebrow": "Ghost journal",
    "journal.title": "Candidates",
    "journal.search": "Search ghosts",
    "journal.searchPlaceholder": "Search by name or ID",
    "journal.expandAll": "Expand all",
    "journal.collapseAll": "Collapse all",
    "journal.resetEvidence": "Reset evidence",
    "evidence.eyebrow": "Investigation input",
    "evidence.title": "Evidence",
    "evidence.help": "Cycle each item through unknown, confirmed, and rejected.",
    "evidence.confirmed": "confirmed",
    "evidence.unknown": "Unknown",
    "evidence.confirmedState": "Confirmed",
    "evidence.rejected": "Rejected",
    "hud.live": "Live investigation",
    "hud.drag": "Drag panel",
    "hud.candidates": "Candidates",
    "hud.evidence": "Evidence",
    "hud.noEvidence": "No evidence selected",
    "hud.startBpm": "Start BPM",
    "hud.tapBpm": "Tap BPM",
    "hud.stopBpm": "Stop BPM",
    "hud.panelDisplay": "Panel display",
    "timer.incense": "Incense",
    "timer.cooldown": "Cooldown",
    "timer.hunt": "Hunt",
    "timer.start": "Start",
    "timer.stop": "Stop",
    "maps.eyebrow": "Offline tool",
    "maps.localOnly": "Local only",
    "maps.title": "Maps",
    "maps.label": "Map",
    "maps.unavailable": "Maps unavailable",
    "maps.empty": "No local map data is available.",
    "zero.eyebrow": "Observation mode",
    "zero.title": "Zero Evidence",
    "zero.filtersOff": "Evidence filters off",
    "zero.enter": "Enter Zero Evidence",
    "zero.exit": "Exit Zero Evidence",
    "zero.noObservations": "No observations yet.",
    "common.select": "Select",
    "common.selected": "Selected",
    "common.deselect": "Deselect",
    "common.expand": "Expand",
    "common.collapse": "Collapse",
    "common.speed": "Speed",
    "common.huntSanity": "Hunt sanity",
    "common.abilities": "Abilities",
    "common.behaviors": "Behaviors",
    "common.tells": "Tells",
    "common.confirmationTests": "Confirmation tests",
    "common.eliminationTests": "Elimination tests",
    "common.tips": "Tips",
    "common.noCandidates": "No candidates",
    "panel.evidence": "Evidence panel",
    "panel.timers": "Timers panel",
    "panel.bpm": "BPM panel",
    "panel.controls": "Controls panel",
    "panel.move": "Move panel",
    "panel.collapse": "Collapse panel",
    "panel.expand": "Expand panel",
    "panel.hide": "Hide panel",
    "panel.show": "Show panel",
    "panel.recovery": "Panel recovery",
    "panel.recoveryShowControls": "Show controls to recover the overlay",
    "panel.recoveryShowAll": "Show all panels",
    "panel.recoveryFailed": "Panel recovery failed. Retry or reset the layout.",
    "evidence.kind.standard": "Standard",
    "evidence.kind.forced": "Forced",
    "evidence.kind.special": "Special",
    "evidence.state.unknown": "Unknown",
    "evidence.state.confirmed": "Confirmed",
    "evidence.state.rejected": "Rejected",
    "ghost.status.candidate": "Candidate",
    "ghost.status.eliminated": "Eliminated",
    "ghost.status.selected": "Selected ghost",
    "ghost.status.guessed": "Guessed",
    "ghost.status.select": "Select ghost",
    "ghost.status.deselect": "Deselect ghost",
    "timer.status.idle": "Ready",
    "timer.status.running": "Running",
    "timer.status.paused": "Paused",
    "timer.status.completed": "Completed",
    "timer.elapsed": "Elapsed {{value}}",
    "bpm.title": "Ghost speed",
    "bpm.start": "Start BPM",
    "bpm.tap": "Tap BPM",
    "bpm.stop": "Stop BPM",
    "bpm.reset": "Reset BPM",
    "bpm.waiting": "Waiting for taps",
    "bpm.error": "BPM audio failed. Check the audio source and retry.",
    "controls.title": "Overlay controls",
    "controls.showPanel": "Show {{panel}} panel",
    "controls.hidePanel": "Hide {{panel}} panel",
    "controls.rescue": "Rescue interaction",
    "controls.resetLayout": "Reset layout",
    "controls.gameplay": "Gameplay mode",
    "controls.edit": "Edit mode",
    "audio.muted": "Mute audio",
    "audio.preview": "Preview footsteps",
    "audio.previewGhost": "Hear {{ghost}} footsteps",
    "audio.stop": "Stop footsteps",
    "audio.previewFailed": "Footstep preview failed. Retry or check audio settings.",
  },
  es: {
    "app.eyebrow": "Compañero de investigación sin conexión",
    "app.ready": "Estructura base lista.",
    "app.loading": "Cargando datos locales de investigación…",
    "app.fullJournal": "Diario completo",
    "app.compactHud": "HUD compacto",
    "app.reset": "Restablecer",
    "app.resetInvestigation": "Restablecer investigación",
    "app.dismiss": "Cerrar",
    "app.retry": "Reintentar",
    "app.attention": "Algo requiere atención.",
    "nav.label": "Paneles de investigación",
    "nav.journal": "Diario",
    "nav.hud": "HUD",
    "nav.maps": "Mapas",
    "nav.settings": "Ajustes",
    "settings.title": "Ajustes",
    "settings.description": "Personaliza la superposición. Los cambios se guardan localmente.",
    "settings.locale": "Idioma",
    "settings.english": "English",
    "settings.spanish": "Español",
    "settings.theme": "Tema",
    "settings.dark": "Oscuro",
    "settings.light": "Claro",
    "settings.system": "Sistema",
    "settings.opacity": "Opacidad de la superposición",
    "settings.scale": "Escala de la superposición",
    "settings.clickThrough": "Permitir clicks al juego por defecto",
    "settings.reducedMotion": "Reducir movimiento",
    "settings.highContrast": "Alto contraste",
    "settings.volume": "Volumen de audio",
    "settings.footsteps": "Tipo de pisada",
    "settings.wood": "Madera",
    "settings.concrete": "Concreto",
    "settings.carpet": "Alfombra",
    "settings.timerAudio": "Audio de temporizadores",
    "settings.autoCooldown": "Enfriamiento automático",
    "settings.bpmPrecision": "Precisión de BPM",
    "settings.selectedMap": "ID de mapa seleccionado",
    "settings.displayMode": "Modo de pantalla",
    "settings.windowed": "Ventana",
    "settings.borderless": "Sin bordes",
    "settings.hotkeys": "Atajos de teclado",
    "settings.hideEvidence": "Mostrar/ocultar panel de evidencias",
    "settings.hideTimerHunt": "Mostrar/ocultar panel del temporizador de cacería",
    "settings.hideTimerIncense": "Mostrar/ocultar panel del temporizador de incienso",
    "settings.hideTimerCooldown": "Mostrar/ocultar panel del temporizador de enfriamiento",
    "settings.hideBpm": "Mostrar/ocultar panel de BPM",
    "settings.hideControls": "Mostrar/ocultar panel de controles",
    "settings.hideMaps": "Mostrar/ocultar panel de mapas",
    "settings.startHunt": "Iniciar temporizador de cacería",
    "settings.stopHunt": "Detener temporizador de cacería",
    "settings.resetHunt": "Restablecer temporizador de cacería",
    "settings.stopIncense": "Detener incienso",
    "settings.resetIncense": "Restablecer incienso",
    "settings.stopCooldown": "Detener enfriamiento",
    "settings.resetCooldown": "Restablecer enfriamiento",
    "settings.startBpm": "Iniciar BPM",
    "settings.stopBpm": "Detener BPM",
    "settings.toggleOverlay": "Mostrar/ocultar todos los paneles",
    "settings.toggleInteraction": "Alternar interacción",
    "settings.startStopHunt": "Iniciar/detener cacería",
    "settings.startIncense": "Iniciar incienso",
    "settings.startCooldown": "Iniciar enfriamiento",
    "settings.bpmTap": "Marcar BPM",
    "settings.resetBpm": "Restablecer BPM",
    "settings.reset": "Restablecer todos los ajustes",
    "settings.resetDescription": "Restaura valores seguros y borra preferencias guardadas.",
    "settings.saved": "Ajustes guardados",
    "journal.eyebrow": "Diario de fantasmas",
    "journal.title": "Candidatos",
    "journal.search": "Buscar fantasmas",
    "journal.searchPlaceholder": "Buscar por nombre o ID",
    "journal.expandAll": "Expandir todo",
    "journal.collapseAll": "Contraer todo",
    "journal.resetEvidence": "Restablecer evidencias",
    "evidence.eyebrow": "Entrada de investigación",
    "evidence.title": "Evidencia",
    "evidence.help": "Cambia cada elemento entre desconocido, confirmado y rechazado.",
    "evidence.confirmed": "confirmadas",
    "evidence.unknown": "Desconocida",
    "evidence.confirmedState": "Confirmada",
    "evidence.rejected": "Rechazada",
    "hud.live": "Investigación en vivo",
    "hud.drag": "Arrastrar panel",
    "hud.candidates": "Candidatos",
    "hud.evidence": "Evidencia",
    "hud.noEvidence": "Sin evidencia seleccionada",
    "hud.startBpm": "Iniciar BPM",
    "hud.tapBpm": "Marcar BPM",
    "hud.stopBpm": "Detener BPM",
    "hud.panelDisplay": "Pantalla del panel",
    "timer.incense": "Incienso",
    "timer.cooldown": "Enfriamiento",
    "timer.hunt": "Cacería",
    "timer.start": "Iniciar",
    "timer.stop": "Detener",
    "maps.eyebrow": "Herramienta sin conexión",
    "maps.localOnly": "Sólo local",
    "maps.title": "Mapas",
    "maps.label": "Mapa",
    "maps.unavailable": "Mapas no disponibles",
    "maps.empty": "No hay datos de mapas locales.",
    "zero.eyebrow": "Modo observación",
    "zero.title": "Cero evidencias",
    "zero.filtersOff": "Filtros de evidencia desactivados",
    "zero.enter": "Entrar en cero evidencias",
    "zero.exit": "Salir de cero evidencias",
    "zero.noObservations": "Aún no hay observaciones.",
    "common.select": "Seleccionar",
    "common.selected": "Seleccionado",
    "common.deselect": "Deseleccionar",
    "common.expand": "Expandir",
    "common.collapse": "Contraer",
    "common.speed": "Velocidad",
    "common.huntSanity": "Cordura de cacería",
    "common.abilities": "Habilidades",
    "common.behaviors": "Comportamientos",
    "common.tells": "Señales",
    "common.confirmationTests": "Pruebas de confirmación",
    "common.eliminationTests": "Pruebas de eliminación",
    "common.tips": "Consejos",
    "common.noCandidates": "Sin candidatos",
    "panel.evidence": "Panel de evidencias",
    "panel.timers": "Panel de temporizadores",
    "panel.bpm": "Panel de BPM",
    "panel.controls": "Panel de controles",
    "panel.move": "Mover panel",
    "panel.collapse": "Contraer panel",
    "panel.expand": "Expandir panel",
    "panel.hide": "Ocultar panel",
    "panel.show": "Mostrar panel",
    "panel.recovery": "Recuperación de paneles",
    "panel.recoveryShowControls": "Mostrar controles para recuperar la superposición",
    "panel.recoveryShowAll": "Mostrar todos los paneles",
    "panel.recoveryFailed": "No se pudo recuperar el panel. Reintenta o restablece el diseño.",
    "evidence.kind.standard": "Estándar",
    "evidence.kind.forced": "Forzada",
    "evidence.kind.special": "Especial",
    "evidence.state.unknown": "Desconocida",
    "evidence.state.confirmed": "Confirmada",
    "evidence.state.rejected": "Rechazada",
    "ghost.status.candidate": "Candidato",
    "ghost.status.eliminated": "Descartado",
    "ghost.status.selected": "Fantasma seleccionado",
    "ghost.status.guessed": "Adivinado",
    "ghost.status.select": "Seleccionar fantasma",
    "ghost.status.deselect": "Deseleccionar fantasma",
    "timer.status.idle": "Listo",
    "timer.status.running": "En curso",
    "timer.status.paused": "Pausado",
    "timer.status.completed": "Completado",
    "timer.elapsed": "Transcurrido {{value}}",
    "bpm.title": "Velocidad del fantasma",
    "bpm.start": "Iniciar BPM",
    "bpm.tap": "Marcar BPM",
    "bpm.stop": "Detener BPM",
    "bpm.reset": "Restablecer BPM",
    "bpm.waiting": "Esperando marcas",
    "bpm.error": "Falló el audio de BPM. Revisa la fuente de audio y reintenta.",
    "controls.title": "Controles de la superposición",
    "controls.showPanel": "Mostrar panel de {{panel}}",
    "controls.hidePanel": "Ocultar panel de {{panel}}",
    "controls.rescue": "Rescatar interacción",
    "controls.resetLayout": "Restablecer diseño",
    "controls.gameplay": "Modo de juego",
    "controls.edit": "Modo de edición",
    "audio.muted": "Silenciar audio",
    "audio.preview": "Previsualizar pisadas",
    "audio.previewGhost": "Escuchar los pasos de {{ghost}}",
    "audio.stop": "Detener pisadas",
    "audio.previewFailed": "Falló la previsualización. Revisa los ajustes de audio y reintenta.",
  },
} as const;

export type TranslationKey = keyof (typeof messages)["en"];
type MessageCatalog = Readonly<Record<TranslationKey, string>>;

export function assertCatalogParity(): true {
  const english = Object.keys(messages.en).sort();
  const spanish = Object.keys(messages.es).sort();
  if (JSON.stringify(english) !== JSON.stringify(spanish)) {
    throw new Error("Translation catalogs must contain the same keys");
  }
  return true;
}

export function createTranslator(locale: Locale | string = "en") {
  const selected: TranslationLocale = locale === "es" ? "es" : "en";
  const fallback: MessageCatalog = messages.en;
  const catalog: MessageCatalog = messages[selected];
  return (key: TranslationKey, values?: Readonly<Record<string, string | number>>): string => {
    let value = catalog[key] ?? fallback[key] ?? key;
    for (const [name, replacement] of Object.entries(values ?? {})) {
      value = value.replaceAll(`{{${name}}}`, String(replacement));
    }
    return value;
  };
}

export const FALLBACK_EVIDENCE_ICON_ASSET = "evidence-default" as const;
export const FALLBACK_GHOST_ICON_ASSET = "ghost-default" as const;

export type EvidenceDisplayModel = Readonly<{
  id: string;
  label: string;
  kind: EvidenceKind;
  kindLabel: string;
  iconAssetId: string;
  iconFallback: boolean;
}>;

export type GhostDisplayModel = Readonly<{
  id: string;
  label: string;
  iconAssetId: string;
  iconFallback: boolean;
}>;

const evidenceKindKeys: Record<EvidenceKind, TranslationKey> = {
  standard: "evidence.kind.standard",
  forced: "evidence.kind.forced",
  special: "evidence.kind.special",
};

export function getEvidenceDisplayModel(
  evidence: Evidence,
  locale: Locale | string = "en",
): EvidenceDisplayModel {
  const t = createTranslator(locale);
  return {
    id: evidence.id,
    label: evidence.name[locale === "es" ? "es" : "en"],
    kind: evidence.kind,
    kindLabel: t(evidenceKindKeys[evidence.kind]),
    iconAssetId: evidence.icon ?? FALLBACK_EVIDENCE_ICON_ASSET,
    iconFallback: evidence.icon === undefined,
  };
}

export function getGhostDisplayModel(
  ghost: Ghost,
  locale: Locale | string = "en",
): GhostDisplayModel {
  return {
    id: ghost.id,
    label: ghost.name[locale === "es" ? "es" : "en"],
    iconAssetId: ghost.icon ?? FALLBACK_GHOST_ICON_ASSET,
    iconFallback: ghost.icon === undefined,
  };
}

export function getEvidenceStateLabel(
  state: EvidenceState,
  locale: Locale | string = "en",
): string {
  return createTranslator(locale)(`evidence.state.${state}` as TranslationKey);
}

export function getPanelLabel(
  panel: "evidence" | "timers" | "bpm" | "controls",
  locale: Locale | string = "en",
): string {
  return createTranslator(locale)(`panel.${panel}` as TranslationKey);
}

export type OverlayDisplayCopy = Readonly<{
  panels: Readonly<Record<"evidence" | "timers" | "bpm" | "controls", string>>;
  evidenceStates: Readonly<Record<EvidenceState, string>>;
  ghostStatuses: Readonly<Record<"candidate" | "eliminated" | "selected" | "guessed", string>>;
  timerStatuses: Readonly<Record<"idle" | "running" | "paused" | "completed", string>>;
  actions: Readonly<
    Record<"select" | "deselect" | "expand" | "collapse" | "move" | "hide" | "show", string>
  >;
}>;

/** Resolve all shared overlay copy in one locale-safe display model. */
export function getOverlayDisplayCopy(locale: Locale | string = "en"): OverlayDisplayCopy {
  const t = createTranslator(locale);
  return {
    panels: {
      evidence: t("panel.evidence"),
      timers: t("panel.timers"),
      bpm: t("panel.bpm"),
      controls: t("panel.controls"),
    },
    evidenceStates: {
      unknown: t("evidence.state.unknown"),
      confirmed: t("evidence.state.confirmed"),
      rejected: t("evidence.state.rejected"),
    },
    ghostStatuses: {
      candidate: t("ghost.status.candidate"),
      eliminated: t("ghost.status.eliminated"),
      selected: t("ghost.status.selected"),
      guessed: t("ghost.status.guessed"),
    },
    timerStatuses: {
      idle: t("timer.status.idle"),
      running: t("timer.status.running"),
      paused: t("timer.status.paused"),
      completed: t("timer.status.completed"),
    },
    actions: {
      select: t("common.select"),
      deselect: t("common.deselect"),
      expand: t("common.expand"),
      collapse: t("common.collapse"),
      move: t("panel.move"),
      hide: t("panel.hide"),
      show: t("panel.show"),
    },
  };
}

export function formatDecimal(value: number, locale: Locale | string = "en"): string {
  return new Intl.NumberFormat(locale === "es" ? "es-ES" : "en-US", {
    maximumFractionDigits: 2,
  }).format(value);
}

export function getLocaleDirection(locale: Locale | string): "ltr" | "rtl" {
  return locale === "ar" || locale === "he" ? "rtl" : "ltr";
}

assertCatalogParity();
