/* global console */

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (relativePath) =>
  readFileSync(path.join(root, relativePath), "utf8").replaceAll("\r\n", "\n");

const checklist = read("phasmo-overlay-production-checklist.md");
const traceability = read("docs/v1.0-spec-traceability.md");
const register = read("docs/s15-deferred-roadmap.md");

const fail = (message) => {
  throw new Error(`S15 deferred register validation failed: ${message}`);
};

const section29 = checklist.match(/^# 29\..*\n([\s\S]*?)(?=^# 30\.)/m)?.[1];
if (!section29) fail("checklist section §29 was not found");

const sourceRows = [];
let currentScope;
let currentPriority;
for (const line of section29.split("\n")) {
  const heading = line.match(/^## (.+?)\s+—\s+(P1|V2|Experimental)\s*$/u);
  if (heading) {
    currentScope = heading[1];
    currentPriority = heading[2];
    continue;
  }

  const item = line.match(/^- \[ \] (.+)$/u);
  if (item) {
    if (!currentScope || !currentPriority) fail(`deferred item has no scope/priority: ${item[1]}`);
    sourceRows.push({ item: item[1], scope: currentScope, priority: currentPriority });
  }
}

const splitTableRow = (line) =>
  line
    .split("|")
    .slice(1, -1)
    .map((cell) => cell.trim());
const matrixRows = traceability
  .split("\n")
  .filter((line) => /^\| TR-\d{3}\s+\| §29 \|/u.test(line))
  .map((line) => {
    const cells = splitTableRow(line);
    if (cells.length !== 11) fail(`traceability row has ${cells.length} cells: ${line}`);
    return {
      id: cells[0],
      heading: cells[2],
      item: cells[3],
      owner: cells[5],
      classification: cells[8],
      status: cells[10],
    };
  });

const registerRows = register
  .split("\n")
  .filter((line) => /^\| TR-\d{3}\s+\|/u.test(line))
  .map((line) => {
    const cells = splitTableRow(line);
    if (cells.length !== 7) fail(`register row has ${cells.length} cells: ${line}`);
    return {
      id: cells[0],
      scope: cells[1],
      priority: cells[2],
      item: cells[3],
      gateStatus: cells[6],
    };
  });

const ids = (rows) => rows.map((row) => row.id);
const assertExactIds = (label, actual, expected) => {
  if (
    actual.length !== expected.length ||
    new Set(actual).size !== actual.length ||
    actual.some((id, index) => id !== expected[index])
  ) {
    fail(`${label} IDs ${actual.join(", ")} do not exactly match ${expected.join(", ")}`);
  }
};

if (sourceRows.length !== 9) fail(`expected 9 §29 checklist rows, found ${sourceRows.length}`);
if (matrixRows.length !== sourceRows.length)
  fail(`expected ${sourceRows.length} §29 traceability rows, found ${matrixRows.length}`);
if (registerRows.length !== sourceRows.length)
  fail(`expected ${sourceRows.length} register rows, found ${registerRows.length}`);

const expectedIds = matrixRows.map((row) => row.id);
assertExactIds("register", ids(registerRows), expectedIds);

for (const [index, sourceRow] of sourceRows.entries()) {
  const matrixRow = matrixRows[index];
  const registerRow = registerRows[index];
  if (!matrixRow.heading.includes(`${sourceRow.scope} — ${sourceRow.priority}`)) {
    fail(
      `${matrixRow.id} does not preserve source scope/priority ${sourceRow.scope} — ${sourceRow.priority}`,
    );
  }
  if (matrixRow.item !== sourceRow.item)
    fail(`${matrixRow.id} item does not match checklist: ${matrixRow.item}`);
  if (matrixRow.owner !== "S15 Deferred/non-blocking")
    fail(`${matrixRow.id} is owned by ${matrixRow.owner}`);
  if (matrixRow.classification !== "DEFERRED")
    fail(`${matrixRow.id} classification is ${matrixRow.classification}`);
  if (matrixRow.status !== "DEFERRED_NON_BLOCKING")
    fail(`${matrixRow.id} status is ${matrixRow.status}`);

  if (registerRow.scope !== sourceRow.scope)
    fail(`${registerRow.id} scope does not match checklist`);
  if (registerRow.priority !== sourceRow.priority)
    fail(`${registerRow.id} priority does not match checklist`);
  if (registerRow.item !== sourceRow.item) fail(`${registerRow.id} item does not match checklist`);
  if (registerRow.gateStatus !== "EXCLUDED_FROM_V1_RELEASE_GATES")
    fail(`${registerRow.id} is not excluded from v1 release gates`);
  if (/\bPASS\b|V1_PASS|PASS_RELEASE/iu.test(registerRow.gateStatus))
    fail(`${registerRow.id} is labelled as a v1 PASS`);
}

console.log(
  `S15 deferred register validation passed: ${sourceRows.length} rows, ${expectedIds[0]}–${expectedIds.at(-1)}.`,
);
