import { hotkeyActions, type HotkeyAction } from "@phasmo/domain";

export const shortcutActions = hotkeyActions;
export type ShortcutAction = HotkeyAction;

export const LEGACY_TOGGLE_INTERACTION_ACTION = "toggle-interaction" as const;
export const LEGACY_START_STOP_HUNT_ACTION = "start-stop-hunt" as const;
export const INTERACTION_RESCUE_SHORTCUT = "CTRL+SHIFT+I" as const;
export const DEFAULT_TOGGLE_EDIT_MODE_SHORTCUT = "CTRL+SHIFT+P" as const;
export const INTERACTION_RESCUE_EVENT = "overlay-interaction-rescue" as const;
export const RUNTIME_SHORTCUT_EVENT = "overlay-runtime-shortcut" as const;
export const runtimeShortcutCommands = {
  register: "shortcut_register",
  unregister: "shortcut_unregister",
} as const;

export type LegacyShortcutAction =
  | typeof LEGACY_TOGGLE_INTERACTION_ACTION
  | typeof LEGACY_START_STOP_HUNT_ACTION
  | "start-hunt"
  | "stop-hunt"
  | "start-incense"
  | "stop-incense"
  | "start-cooldown"
  | "stop-cooldown";
export type ShortcutActionInput = ShortcutAction | LegacyShortcutAction;
export type ShortcutHandler = () => void | Promise<void>;
export type ShortcutBinding = Readonly<{
  action: ShortcutAction;
  shortcut: string;
}>;

export const DEFAULT_SHORTCUTS: Readonly<Record<ShortcutAction, string>> = {
  "toggle-overlay": "CTRL+SHIFT+O",
  "toggle-edit-mode": DEFAULT_TOGGLE_EDIT_MODE_SHORTCUT,
  "hide-evidence": "CTRL+ALT+1",
  "hide-timer-hunt": "CTRL+ALT+2",
  "hide-timer-incense": "CTRL+ALT+3",
  "hide-timer-cooldown": "CTRL+ALT+4",
  "hide-bpm": "CTRL+ALT+5",
  "hide-controls": "CTRL+ALT+6",
  "hide-maps": "CTRL+ALT+7",
  "toggle-hunt": "F6",
  "reset-hunt": "CTRL+F6",
  "toggle-incense": "F7",
  "reset-incense": "CTRL+F7",
  "toggle-cooldown": "F8",
  "reset-cooldown": "CTRL+F8",
  "start-bpm": "F10",
  "bpm-tap": "F9",
  "stop-bpm": "SHIFT+F9",
  "reset-bpm": "CTRL+F9",
};

export interface ShortcutBackend {
  register(shortcut: string, handler: ShortcutHandler, action?: ShortcutAction): Promise<void>;
  unregister(shortcut: string): Promise<void>;
}

/** Tauri bridge used by the hidden controller renderer for configurable keys. */
export function createTauriShortcutBackend(invoke: {
  <T>(command: string, args?: Readonly<Record<string, unknown>>): Promise<T>;
}): ShortcutBackend {
  return {
    register(shortcut, _handler, action) {
      if (!action) return Promise.reject(new ShortcutValidationError("Shortcut action is required"));
      return invoke<void>(runtimeShortcutCommands.register, { shortcut, action });
    },
    unregister(shortcut) {
      return invoke<void>(runtimeShortcutCommands.unregister, { shortcut });
    },
  };
}

export interface ShortcutBindingStore {
  read(): Promise<Readonly<Record<string, string>>>;
  write(bindings: Readonly<Partial<Record<ShortcutAction, string>>>): Promise<void>;
  clear(): Promise<void>;
}

export class ShortcutConflictError extends Error {
  readonly code = "SHORTCUT_CONFLICT" as const;

  constructor(
    readonly shortcut: string,
    readonly existingAction: ShortcutAction,
    readonly requestedAction: ShortcutAction,
  ) {
    super(
      `Shortcut ${shortcut} is already registered for ${existingAction}; cannot assign it to ${requestedAction}`,
    );
    this.name = "ShortcutConflictError";
  }
}

export class ShortcutReservedError extends Error {
  readonly code = "SHORTCUT_RESERVED" as const;

  constructor(
    readonly shortcut: string,
    readonly requestedAction: ShortcutAction,
  ) {
    super(`Shortcut ${shortcut} is reserved for interaction rescue`);
    this.name = "ShortcutReservedError";
  }
}

export class ShortcutValidationError extends Error {
  readonly code = "SHORTCUT_VALIDATION_ERROR" as const;

  constructor(message: string) {
    super(message);
    this.name = "ShortcutValidationError";
  }
}

export class ShortcutNotRegisteredError extends Error {
  readonly code = "SHORTCUT_NOT_REGISTERED" as const;

  constructor(readonly action: ShortcutAction) {
    super(`No shortcut is registered for ${action}`);
    this.name = "ShortcutNotRegisteredError";
  }
}

export class ShortcutRegistrationError extends Error {
  readonly code = "SHORTCUT_REGISTRATION_FAILED" as const;

  constructor(
    message: string,
    readonly cause?: unknown,
  ) {
    super(message);
    this.name = "ShortcutRegistrationError";
  }
}

export function normalizeShortcut(shortcut: string): string {
  if (typeof shortcut !== "string") throw new ShortcutValidationError("Shortcut must be a string");
  const normalized = shortcut.trim().toUpperCase();
  if (!normalized) throw new ShortcutValidationError("Shortcut cannot be empty");
  return normalized;
}

export function normalizeShortcutAction(action: ShortcutActionInput): ShortcutAction {
  if (action === LEGACY_TOGGLE_INTERACTION_ACTION) return "toggle-edit-mode";
  if (
    action === LEGACY_START_STOP_HUNT_ACTION ||
    action === "start-hunt" ||
    action === "stop-hunt"
  )
    return "toggle-hunt";
  if (action === "start-incense" || action === "stop-incense") return "toggle-incense";
  if (action === "start-cooldown" || action === "stop-cooldown") return "toggle-cooldown";
  if ((shortcutActions as readonly string[]).includes(action)) return action;
  throw new ShortcutValidationError(`Unknown shortcut action: ${String(action)}`);
}

/** Normalize persisted settings without ever allowing the reserved rescue key. */
export function migrateShortcutBindings(value: unknown): {
  bindings: Partial<Record<ShortcutAction, string>>;
  repairedReservedShortcut: boolean;
} {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new ShortcutValidationError("Shortcut bindings must be an object");
  }
  const bindings: Partial<Record<ShortcutAction, string>> = {};
  let repairedReservedShortcut = false;
  // Preserve explicit, unique bindings before repairing the legacy reserved
  // key, so the replacement cannot shadow an unrelated Ctrl+Shift+P binding.
  for (const [rawAction, rawShortcut] of Object.entries(value)) {
    if (typeof rawShortcut !== "string") continue;
    let action: ShortcutAction;
    try {
      action = normalizeShortcutAction(rawAction as ShortcutActionInput);
    } catch {
      continue;
    }
    let shortcut: string;
    try {
      shortcut = normalizeShortcut(rawShortcut);
    } catch {
      // Persisted settings are untrusted. Ignore one malformed entry while
      // preserving valid bindings that can still be restored safely.
      continue;
    }
    if (shortcut === INTERACTION_RESCUE_SHORTCUT) {
      if (action === "toggle-edit-mode") repairedReservedShortcut = true;
      continue;
    }
    // Duplicate persisted assignments must not make restore partially fail
    // after the first native registration has already succeeded.
    if (Object.values(bindings).includes(shortcut)) continue;
    if (bindings[action] === undefined) bindings[action] = shortcut;
  }
  if (repairedReservedShortcut && bindings["toggle-edit-mode"] === undefined) {
    const occupied = new Set(Object.values(bindings));
    let replacement: string = DEFAULT_TOGGLE_EDIT_MODE_SHORTCUT;
    if (occupied.has(replacement)) {
      let suffix = 1;
      replacement = `CTRL+ALT+SHIFT+${suffix}`;
      while (occupied.has(replacement)) {
        suffix += 1;
        replacement = `CTRL+ALT+SHIFT+${suffix}`;
      }
    }
    bindings["toggle-edit-mode"] = replacement;
  }
  return { bindings, repairedReservedShortcut };
}

type ShortcutServiceState = Readonly<{
  lastError: ShortcutRegistrationError | ShortcutConflictError | ShortcutReservedError | null;
}>;

export class GlobalShortcutService {
  private readonly bindings = new Map<ShortcutAction, ShortcutBinding>();
  private readonly handlers = new Map<ShortcutAction, ShortcutHandler>();
  private lastError: ShortcutServiceState["lastError"] = null;

  constructor(private readonly backend: ShortcutBackend) {}

  getState(): ShortcutServiceState {
    return { lastError: this.lastError };
  }

  async register(
    requestedAction: ShortcutActionInput,
    rawShortcut: string,
    handler: ShortcutHandler,
  ): Promise<void> {
    let action: ShortcutAction;
    let shortcut: string;
    try {
      action = normalizeShortcutAction(requestedAction);
      shortcut = normalizeShortcut(rawShortcut);
      if (shortcut === INTERACTION_RESCUE_SHORTCUT) {
        throw new ShortcutReservedError(shortcut, action);
      }
      const conflict = [...this.bindings.values()].find(
        (binding) => binding.shortcut === shortcut && binding.action !== action,
      );
      if (conflict) throw new ShortcutConflictError(shortcut, conflict.action, action);
    } catch (error) {
      if (
        error instanceof ShortcutConflictError ||
        error instanceof ShortcutReservedError ||
        error instanceof ShortcutValidationError
      ) {
        this.lastError =
          error instanceof ShortcutConflictError || error instanceof ShortcutReservedError
            ? error
            : null;
      }
      throw error;
    }

    const current = this.bindings.get(action);
    if (current?.shortcut === shortcut) {
      this.handlers.set(action, handler);
      this.lastError = null;
      return;
    }

    try {
      // Register replacement first so a native failure never drops the old key.
      await this.backend.register(shortcut, () => this.dispatch(action), action);
      if (current) {
        try {
          await this.backend.unregister(current.shortcut);
        } catch (error) {
          try {
            await this.backend.unregister(shortcut);
          } catch {
            // Keep the service's old binding state; expose the cleanup failure below.
          }
          throw error;
        }
      }
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      const wrapped = new ShortcutRegistrationError(
        `Could not register ${action} on ${shortcut}: ${detail}`,
        error,
      );
      this.lastError = wrapped;
      throw wrapped;
    }

    this.bindings.set(action, { action, shortcut });
    this.handlers.set(action, handler);
    this.lastError = null;
  }

  async unregister(requestedAction: ShortcutActionInput): Promise<void> {
    const action = normalizeShortcutAction(requestedAction);
    const current = this.bindings.get(action);
    if (!current) return;
    try {
      await this.backend.unregister(current.shortcut);
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      const wrapped = new ShortcutRegistrationError(
        `Could not unregister ${action} from ${current.shortcut}: ${detail}`,
        error,
      );
      this.lastError = wrapped;
      throw wrapped;
    }
    this.bindings.delete(action);
    this.handlers.delete(action);
    this.lastError = null;
  }

  async dispatch(requestedAction: ShortcutActionInput): Promise<void> {
    const action = normalizeShortcutAction(requestedAction);
    const handler = this.handlers.get(action);
    if (!handler) throw new ShortcutNotRegisteredError(action);
    await handler();
  }

  getBindings(): readonly ShortcutBinding[] {
    return [...this.bindings.values()];
  }

  async clear(): Promise<void> {
    for (const action of [...this.bindings.keys()]) await this.unregister(action);
  }

  async persist(store: ShortcutBindingStore): Promise<void> {
    const bindings: Partial<Record<ShortcutAction, string>> = Object.fromEntries(
      this.getBindings().map(({ action, shortcut }) => [action, shortcut]),
    );
    await store.write(bindings);
  }

  async restore(
    store: ShortcutBindingStore,
    handlers: Readonly<Partial<Record<ShortcutAction, ShortcutHandler>>>,
  ): Promise<{ repairedReservedShortcut: boolean }> {
    const migrated = migrateShortcutBindings(await store.read());
    await this.clear();
    for (const [action, shortcut] of Object.entries(migrated.bindings) as [
      ShortcutAction,
      string,
    ][]) {
      const handler = handlers[action];
      if (handler) await this.register(action, shortcut, handler);
    }
    if (migrated.repairedReservedShortcut) await this.persist(store);
    return migrated;
  }

  async restoreDefaults(store: ShortcutBindingStore): Promise<void> {
    await this.clear();
    await store.clear();
  }
}
