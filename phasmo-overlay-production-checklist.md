# Phasmo Overlay v1.0 — Production Readiness Checklist

> Definition of Done para un agente con `/goal`.
>
> El proyecto **no debe declararse terminado** mientras exista un check P0 incompleto, un test rojo, coverage bajo los umbrales, un error de lint/typecheck/clippy, un E2E fallando, un asset/dato requerido faltante o una certificación manual pendiente.

---

## 0. Contrato de release

Considerar **v1.0 Production Ready** únicamente cuando:

- [ ] Todos los checks **P0** estén completos.
- [ ] `pnpm test` = 100% verde.
- [ ] `cargo test` = 100% verde.
- [ ] E2E renderer = 100% verde.
- [ ] E2E Tauri native Windows = 100% verde.
- [ ] Frontend coverage global:
  - [ ] Lines ≥ **95%**
  - [ ] Statements ≥ **95%**
  - [ ] Functions ≥ **95%**
  - [ ] Branches ≥ **90%**
- [ ] `CandidateEngine`, timers y BPM:
  - [ ] Lines = **100%**
  - [ ] Statements = **100%**
  - [ ] Functions = **100%**
  - [ ] Branches ≥ **98%**
- [ ] Rust application/domain:
  - [ ] Lines ≥ **90%**
  - [ ] Lógica crítica ≥ **95%**
- [ ] 0 errores TypeScript.
- [ ] 0 errores ESLint.
- [ ] 0 warnings Clippy permitidos en CI.
- [ ] `cargo fmt --check` verde.
- [ ] Todas las pruebas manuales Windows + Phasmophobia ejecutadas.
- [ ] 0 bugs abiertos Severity 1 / Severity 2.
- [ ] Instalador probado en una máquina limpia.
- [ ] Aplicación funcional sin Internet.
- [ ] Todos los datos/assets necesarios incluidos localmente.
- [ ] Build firmado para distribución pública.
- [ ] Resultado de QA guardado como artefacto.

### Estados de finalización permitidos

Si falta certificación manual con Phasmophobia:

```text
IMPLEMENTATION_COMPLETE
AUTOMATED_QA_COMPLETE
BLOCKED_MANUAL_GAME_CERTIFICATION
```

Sólo después de pasar QA manual:

```text
PRODUCTION_READY
```

---

# 1. Alcance P0 de v1.0

## Plataforma

- [ ] Windows 10 x64.
- [ ] Windows 11 x64.
- [ ] Soporte Phasmophobia en Windowed.
- [ ] Soporte Phasmophobia en Borderless Fullscreen.
- [ ] No prometer Exclusive Fullscreen mientras no se certifique.

## Overlay

- [ ] Ventana transparente.
- [ ] Sin borde.
- [ ] Always-on-top.
- [ ] Click-through.
- [ ] Modo interactivo.
- [ ] Toggle overlay mediante global hotkey.
- [ ] Toggle click-through mediante global hotkey.
- [ ] Opacidad configurable.
- [ ] Escala configurable.
- [ ] Posición persistente.
- [ ] Soporte multi-monitor.
- [ ] System tray.
- [ ] Reset de posición del overlay.
- [ ] Full Journal.
- [ ] Compact HUD.

---

# 2. Bootstrap del repositorio

## Estructura

```text
/
├── apps/
│   └── desktop/
│       ├── src/
│       └── src-tauri/
│
├── packages/
│   ├── domain/
│   ├── data/
│   ├── candidate-engine/
│   ├── timers/
│   ├── bpm/
│   ├── maps/
│   ├── i18n/
│   └── ui/
│
├── assets/
│   ├── icons/
│   ├── audio/
│   └── maps/
│
├── scripts/
│   ├── sync-data.ts
│   ├── sync-assets.ts
│   ├── validate-data.ts
│   └── generate-content-report.ts
│
├── tests/
│   ├── fixtures/
│   ├── integration/
│   ├── e2e/
│   └── manual/
│
└── docs/
    ├── architecture.md
    ├── data-model.md
    ├── testing.md
    └── test-runs/
```

## Stack

- [ ] Tauri 2.
- [ ] React.
- [ ] TypeScript `strict: true`.
- [ ] Vite.
- [ ] pnpm workspaces.
- [ ] ESLint.
- [ ] Prettier.
- [ ] Vitest.
- [ ] React Testing Library.
- [ ] `@testing-library/user-event`.
- [ ] WebDriverIO.
- [ ] `@wdio/tauri-service`.
- [ ] Rust stable.
- [ ] Clippy.
- [ ] `cargo-llvm-cov`.
- [ ] Zod o equivalente para runtime validation.
- [ ] GitHub Actions.
- [ ] `.editorconfig`.
- [ ] Conventional commits o equivalente.
- [ ] SemVer.
- [ ] lockfile obligatorio.

## Checks

- [ ] Compila todo el workspace.
- [ ] Test de importaciones entre packages.
- [ ] Test contra dependencias circulares críticas.
- [ ] CI falla ante TypeScript error.
- [ ] CI falla ante lint.
- [ ] CI falla ante formatting.
- [ ] CI falla si cae coverage.

---

# 3. Assets: descarga y empaquetado

## Manifest

Crear:

```text
assets-manifest.json
```

Cada asset:

- [ ] `id`
- [ ] `type`
- [ ] `source`
- [ ] `localPath`
- [ ] `sha256`
- [ ] `required`
- [ ] `permission`

## Sync

- [ ] Implementar `scripts/sync-assets.ts`.
- [ ] Descargar iconos permitidos.
- [ ] Descargar sonidos permitidos.
- [ ] Descargar footsteps.
- [ ] Descargar map assets autorizados.
- [ ] No hacer hotlink en producción.
- [ ] Sanitizar nombres.
- [ ] Evitar duplicados.
- [ ] Calcular SHA-256.
- [ ] Verificar MIME real.
- [ ] Fallar build ante asset P0 faltante.
- [ ] Generar `assets-report.json`.
- [ ] Guardar documentación del permiso.
- [ ] Confirmar que el permiso cubra redistribución dentro del instalador.

## Tests

- [ ] UT manifest parser.
- [ ] UT duplicate IDs.
- [ ] UT MIME validation.
- [ ] UT checksum validation.
- [ ] IT asset sync contra fixtures HTTP.
- [ ] IT corrupt asset → falla.
- [ ] IT missing required asset → build falla.
- [ ] E2E todos los iconos renderizan.
- [ ] E2E cada audio P0 puede reproducirse.
- [ ] E2E offline no solicita assets remotos.

---

# 4. Importación de información Phasmophobia

## Pipeline

- [ ] Crear `scripts/sync-data.ts`.
- [ ] Importar ghost data.
- [ ] Importar evidence data.
- [ ] Importar mapas.
- [ ] Importar languages.
- [ ] Registrar source version.
- [ ] Registrar fecha de extracción.
- [ ] Registrar checksum del payload.
- [ ] Transformar source payload → domain model.
- [ ] React no consume payload externo directamente.
- [ ] Guardar snapshot normalizado.
- [ ] App consume sólo snapshot local en v1.
- [ ] Build/runtime no depende de la web.
- [ ] Crear `pnpm content:sync`.

## Validación automática

- [ ] Ghost IDs únicos.
- [ ] Evidence IDs únicas.
- [ ] No references rotas.
- [ ] Toda evidence usada existe.
- [ ] Toda speed es numérica.
- [ ] `minSpeed <= maxSpeed`.
- [ ] Hunt sanity entre 0–100.
- [ ] Strings obligatorias no vacías.
- [ ] Ghosts tienen nombre.
- [ ] Ghosts tienen evidencias.
- [ ] Ghosts tienen información de velocidad.
- [ ] Ghosts tienen información de hunt.
- [ ] Behaviors tienen IDs únicos.
- [ ] Confirmation tests válidos.
- [ ] Elimination tests válidos.
- [ ] Mechanical data idéntica entre idiomas.
- [ ] Sólo textos pueden variar por locale.
- [ ] Schema runtime valida el 100% del contenido.
- [ ] Generar `content-validation-report.json`.

## Tests

- [ ] UT normalizer.
- [ ] UT schema.
- [ ] UT malformed ghost.
- [ ] UT malformed speed.
- [ ] UT invalid sanity.
- [ ] UT dangling evidence.
- [ ] UT localization merging.
- [ ] Property tests sobre contenido.
- [ ] Snapshot test dataset completo.
- [ ] IT source fixture → domain model.
- [ ] E2E arranque sólo con snapshot local.

---

# 5. Domain model

Implementar:

- [ ] `Ghost`.
- [ ] `Evidence`.
- [ ] `GhostSpeed`.
- [ ] `HuntSanity`.
- [ ] `GhostBehavior`.
- [ ] `GhostTell`.
- [ ] `GhostTest`.
- [ ] `GhostAbility`.
- [ ] `Difficulty`.
- [ ] `Investigation`.
- [ ] `Map`.
- [ ] `MapFloor`.
- [ ] `MapMarker`.
- [ ] `Timer`.
- [ ] `BpmMeasurement`.
- [ ] `AppSettings`.
- [ ] `OverlaySettings`.
- [ ] `HotkeySettings`.
- [ ] `ContentVersion`.

## Reglas

- [ ] No `any`.
- [ ] ESLint prohíbe `any`.
- [ ] Exhaustive switches.
- [ ] Runtime validation en boundaries.

---

# 6. DataProvider

```ts
interface PhasmoDataProvider {
  getGhosts(locale: Locale): Promise<Ghost[]>;
  getEvidences(locale: Locale): Promise<Evidence[]>;
  getMaps(locale: Locale): Promise<Map[]>;
  getMechanics(): Promise<GameMechanics>;
  getContentVersion(): Promise<ContentVersion>;
}
```

- [ ] `LocalDataProvider`.
- [ ] Interface desacoplada.
- [ ] React desconoce origen de datos.
- [ ] Preparado para `ApiDataProvider`.
- [ ] Errores tipados.

## Tests

- [ ] Contract test.
- [ ] LocalDataProvider completo.
- [ ] Missing locale fallback.
- [ ] Corrupted content produce error seguro.
- [ ] No network request generado.

---

# 7. Candidate Engine

Objetivo: cobertura prácticamente absoluta.

Input:

```text
InvestigationState
```

Output:

```text
CandidateResult[]
```

## Evidence

- [ ] Unknown.
- [ ] Confirmed.
- [ ] Rejected.
- [ ] Reset.
- [ ] Combinaciones múltiples.
- [ ] No candidates.
- [ ] All candidates.

## Game rules

- [ ] Difficulty.
- [ ] Número de evidencias.
- [ ] Forced evidence.
- [ ] Special evidence.
- [ ] Mimic.
- [ ] Nightmare.
- [ ] Insanity.
- [ ] Zero Evidence.
- [ ] Custom difficulty.
- [ ] Monkey Paw rules si entran en scope.
- [ ] Speed filters.
- [ ] Hunt sanity filters.
- [ ] LOS filter.
- [ ] No-LOS filter.
- [ ] Behavioral observations.
- [ ] Confirmation tests.
- [ ] Elimination tests.

## Propiedades

- [ ] Engine determinístico.
- [ ] Reset devuelve candidatos iniciales.
- [ ] Aplicar mismo filtro dos veces es idempotente.
- [ ] Orden visual no altera resultados.
- [ ] Serializar/deserializar conserva resultados.
- [ ] Agregar restricción no agrega candidatos salvo regla especial explícita.
- [ ] No muta input.
- [ ] No depende del UI.

## Tests

- [ ] Fixture por fantasma.
- [ ] Fixture por regla especial.
- [ ] Truth tables.
- [ ] Property tests con `fast-check`.
- [ ] Contradicciones.
- [ ] Boundary speed.
- [ ] Boundary sanity.
- [ ] Forced evidence.
- [ ] Mimic edge cases.
- [ ] Difficulty edge cases.
- [ ] 100% functions.
- [ ] 100% statements.
- [ ] ≥98% branches.

---

# 8. Evidence UI

- [ ] Mostrar todas las evidencias.
- [ ] Icono.
- [ ] Nombre localizado.
- [ ] Estado neutral.
- [ ] Estado encontrado.
- [ ] Estado descartado.
- [ ] Feedback visual.
- [ ] Mouse.
- [ ] Keyboard.
- [ ] Hotkeys opcionales.
- [ ] Candidate count instantáneo.
- [ ] Reset.

## Tests

- [ ] neutral → confirmed.
- [ ] confirmed → rejected.
- [ ] rejected → neutral.
- [ ] Engine recibe estado correcto.
- [ ] Candidate counter.
- [ ] Accessibility roles.
- [ ] E2E combinación de evidencias.
- [ ] E2E reset.

---

# 9. Ghost Journal

Cada ghost debe mostrar:

- [ ] Nombre.
- [ ] Evidencias.
- [ ] Forced/special evidence.
- [ ] Velocidad base.
- [ ] Velocidad mínima.
- [ ] Velocidad máxima.
- [ ] Velocidad alternativa.
- [ ] LOS acceleration.
- [ ] Hunt sanity.
- [ ] Sanity especial/rango.
- [ ] Abilities.
- [ ] Behaviors.
- [ ] Tells.
- [ ] Confirmation tests.
- [ ] Elimination tests.
- [ ] Tips.
- [ ] Zero Evidence information.
- [ ] Iconos.

## UI

- [ ] Compact card.
- [ ] Expanded card.
- [ ] Expand all.
- [ ] Collapse all.
- [ ] Search.
- [ ] Sort.
- [ ] Candidate.
- [ ] Eliminated.
- [ ] Guessed.
- [ ] Selected ghost.

## Tests

- [ ] Unit component tests.
- [ ] Cada field condicional.
- [ ] Missing optional values.
- [ ] Long translated strings.
- [ ] Search accent-insensitive.
- [ ] Search case-insensitive.
- [ ] E2E expand/collapse.
- [ ] E2E select/eliminate/restore.
- [ ] Visual snapshots.

---

# 10. Zero Evidence Mode

- [ ] Speed observation.
- [ ] LOS observation.
- [ ] Hunt sanity observation.
- [ ] Behavioral observation.
- [ ] Confirmation tests.
- [ ] Elimination tests.
- [ ] Compatible candidates.
- [ ] Explicación de por qué un candidato permanece.
- [ ] Explicación de por qué uno fue eliminado.

Ejemplo:

```text
Oni
✓ velocidad compatible
✓ acelera con LOS
✕ comportamiento incompatible
```

## Tests

- [ ] Cada predicate.
- [ ] Combinaciones.
- [ ] Candidate reasoning.
- [ ] Contradicciones.
- [ ] E2E 0-evidence workflow.

---

# 11. Timer Engine

No usar `setInterval` como fuente de verdad.

Persistir/derivar desde:

```text
startedAt
pausedAt
duration
status
```

## Incense

- [ ] Start.
- [ ] Stop.
- [ ] Reset.
- [ ] Threshold Demon.
- [ ] Threshold normal.
- [ ] Threshold Spirit.
- [ ] Visual markers.
- [ ] Alertas.
- [ ] Audio configurable.

## Hunt

- [ ] Start.
- [ ] Stop.
- [ ] Reset.
- [ ] Difficulty.
- [ ] Map size.
- [ ] Cursed Hunt.
- [ ] Custom duration.
- [ ] Visual progress.
- [ ] Audio.

## Cooldown

- [ ] Start.
- [ ] Stop.
- [ ] Reset.
- [ ] Cooldown normal.
- [ ] Exceptions por ghost.
- [ ] Auto-start tras finalizar Hunt si setting activo.

## Casos difíciles

- [ ] Alt-tab.
- [ ] Overlay hidden.
- [ ] Sleep/resume Windows.
- [ ] Clock change.
- [ ] UI lag.
- [ ] App minimizada.
- [ ] Timers simultáneos.
- [ ] Reset investigation cancela timers según configuración.

## Tests

- [ ] 0 ms.
- [ ] 1 s.
- [ ] exact threshold.
- [ ] threshold - 1 ms.
- [ ] threshold + 1 ms.
- [ ] completion.
- [ ] pause.
- [ ] resume.
- [ ] auto cooldown.
- [ ] simultaneous timers.
- [ ] persistence.
- [ ] clock drift.
- [ ] ≥98% branch coverage.

---

# 12. BPM Finder

## P0

- [ ] Tap button.
- [ ] Global BPM tap shortcut.
- [ ] Tap timestamps.
- [ ] BPM.
- [ ] m/s exacto.
- [ ] m/s closest.
- [ ] Reset.
- [ ] Precisión configurable.
- [ ] Ghost speed multiplier:
  - [ ] 50%
  - [ ] 75%
  - [ ] 100%
  - [ ] 125%
  - [ ] 150%
- [ ] LOS handling.
- [ ] Alternate speeds.
- [ ] Candidate matching.
- [ ] Calibration offset.
- [ ] Visual tap feedback.

## Audio

- [ ] Reproducir footsteps.
- [ ] Selector de superficie.
- [ ] Volume.
- [ ] Mute.
- [ ] Preview.
- [ ] Stop inmediato.
- [ ] Sin AudioNodes runaway.

## Tests

- [ ] `speed → BPM`.
- [ ] `BPM → speed`.
- [ ] Roundtrip con tolerancia.
- [ ] Cada modifier.
- [ ] Boundaries.
- [ ] 2 taps.
- [ ] 3 taps.
- [ ] Many taps.
- [ ] Max tap history.
- [ ] Irregular taps.
- [ ] Reset.
- [ ] Calibration.
- [ ] Candidate matching.
- [ ] LOS matching.
- [ ] Mimic.
- [ ] Property: valores positivos jamás producen `NaN`.
- [ ] Property: roundtrip.
- [ ] E2E tap sequence conocida → BPM esperado.
- [ ] E2E BPM → candidates esperados.

---

# 13. Maps

## Viewer

- [ ] Lista completa de mapas.
- [ ] Tamaño.
- [ ] Floors.
- [ ] Zoom.
- [ ] Pan.
- [ ] Reset zoom.
- [ ] Fit to screen.
- [ ] Selector.
- [ ] Assets offline.
- [ ] Event map si disponible.

## Interactive layer

- [ ] Click para `YOU ARE HERE`.
- [ ] Mover pin.
- [ ] Eliminar pin.
- [ ] Room marker si existe metadata.
- [ ] Cursed object markers.
- [ ] Hiding spots.
- [ ] Loop spots.
- [ ] Ghost room marker manual.
- [ ] Favorite hiding place marker manual.

## Tests

- [ ] Map manifest.
- [ ] Invalid coordinate.
- [ ] Different floors.
- [ ] Zoom limits.
- [ ] Pan limits.
- [ ] Marker serialization.
- [ ] E2E change map.
- [ ] E2E place marker.
- [ ] E2E floor switch.
- [ ] E2E reload restores selection.

---

# 14. Overlay Window Manager

Crear abstracción:

```ts
interface OverlayWindowAdapter {
  show(): Promise<void>;
  hide(): Promise<void>;
  setAlwaysOnTop(value: boolean): Promise<void>;
  setClickThrough(value: boolean): Promise<void>;
  setOpacity(value: number): Promise<void>;
}
```

## Tests automatizados

- [ ] Adapter mocked.
- [ ] Toggle visibility.
- [ ] Toggle click-through.
- [ ] Always-on-top call.
- [ ] Restore last position.
- [ ] Off-screen recovery.
- [ ] DPI transformations.
- [ ] E2E Tauri: ventana creada.
- [ ] E2E IPC.
- [ ] E2E settings cambian window properties.

## Manuales obligatorios

- [ ] Always-on-top sobre Phasmophobia.
- [ ] Click-through envía mouse al juego.
- [ ] Overlay no roba keyboard cuando es click-through.
- [ ] Modo interactivo recibe clicks.
- [ ] Cambio entre ambos no bloquea mouse.
- [ ] Overlay sobre Borderless Fullscreen.
- [ ] Alt-tab.
- [ ] Minimizar juego.
- [ ] Restaurar juego.

---

# 15. Global shortcuts

- [ ] Toggle overlay.
- [ ] Toggle interaction.
- [ ] Start/stop hunt.
- [ ] Start incense.
- [ ] Start cooldown.
- [ ] BPM tap.
- [ ] Reset BPM.
- [ ] Hotkeys configurables.
- [ ] Detectar conflicto.
- [ ] No duplicados.
- [ ] Persistencia.
- [ ] Restore defaults.

## Automated

- [ ] Shortcut service mocked.
- [ ] Registration.
- [ ] Unregistration.
- [ ] Remapping.
- [ ] Conflict handling.
- [ ] Action dispatcher.

## Manual Phasmophobia

- [ ] Funciona con el juego enfocado.
- [ ] Funciona en Borderless.
- [ ] No dispara dos veces.
- [ ] Key held no produce múltiples acciones accidentales.
- [ ] No interfiere con controles comunes del juego.

---

# 16. Full Journal + Compact HUD

## Journal

- [ ] Evidence.
- [ ] Candidates.
- [ ] Ghost cards.
- [ ] Tools.
- [ ] Maps.
- [ ] Settings.

## HUD

- [ ] Candidates count.
- [ ] Selected evidences.
- [ ] Remaining candidates.
- [ ] Hunt timer.
- [ ] Incense timer.
- [ ] Cooldown.
- [ ] BPM.
- [ ] m/s.

## Paneles

- [ ] Visible/hidden.
- [ ] Drag.
- [ ] Position persistence.
- [ ] Reset layout.
- [ ] Opacity.
- [ ] Scale.

## E2E

- [ ] Full → compact.
- [ ] compact → full.
- [ ] drag panel.
- [ ] reload restores layout.
- [ ] reset restores default.

---

# 17. Settings

- [ ] Locale.
- [ ] Theme.
- [ ] Overlay opacity.
- [ ] Overlay scale.
- [ ] Window position.
- [ ] Click-through default.
- [ ] Hotkeys.
- [ ] Audio volume.
- [ ] Footstep type.
- [ ] Timer audio.
- [ ] Auto cooldown.
- [ ] BPM precision.
- [ ] Selected map.
- [ ] Display mode.
- [ ] Reset settings.

Persistencia:

```json
{
  "schemaVersion": 1
}
```

## Persistence rules

- [ ] Migration framework.
- [ ] Invalid settings fallback.
- [ ] Backup antes de migration.
- [ ] Atomic writes.

## Tests

- [ ] Defaults.
- [ ] Save/load.
- [ ] Corrupt file.
- [ ] Old schema.
- [ ] Future schema.
- [ ] Migration.
- [ ] E2E restart persistence.

---

# 18. i18n

## Inicial

- [ ] `en`.
- [ ] `es`.

Agregar otros idiomas sólo con cobertura lingüística completa.

## Requisitos

- [ ] i18next o equivalente.
- [ ] Ningún texto UI hardcodeado.
- [ ] Fallback `en`.
- [ ] Ghost content localizado.
- [ ] Evidence localizada.
- [ ] Behaviors localizados.
- [ ] Tests localizados.
- [ ] Timers localizados.
- [ ] Settings localizados.
- [ ] Errors localizados.
- [ ] Formato decimal por locale.
- [ ] Pseudo-locale de QA.

## Checks automáticos

- [ ] Missing translation key = CI failure.
- [ ] Extra keys reportadas.
- [ ] Todos los locales tienen mismas keys obligatorias.
- [ ] Nunca aparece `{{translation.key}}` en producción.
- [ ] Long-string screenshots.
- [ ] UTF-8.
- [ ] Accents.
- [ ] Non-English search.

---

# 19. Accessibility / UX

- [ ] Navegación keyboard.
- [ ] Focus visible.
- [ ] Tooltips.
- [ ] Contraste AA cuando sea factible.
- [ ] No depender sólo de color para Evidence state.
- [ ] Scale 80–150%.
- [ ] Texto legible sobre transparencia.
- [ ] Reduced motion.
- [ ] Sound mute.
- [ ] Screen reader labels.

## Tests

- [ ] `axe` o equivalente.
- [ ] Keyboard navigation.
- [ ] Focus order.
- [ ] E2E keyboard-only workflow.

---

# 20. Offline-first

Con Internet apagado debe seguir funcionando:

- [ ] Ghost journal.
- [ ] Evidences.
- [ ] Filters.
- [ ] Timers.
- [ ] BPM.
- [ ] Audio.
- [ ] Maps.
- [ ] Languages.
- [ ] Settings.

## E2E offline

- [ ] App boots.
- [ ] Navigate all modules.
- [ ] Audio funciona.
- [ ] Maps funcionan.
- [ ] Search funciona.
- [ ] No resource errors.
- [ ] No CORS errors.
- [ ] No remote font.
- [ ] No remote image.

---

# 21. Security

- [ ] Tauri capabilities de mínimo privilegio.
- [ ] No shell execution desde renderer.
- [ ] No arbitrary filesystem access.
- [ ] CSP.
- [ ] No `eval`.
- [ ] No remote JS.
- [ ] URL allowlist.
- [ ] HTML externo sanitizado.
- [ ] External links seguros.
- [ ] No secrets en frontend.
- [ ] No credentials.
- [ ] Dependency audit.
- [ ] Rust audit.
- [ ] npm/pnpm audit.
- [ ] SBOM en release.
- [ ] Licenses report.

## Tests

- [ ] HTML injection fixtures.
- [ ] Unsafe URL.
- [ ] `javascript:` URL.
- [ ] Path traversal.
- [ ] Malformed persisted state.

---

# 22. Performance

## Budgets

- [ ] CPU overlay idle razonablemente < **1%** en máquina QA.
- [ ] No busy loops.
- [ ] Timers sin updates innecesarios.
- [ ] Memory estable durante 2 h.
- [ ] Sin leak significativo tras 100 ciclos Journal open/close.
- [ ] Sin AudioNode leaks.
- [ ] Sin listeners duplicados.
- [ ] Candidate recalculation < **16 ms** normalmente.
- [ ] UI response < **100 ms** en interacción habitual.
- [ ] Startup target < **3 s** en máquina QA.

## Tests

- [ ] Benchmark CandidateEngine.
- [ ] Benchmark BPM.
- [ ] 1.000 filter operations.
- [ ] 1.000 timer state changes.
- [ ] Heap/manual soak.
- [ ] 2-hour soak manual.

---

# 23. E2E sin Phasmophobia

Levantar el **binario Tauri real**.

## Flujos obligatorios

- [ ] Fresh install state.
- [ ] Startup.
- [ ] Journal visible.
- [ ] Confirm evidence.
- [ ] Reject evidence.
- [ ] Candidates change.
- [ ] Select ghost.
- [ ] Reset investigation.
- [ ] Switch difficulty.
- [ ] Zero Evidence flow.
- [ ] Hunt timer.
- [ ] Hunt stop → auto cooldown.
- [ ] Incense timer.
- [ ] BPM taps.
- [ ] BPM candidate matching.
- [ ] Map selection.
- [ ] Marker.
- [ ] Change language.
- [ ] Change settings.
- [ ] Reload.
- [ ] Persistence.
- [ ] Offline execution.
- [ ] Window settings IPC.
- [ ] Graceful shutdown.
- [ ] Relaunch.

---

# 24. Visual regression

## Golden screenshots

- [ ] Journal EN.
- [ ] Journal ES.
- [ ] HUD.
- [ ] Evidence states.
- [ ] Ghost card collapsed.
- [ ] Ghost card expanded.
- [ ] No candidates.
- [ ] 1 candidate.
- [ ] Many candidates.
- [ ] Timer running.
- [ ] Timer completed.
- [ ] BPM.
- [ ] Map.
- [ ] Settings.

## Viewports

- [ ] 1920×1080.
- [ ] 2560×1440.
- [ ] 3840×2160.

## Scale

- [ ] 100%.
- [ ] 125%.
- [ ] 150%.

## Reglas

- [ ] Screenshot diff threshold definido.
- [ ] Cambios intencionales requieren actualizar baseline explícitamente.

---

# 25. Manual Certification Suite con Phasmophobia

Crear:

```text
tests/manual/phasmophobia-certification.md
```

Columnas:

```text
ID
Windows
Resolution
Display mode
Scenario
Expected
Actual
PASS/FAIL
Evidence
Notes
```

## Sesión A — Overlay básico

- [ ] Abrir Phasmophobia.
- [ ] Abrir overlay.
- [ ] Entrar al lobby.
- [ ] Overlay visible.
- [ ] Siempre por encima.
- [ ] Toggle hide/show.
- [ ] No flickering.
- [ ] Sin pérdida de FPS apreciable.

## Sesión B — Click-through

- [ ] Activarlo.
- [ ] Interactuar con el juego a través del overlay.
- [ ] Mouse llega al juego.
- [ ] Overlay no intercepta wheel.
- [ ] Abrir interaction mode.
- [ ] Overlay responde.
- [ ] Volver a click-through.

## Sesión C — Hotkeys

Con juego teniendo foco:

- [ ] Overlay toggle.
- [ ] Interaction toggle.
- [ ] Hunt.
- [ ] Smudge.
- [ ] Cooldown.
- [ ] BPM tap.
- [ ] Reset BPM.

## Sesión D — Timers

Con stopwatch externo:

- [ ] Incense precisión.
- [ ] Hunt precisión.
- [ ] Cooldown precisión.
- [ ] Auto cooldown.
- [ ] Sonidos.
- [ ] Alt-tab durante timer.
- [ ] Volver al juego.

Tolerancia sugerida:

```text
visual timer error < 250 ms
```

## Sesión E — BPM

- [ ] Reproducir footstep reference.
- [ ] Tap manualmente.
- [ ] Comparar BPM.
- [ ] Comparar m/s.
- [ ] Repetir 10 veces.
- [ ] Registrar error medio.
- [ ] Real hunt: medir ghost normal.
- [ ] Real hunt: medir ghost rápido/lento cuando sea posible.

## Sesión F — Maps

- [ ] Abrir mapa mientras juegas.
- [ ] Zoom.
- [ ] Pan.
- [ ] Seleccionar floor.
- [ ] Pin posición.
- [ ] Cerrar mapa.
- [ ] Reabrir.
- [ ] Estado conservado.

## Sesión G — Display

Probar:

- [ ] 1080p 100%.
- [ ] 1440p 100%.
- [ ] 1440p 125%.
- [ ] 4K 150%.
- [ ] Single monitor.
- [ ] Dual monitor.
- [ ] Juego en monitor primario.
- [ ] Juego en monitor secundario.
- [ ] Mover overlay entre monitores.

## Sesión H — Ciclo Windows

- [ ] Alt-tab.
- [ ] Win+D.
- [ ] Lock/unlock Windows.
- [ ] Sleep/resume.
- [ ] Cambiar resolución.
- [ ] Cerrar Phasmophobia.
- [ ] Reabrirlo.
- [ ] Cerrar overlay.
- [ ] Abrir overlay nuevamente.

---

# 26. Test Results

Cada CI:

```text
artifacts/
├── frontend-coverage/
├── rust-coverage/
├── e2e-report/
├── screenshots/
├── content-report.json
├── assets-report.json
├── dependency-audit.json
└── build/
```

Cada QA manual:

```text
docs/test-runs/
└── YYYY-MM-DD-v1.0.0-rc1.md
```

Ejemplo:

```text
Automated tests: 487/487 PASS
Native E2E:       42/42 PASS
Manual:           63/63 PASS

Frontend:
Lines:      97.3%
Branches:   94.1%
Functions:  98.2%

Candidate Engine:
Lines:      100%
Branches:   99.2%

Rust:
Lines:      93.4%

Severity 1: 0
Severity 2: 0

Result: PASS
```

---

# 27. CI/CD

## Pull Request

- [ ] Install.
- [ ] Asset manifest validation.
- [ ] Content validation.
- [ ] Typecheck.
- [ ] ESLint.
- [ ] Formatting.
- [ ] Frontend unit.
- [ ] Frontend coverage.
- [ ] Rust unit.
- [ ] Rust coverage.
- [ ] Renderer E2E.
- [ ] Native Tauri E2E Windows.
- [ ] Security audit.
- [ ] Build Windows.

## `main`

Todo lo anterior +

- [ ] installer smoke test.
- [ ] visual regression.
- [ ] SBOM.
- [ ] artifact upload.

## Tag `v*`

- [ ] Release build.
- [ ] Windows signing.
- [ ] Updater signing.
- [ ] MSI/NSIS.
- [ ] SHA-256.
- [ ] changelog.
- [ ] GitHub Release.
- [ ] Update manifest.

---

# 28. Installer / producción

- [ ] App icon.
- [ ] Product name.
- [ ] Version.
- [ ] Publisher.
- [ ] MSI o NSIS.
- [ ] Clean install.
- [ ] Upgrade.
- [ ] Downgrade manejado.
- [ ] Uninstall.
- [ ] Settings cleanup opcional.
- [ ] Code signing.
- [ ] Auto updater.
- [ ] Signature validation.
- [ ] Rollback/reinstall procedure.
- [ ] Changelog.
- [ ] Logs.
- [ ] `Copy diagnostics`.
- [ ] Content version visible en About.

---

# 29. Features que NO bloquean v1

## Voice commands — P1

- [ ] Speech-to-text local.
- [ ] Evidence commands.
- [ ] Timer commands.
- [ ] Map commands.

## Shared Journal — V2

- [ ] Backend.
- [ ] WebSocket sync.

## Automatic Hunt Detection — Experimental

- [ ] Audio recognition.

## Automatic Smudge Detection — Experimental

- [ ] Inferencia/telemetría.

## Automatic player position — Experimental

- [ ] Sólo si existe integración soportada.

---

# 30. Test Harness

Crear modo interno:

```text
pnpm tauri dev --features test-harness
```

Simular:

- [ ] Phasmophobia running.
- [ ] Phasmophobia focused.
- [ ] 1080p.
- [ ] 1440p.
- [ ] 4K.
- [ ] Hunt started.
- [ ] Hunt stopped.
- [ ] Smudge triggered.
- [ ] Keyboard shortcut.
- [ ] Timer tick.
- [ ] Sleep/resume.

## Reglas

- [ ] Sólo debug/test.
- [ ] Imposible activarlo en production.
- [ ] E2E usa el harness.
- [ ] CI verifica que release binary no contiene test harness.

---

# 31. Asset Sync

Crear:

```text
pnpm assets:sync
```

Pipeline:

```text
source
  ↓
download
  ↓
MIME validation
  ↓
SHA-256
  ↓
local asset
  ↓
manifest
```

Crear:

```text
pnpm content:sync
```

Pipeline:

```text
source payload
       ↓
source schema
       ↓
normalizer
       ↓
domain schema
       ↓
validation
       ↓
local snapshot
```

Regla:

- [ ] La app jamás depende del sitio durante una partida.

---

# 32. Instrucción base para `/goal`

```text
/goal

Construye Phasmo Overlay v1.0 para Windows usando Tauri 2 + React +
TypeScript.

La aplicación debe quedar Production Ready y 100% funcional según el
checklist de Definition of Done del proyecto.

No des por terminado el goal mientras exista:
- un check P0 incompleto,
- un test automatizado fallando,
- coverage bajo los thresholds,
- un error de lint/typecheck/clippy,
- un asset o dato requerido faltante,
- un E2E fallando,
- un Severity 1/2 abierto.

Implementa unit tests simultáneamente con cada módulo, no al final.

Debes producir:
- aplicación,
- tests,
- coverage reports,
- native Tauri E2E,
- asset/content sync,
- CI/CD,
- installer,
- documentación,
- manual Phasmophobia certification checklist.

Los checks que requieran una instancia real de Phasmophobia deben quedar
marcados MANUAL_REQUIRED y no deben ser falsamente marcados como PASS.

Cuando toda la implementación y QA automatizada esté completa pero falten
las pruebas del juego, reporta:

IMPLEMENTATION_COMPLETE
AUTOMATED_QA_COMPLETE
BLOCKED_MANUAL_GAME_CERTIFICATION

Sólo considera PRODUCTION_READY cuando la certificación manual también
figure como PASS.

No implementes automatic hunt detection, automatic smudge detection,
automatic player tracking ni backend/shared journal como requisitos
bloqueantes de v1.
```

---

# 33. Regla de evidencia por checklist

No aceptar:

```text
[x] Candidate Engine
```

Aceptar sólo algo equivalente a:

```text
[x] Candidate Engine
    implementation: packages/candidate-engine/
    unit: CE-001..CE-087 PASS
    property: CE-P01..CE-P12 PASS
    coverage:
      lines: 100%
      functions: 100%
      statements: 100%
      branches: 99.3%
    e2e: E2E-INV-001..012 PASS
```

Cada check completado debe quedar respaldado por:

- [ ] ubicación de implementación;
- [ ] IDs de tests;
- [ ] resultado PASS;
- [ ] coverage cuando corresponda;
- [ ] E2E cuando corresponda;
- [ ] evidencia manual cuando corresponda.

---

# 34. Definition of Done final

El agente sólo puede declarar:

```text
PRODUCTION_READY
```

cuando:

- [ ] Todos los P0 están completos.
- [ ] Unit tests PASS.
- [ ] Integration tests PASS.
- [ ] Property tests PASS.
- [ ] Renderer E2E PASS.
- [ ] Native Tauri E2E PASS.
- [ ] Visual regression PASS.
- [ ] Security checks PASS.
- [ ] Performance budgets PASS.
- [ ] Coverage cumple todos los thresholds.
- [ ] Build Windows PASS.
- [ ] Installer smoke test PASS.
- [ ] Offline mode PASS.
- [ ] Manual Phasmophobia certification PASS.
- [ ] Severity 1 bugs = 0.
- [ ] Severity 2 bugs = 0.
- [ ] Release artifacts generados.
- [ ] QA report archivado.
