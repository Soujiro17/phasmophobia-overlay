import { z } from "zod";

/**
 * The wiki catalog is intentionally a flat key/value dictionary.  Do not
 * normalize its keys or values here: the source file is the immutable
 * authority and the renderer decides how to present each fragment.
 */
export const wikiJsonSchema = z.record(z.string().min(1), z.string());
export type WikiJsonPayload = z.infer<typeof wikiJsonSchema>;

export type WikiEntry = Readonly<{
  key: string;
  value: string;
}>;

export interface WikiJsonProviderOptions {
  readonly sourcePath?: string;
}

export class WikiJsonDataError extends Error {
  readonly cause: unknown;

  constructor(message: string, cause?: unknown) {
    super(message);
    this.name = "WikiJsonDataError";
    this.cause = cause;
  }
}

const clone = <T>(value: T): T => structuredClone(value);

function parsePayload(value: unknown): WikiJsonPayload {
  const parsed = wikiJsonSchema.safeParse(value);
  if (!parsed.success) {
    throw new WikiJsonDataError(
      `wiki.json failed validation: ${parsed.error.issues
        .map((issue) => `${issue.path.join(".")}: ${issue.message}`)
        .join("; ")}`,
      parsed.error,
    );
  }
  return parsed.data;
}

export class WikiJsonDataProvider {
  private readonly payload: WikiJsonPayload;

  constructor(value: unknown, _options: WikiJsonProviderOptions = {}) {
    this.payload = clone(parsePayload(value));
  }

  static fromJson(serialized: string, options: WikiJsonProviderOptions = {}): WikiJsonDataProvider {
    try {
      return new WikiJsonDataProvider(JSON.parse(serialized) as unknown, options);
    } catch (error) {
      if (error instanceof WikiJsonDataError) throw error;
      throw new WikiJsonDataError("wiki.json is not valid JSON", error);
    }
  }

  /** Returns entries in the source JSON insertion order. */
  async getEntries(): Promise<WikiEntry[]> {
    return Object.entries(this.payload).map(([key, value]) => ({ key, value }));
  }

  async getEntry(key: string): Promise<WikiEntry | undefined> {
    const value = this.payload[key];
    return value === undefined ? undefined : { key, value };
  }

  async search(query: string): Promise<WikiEntry[]> {
    const normalized = query.trim().toLocaleLowerCase();
    if (!normalized) return this.getEntries();
    return Object.entries(this.payload)
      .filter(([key, value]) => `${key} ${value}`.toLocaleLowerCase().includes(normalized))
      .map(([key, value]) => ({ key, value }));
  }
}
