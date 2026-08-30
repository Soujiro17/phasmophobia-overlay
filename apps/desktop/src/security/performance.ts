export type PerformanceClock = () => number;

export type PerformanceMeasurement = Readonly<{
  label: string;
  durationMs: number;
}>;

export type PerformanceBudget = Readonly<{
  label: string;
  maxMs: number;
}>;

export const PERFORMANCE_BUDGETS = {
  candidateRecalculationMs: 16,
  uiResponseMs: 100,
  startupMs: 3_000,
} as const;

export function measureSync<T>(
  label: string,
  operation: () => T,
  clock: PerformanceClock = () => globalThis.performance.now(),
): PerformanceMeasurement & { readonly value: T } {
  const start = clock();
  const value = operation();
  return { label, durationMs: Math.max(0, clock() - start), value };
}

export function percentile(values: readonly number[], percentileValue: number): number {
  if (
    !values.length ||
    !Number.isFinite(percentileValue) ||
    percentileValue < 0 ||
    percentileValue > 100
  ) {
    throw new RangeError("Percentile requires values and a number between 0 and 100");
  }
  const sorted = [...values].sort((left, right) => left - right);
  const index = Math.min(sorted.length - 1, Math.ceil((percentileValue / 100) * sorted.length) - 1);
  return sorted[Math.max(0, index)]!;
}

export function benchmark(
  label: string,
  iterations: number,
  operation: () => void,
  clock: PerformanceClock = () => globalThis.performance.now(),
): PerformanceMeasurement & { readonly iterations: number; readonly p95Ms: number } {
  if (!Number.isInteger(iterations) || iterations <= 0)
    throw new RangeError("Iterations must be positive");
  const samples: number[] = [];
  for (let index = 0; index < iterations; index += 1)
    samples.push(measureSync(label, operation, clock).durationMs);
  return {
    label,
    iterations,
    durationMs: samples.reduce((sum, sample) => sum + sample, 0),
    p95Ms: percentile(samples, 95),
  };
}

export function withinBudget(
  measurement: PerformanceMeasurement,
  budget: PerformanceBudget,
): boolean {
  return measurement.label === budget.label && measurement.durationMs <= budget.maxMs;
}

export class PerformanceMonitor {
  private readonly measurements: PerformanceMeasurement[] = [];

  measure<T>(label: string, operation: () => T): T {
    const measurement = measureSync(label, operation);
    this.measurements.push({ label: measurement.label, durationMs: measurement.durationMs });
    return measurement.value;
  }

  async measureAsync<T>(label: string, operation: () => Promise<T>): Promise<T> {
    const start = globalThis.performance.now();
    try {
      return await operation();
    } finally {
      this.measurements.push({
        label,
        durationMs: Math.max(0, globalThis.performance.now() - start),
      });
    }
  }

  snapshot(): readonly PerformanceMeasurement[] {
    return this.measurements.map((measurement) => ({ ...measurement }));
  }

  clear(): void {
    this.measurements.length = 0;
  }
}
