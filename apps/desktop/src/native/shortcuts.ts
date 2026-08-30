export const shortcutActions = [
  "toggle-overlay",
  "toggle-interaction",
  "start-stop-hunt",
  "start-incense",
  "start-cooldown",
  "bpm-tap",
  "reset-bpm",
] as const;

/** One narrowly-scoped rescue binding is registered natively at startup. */
export const INTERACTION_RESCUE_SHORTCUT = "CTRL+SHIFT+I" as const;
export const INTERACTION_RESCUE_EVENT = "overlay-interaction-rescue" as const;

export type ShortcutAction = (typeof shortcutActions)[number];
export type ShortcutHandler = () => void | Promise<void>;
export type ShortcutBinding = Readonly<{
  action: ShortcutAction;
  shortcut: string;
}>;

export interface ShortcutBackend {
  register(shortcut: string, handler: ShortcutHandler): Promise<void>;
  unregister(shortcut: string): Promise<void>;
}

export interface ShortcutBindingStore {
  read(): Promise<Readonly<Partial<Record<ShortcutAction, string>>>>;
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

function normalizeShortcut(shortcut: string): string {
  const normalized = shortcut.trim().toUpperCase();
  if (!normalized) throw new ShortcutValidationError("Shortcut cannot be empty");
  return normalized;
}

export class GlobalShortcutService {
  private readonly bindings = new Map<ShortcutAction, ShortcutBinding>();
  private readonly handlers = new Map<ShortcutAction, ShortcutHandler>();

  constructor(private readonly backend: ShortcutBackend) {}

  async register(
    action: ShortcutAction,
    shortcut: string,
    handler: ShortcutHandler,
  ): Promise<void> {
    const normalized = normalizeShortcut(shortcut);
    const conflict = [...this.bindings.values()].find(
      (binding) => binding.shortcut === normalized && binding.action !== action,
    );
    if (conflict) {
      throw new ShortcutConflictError(normalized, conflict.action, action);
    }

    const current = this.bindings.get(action);
    if (current?.shortcut === normalized) {
      this.handlers.set(action, handler);
      return;
    }

    await this.backend.register(normalized, () => this.dispatch(action));
    if (current) await this.backend.unregister(current.shortcut);
    this.bindings.set(action, { action, shortcut: normalized });
    this.handlers.set(action, handler);
  }

  async unregister(action: ShortcutAction): Promise<void> {
    const current = this.bindings.get(action);
    if (!current) return;
    await this.backend.unregister(current.shortcut);
    this.bindings.delete(action);
    this.handlers.delete(action);
  }

  async dispatch(action: ShortcutAction): Promise<void> {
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

  async restoreDefaults(store: ShortcutBindingStore): Promise<void> {
    await this.clear();
    await store.clear();
  }
}
