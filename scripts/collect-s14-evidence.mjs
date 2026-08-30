/* global process, console */

import { createHash } from "node:crypto";
import { readdir, readFile, stat, writeFile, mkdir } from "node:fs/promises";
import { dirname, relative, resolve } from "node:path";

const root = resolve(process.cwd());
const traceabilityPath = resolve(
  root,
  process.env.S14_TRACEABILITY ?? "docs/v1.0-spec-traceability.md",
);
const checklistPath = resolve(root, "phasmo-overlay-production-checklist.md");
const outputPath = resolve(
  root,
  process.env.S14_LEDGER_OUT ?? "artifacts/s14/evidence-ledger.json",
);
const packetPath = process.env.S14_EVIDENCE_PACKET
  ? resolve(root, process.env.S14_EVIDENCE_PACKET)
  : undefined;

const MANUAL_CLASS = /MANUAL/iu;
const RESULT_VALUES = new Set(["PASS", "FAIL", "NOT_RUN", "BLOCKED"]);

async function exists(path) {
  try {
    await stat(path);
    return true;
  } catch {
    return false;
  }
}

async function sha256(path) {
  const hash = createHash("sha256");
  hash.update(await readFile(path));
  return hash.digest("hex");
}

function cells(line) {
  return line
    .trim()
    .replace(/^\|/, "")
    .replace(/\|$/, "")
    .split("|")
    .map((cell) => cell.trim());
}

function parseTraceRows(markdown) {
  const rows = [];
  for (const [index, line] of markdown.split(/\r?\n/u).entries()) {
    if (!/^\|\s*TR-\d{3}\s*\|/u.test(line)) continue;
    const values = cells(line);
    if (values.length !== 11) {
      throw new Error(`trace row at line ${index + 1} has ${values.length} columns`);
    }
    rows.push({
      traceId: values[0],
      section: values[1],
      sourceHeading: values[2],
      requirement: values[3],
      priority: values[4],
      owner: values[5],
      criterion: values[6],
      evidenceRequired: values[7],
      classification: values[8],
      dependencies: values[9],
      sourceStatus: values[10],
      sourceLine: index + 1,
    });
  }
  return rows;
}

function auditTraceRows(rows, checklist) {
  const expectedBoxes = (checklist.match(/-\s*\[\s\]/gu) ?? []).length;
  const ids = rows.map((row) => row.traceId);
  const seen = new Set();
  const duplicates = [];
  for (const id of ids) {
    if (seen.has(id)) duplicates.push(id);
    seen.add(id);
  }
  const expectedIds = Array.from(
    { length: expectedBoxes },
    (_, index) => `TR-${String(index + 1).padStart(3, "0")}`,
  );
  const missing = expectedIds.filter((id) => !seen.has(id));
  const unexpected = ids.filter((id) => !expectedIds.includes(id));
  const ordered = ids.every((id, index) => id === expectedIds[index]);
  return {
    expectedBoxes,
    actualRows: rows.length,
    expectedIds,
    duplicates,
    missing,
    unexpected,
    ordered,
    pass:
      expectedBoxes === rows.length &&
      duplicates.length === 0 &&
      missing.length === 0 &&
      unexpected.length === 0 &&
      ordered,
  };
}

async function filesUnder(directory) {
  if (!(await exists(directory))) return [];
  const result = [];
  async function walk(path) {
    for (const entry of await readdir(path, { withFileTypes: true })) {
      if (entry.name === "node_modules" || entry.name === ".git") continue;
      const child = resolve(path, entry.name);
      if (entry.isDirectory()) await walk(child);
      else result.push(child);
    }
  }
  await walk(directory);
  return result.sort();
}

async function collectAutomationArtifacts() {
  const paths = new Set();
  for (const path of await filesUnder(resolve(root, "artifacts"))) paths.add(path);
  for (const path of await filesUnder(resolve(root, "docs"))) {
    if (/^s(?:10|11|12|13)-.*\.(?:json|md)$/iu.test(relative(resolve(root, "docs"), path)))
      paths.add(path);
  }

  const artifacts = [];
  for (const path of [...paths].sort()) {
    if (path === outputPath || /artifacts[\\/]s14[\\/]evidence-ledger\.json$/iu.test(path))
      continue;
    const record = {
      path: relative(root, path).replaceAll("\\", "/"),
      sha256: await sha256(path),
      bytes: (await stat(path)).size,
      role: "supporting-automation-evidence",
    };
    if (path.endsWith(".json")) {
      try {
        const value = JSON.parse(await readFile(path, "utf8"));
        if (typeof value.status === "string") record.reportedStatus = value.status;
        if (Array.isArray(value.limits)) record.limitations = value.limits;
      } catch {
        record.reportedStatus = "UNPARSEABLE_REPORT";
      }
    }
    artifacts.push(record);
  }
  return artifacts;
}

function environmentSection(markdown) {
  const heading = markdown.match(/^##\s+Environment[^\n]*$/imu);
  if (heading) {
    const section = markdown.slice(heading.index + heading[0].length);
    return section.split(/^##\s+/mu, 1)[0];
  }
  return markdown.split(/\r?\n/u).slice(0, 16).join("\n");
}

function hasCompleteEnvironment(markdown) {
  const section = environmentSection(markdown);
  const hasTester = /tester\s*\/\s*date[^\n|]*(?!NOT_RUN|TBD|_{3,})/iu.test(section);
  const hasEvidenceRoot = /(?:evidence|artifact)\s+root[^\n|]*(?!NOT_RUN|TBD|_{3,})/iu.test(
    section,
  );
  const hasPlaceholder = /(?:NOT_RUN|TBD|_{3,})/iu.test(section);
  return hasTester && hasEvidenceRoot && !hasPlaceholder;
}

function parseManualRows(markdown, path) {
  const result = [];
  const environmentComplete = hasCompleteEnvironment(markdown);
  for (const line of markdown.split(/\r?\n/u)) {
    if (!/^\|\s*TR-\d{3}\s*\|/u.test(line)) continue;
    const values = cells(line);
    const traceId = values[0];
    const resultIndex = values.findLastIndex((value) => RESULT_VALUES.has(value.toUpperCase()));
    if (resultIndex < 0) continue;
    const outcome = values[resultIndex].toUpperCase();
    const actual = values[resultIndex - 1] ?? "";
    const evidence = values[resultIndex + 1] ?? "";
    result.push({
      traceId,
      path: relative(root, path).replaceAll("\\", "/"),
      outcome,
      actual,
      evidence,
      validPass:
        outcome === "PASS" &&
        actual.length > 0 &&
        !/^NOT_RUN$|^TBD$|^_{3,}$/iu.test(actual) &&
        evidence.length > 0 &&
        !/^NOT_RUN$|^TBD$|^_{3,}$/iu.test(evidence) &&
        environmentComplete,
    });
  }
  return result;
}

async function collectManualRows() {
  const result = [];
  for (const path of await filesUnder(resolve(root, "tests/manual"))) {
    if (!path.endsWith(".md")) continue;
    result.push(...parseManualRows(await readFile(path, "utf8"), path));
  }
  return result;
}

async function loadPacket() {
  if (!packetPath || !(await exists(packetPath))) return new Map();
  const value = JSON.parse(await readFile(packetPath, "utf8"));
  const records = Array.isArray(value) ? value : value.records;
  if (!Array.isArray(records)) throw new Error("S14 evidence packet must contain a records array");
  return new Map(
    records.filter((record) => record?.traceId).map((record) => [record.traceId, record]),
  );
}

function packetPassIsValid(packet, row, manualById) {
  if (!packet || String(packet.result).toUpperCase() !== "PASS") return false;
  for (const field of ["testIds", "commandOrRun", "artifactPaths", "reviewer", "timestamp"]) {
    if (field === "reviewer" || field === "timestamp") {
      if (!packet[field]) return false;
    } else if (!Array.isArray(packet[field]) || packet[field].length === 0) {
      return false;
    }
  }
  if (MANUAL_CLASS.test(row.classification)) {
    const manual = manualById.get(row.traceId);
    return Boolean(manual?.validPass);
  }
  return true;
}

function statusFor(row, packet, manualById) {
  if (row.classification === "DEFERRED") return "DEFERRED_NON_BLOCKING";
  const manual = manualById.get(row.traceId);
  if (MANUAL_CLASS.test(row.classification)) {
    if (manual?.outcome === "FAIL") return "FAIL";
    if (packetPassIsValid(packet, row, manualById)) return "PASS";
    return manual ? (manual.outcome === "PASS" ? "BLOCKED" : "NOT_RUN") : "BLOCKED";
  }
  return packetPassIsValid(packet, row, manualById) ? "PASS" : "NOT_RUN";
}

async function main() {
  const [traceability, checklist] = await Promise.all([
    readFile(traceabilityPath, "utf8"),
    readFile(checklistPath, "utf8"),
  ]);
  const rows = parseTraceRows(traceability);
  const traceAudit = auditTraceRows(rows, checklist);
  const [automationArtifacts, manualRows, packet] = await Promise.all([
    collectAutomationArtifacts(),
    collectManualRows(),
    loadPacket(),
  ]);
  const manualById = new Map(manualRows.map((row) => [row.traceId, row]));
  const records = rows.map((row) => {
    const supplied = packet.get(row.traceId);
    const result = statusFor(row, supplied, manualById);
    const packetEvidence = supplied?.artifactPaths ?? [];
    return {
      traceId: row.traceId,
      requirement: row.requirement,
      section: row.section,
      sourceHeading: row.sourceHeading,
      sourceLine: row.sourceLine,
      priority: row.priority,
      owner: row.owner,
      classification: row.classification,
      dependencies: row.dependencies,
      criterion: row.criterion,
      evidenceRequired: row.evidenceRequired,
      sourceStatus: row.sourceStatus,
      result,
      implementationRef: supplied?.implementationRef ?? null,
      testIds: supplied?.testIds ?? [],
      commandOrRun: supplied?.commandOrRun ?? [],
      coverageOrMeasurement: supplied?.coverageOrMeasurement ?? null,
      environment: supplied?.environment ?? null,
      artifactPaths: packetEvidence,
      reviewer: supplied?.reviewer ?? null,
      timestamp: supplied?.timestamp ?? null,
      manualSheet: manualById.get(row.traceId)?.path ?? null,
      observation:
        result === "PASS"
          ? (supplied?.observation ?? manualById.get(row.traceId)?.actual ?? null)
          : "No complete row-level evidence packet; this is not a PASS claim.",
    };
  });
  const counts = Object.fromEntries(
    [...new Set(records.map((record) => record.result))].map((result) => [
      result,
      records.filter((record) => record.result === result).length,
    ]),
  );
  const sourceHash = await sha256(checklistPath);
  const report = {
    schema: "phasmo-overlay/s14-evidence-ledger/v1",
    generatedAt: new Date().toISOString(),
    source: {
      checklistPath: relative(root, checklistPath).replaceAll("\\", "/"),
      checklistSha256: sourceHash,
      traceabilityPath: relative(root, traceabilityPath).replaceAll("\\", "/"),
      traceAudit,
    },
    policy: {
      passRequiresExplicitPacket: true,
      manualPassRequiresObservationAndEvidence: true,
      missingHumanObservation: "BLOCKED_OR_NOT_RUN",
      claims: [
        "This collector inventories evidence and does not execute tests, sign artifacts, publish releases, or change system state.",
        "Automated reports are not mapped to a requirement as PASS without an explicit packet record.",
        "No Windows, Phasmophobia, clean-machine, installer, signing, or permission result is inferred.",
      ],
    },
    inputs: {
      evidencePacket: packetPath ? relative(root, packetPath).replaceAll("\\", "/") : null,
      automationArtifacts,
      manualRows,
    },
    summary: {
      traceRows: records.length,
      counts,
      releaseBlocked: records.some(
        (record) =>
          record.priority === "P0" &&
          record.result !== "PASS" &&
          record.result !== "DEFERRED_NON_BLOCKING",
      ),
    },
    records,
  };
  await mkdir(dirname(outputPath), { recursive: true });
  await writeFile(outputPath, `${JSON.stringify(report, null, 2)}\n`, "utf8");
  console.log(`S14 evidence ledger: ${relative(root, outputPath).replaceAll("\\", "/")}`);
  console.log(
    `Trace audit: ${traceAudit.pass ? "PASS" : "FAIL"} (${rows.length}/${traceAudit.expectedBoxes} rows)`,
  );
  console.log(`Result counts: ${JSON.stringify(counts)}`);
  if (!traceAudit.pass) process.exitCode = 2;
}

await main();
