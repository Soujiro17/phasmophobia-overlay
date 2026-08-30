import {
  createHarnessManifest,
  TEST_HARNESS_VERSION,
  type HarnessArtifact,
  type HarnessArtifactManifest,
} from "./contract.ts";

export interface ArtifactSink {
  write(artifact: HarnessArtifact, content: string | Uint8Array): Promise<void>;
}

export class HarnessArtifactCollector {
  private readonly artifacts: HarnessArtifact[] = [];

  constructor(private readonly sink: ArtifactSink) {}

  async capture(
    artifact: Omit<HarnessArtifact, "status">,
    content: string | Uint8Array,
  ): Promise<void> {
    const complete = { ...artifact, status: "captured" as const };
    await this.sink.write(complete, content);
    this.artifacts.push(complete);
  }

  recordNotRun(artifact: Omit<HarnessArtifact, "status">): void {
    this.artifacts.push({ ...artifact, status: "not-run" });
  }

  recordFailure(artifact: Omit<HarnessArtifact, "status">): void {
    this.artifacts.push({ ...artifact, status: "failed" });
  }

  manifest(commit: string): HarnessArtifactManifest {
    return createHarnessManifest(commit, this.artifacts);
  }

  static version(): typeof TEST_HARNESS_VERSION {
    return TEST_HARNESS_VERSION;
  }
}
