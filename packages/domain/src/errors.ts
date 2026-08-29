import { z } from "zod";

export type DomainIssue = {
  readonly path: readonly (string | number)[];
  readonly message: string;
};

export class DomainValidationError extends Error {
  readonly code = "DOMAIN_VALIDATION_ERROR" as const;

  constructor(
    readonly entity: string,
    readonly issues: readonly DomainIssue[],
  ) {
    super(`Invalid ${entity}: ${issues.map((issue) => issue.message).join("; ")}`);
    this.name = "DomainValidationError";
  }
}

export function parseDomain<T>(schema: z.ZodType<T>, input: unknown, entity: string): T {
  const result = schema.safeParse(input);
  if (result.success) return result.data;

  throw new DomainValidationError(
    entity,
    result.error.issues.map((issue) => ({
      path: issue.path.map((segment) => String(segment)),
      message: issue.message,
    })),
  );
}
