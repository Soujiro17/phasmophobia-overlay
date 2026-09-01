import { z } from "zod";

const rawMapSchema = z
  .object({
    id: z.number().int(),
    div_id: z.string().min(1),
    file_url: z.string().min(1),
    size: z.enum(["S", "M", "L"]),
    name: z.string().min(1),
    extra: z.string(),
    event_url: z.string(),
    category: z.null(),
  })
  .strict();

export const mapsJsonSchema = z.array(rawMapSchema).min(1);
export type RawMapRecord = z.infer<typeof rawMapSchema>;

export interface MapsJsonProviderOptions {
  readonly sourcePath?: string;
}

export class MapsJsonDataError extends Error {
  readonly cause: unknown;

  constructor(message: string, cause?: unknown) {
    super(message);
    this.name = "MapsJsonDataError";
    this.cause = cause;
  }
}

const clone = <T>(value: T): T => structuredClone(value);

function parsePayload(value: unknown): RawMapRecord[] {
  const parsed = mapsJsonSchema.safeParse(value);
  if (!parsed.success) {
    throw new MapsJsonDataError(
      `maps.json failed validation: ${parsed.error.issues
        .map((issue) => `${issue.path.join(".")}: ${issue.message}`)
        .join("; ")}`,
      parsed.error,
    );
  }
  return parsed.data;
}

export class MapsJsonDataProvider {
  private readonly payload: RawMapRecord[];

  constructor(value: unknown, _options: MapsJsonProviderOptions = {}) {
    this.payload = clone(parsePayload(value));
  }

  static fromJson(serialized: string, options: MapsJsonProviderOptions = {}): MapsJsonDataProvider {
    try {
      return new MapsJsonDataProvider(JSON.parse(serialized) as unknown, options);
    } catch (error) {
      if (error instanceof MapsJsonDataError) throw error;
      throw new MapsJsonDataError("maps.json is not valid JSON", error);
    }
  }

  async getMaps(): Promise<RawMapRecord[]> {
    return clone(this.payload);
  }

  async getMapByDivId(divId: string): Promise<RawMapRecord | undefined> {
    const map = this.payload.find((candidate) => candidate.div_id === divId);
    return map ? clone(map) : undefined;
  }
}
