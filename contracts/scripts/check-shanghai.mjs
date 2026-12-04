#!/usr/bin/env node
/**
 * Self-contained Shanghai EVM Opcode Compliance Checker
 * Scans Foundry (`out/`) or Hardhat (`artifacts/`) JSON build artifacts for
 * post-Shanghai / Cancun opcodes disallowed on QDay Aevum Testnet:
 *   - 0x49 BLOBHASH
 *   - 0x4a BLOBBASEFEE
 *   - 0x5c TLOAD
 *   - 0x5d TSTORE
 *   - 0x5e MCOPY
 */

import fs from "fs";
import path from "path";

const FORBIDDEN_OPCODES = {
  0x49: "BLOBHASH",
  0x4a: "BLOBBASEFEE",
  0x5c: "TLOAD",
  0x5d: "TSTORE",
  0x5e: "MCOPY",
};

function collectJsonFiles(dir) {
  const results = [];
  if (!fs.existsSync(dir)) return results;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...collectJsonFiles(full));
    } else if (entry.isFile() && entry.name.endsWith(".json") && !entry.name.endsWith(".dbg.json")) {
      results.push(full);
    }
  }
  return results;
}

function extractBytecodeHex(json) {
  const candidates = [];
  if (typeof json.bytecode === "string") candidates.push(["bytecode", json.bytecode]);
  if (json.bytecode && typeof json.bytecode.object === "string") candidates.push(["bytecode.object", json.bytecode.object]);
  if (typeof json.deployedBytecode === "string") candidates.push(["deployedBytecode", json.deployedBytecode]);
  if (json.deployedBytecode && typeof json.deployedBytecode.object === "string") {
    candidates.push(["deployedBytecode.object", json.deployedBytecode.object]);
  }
  return candidates.filter(([, hex]) => hex && hex !== "0x" && hex.length > 2);
}

/**
 * Strip trailing CBOR metadata if present (last 2 bytes encode metadata length)
 * and walk EVM instructions skipping PUSH1..PUSH32 immediate bytes.
 */
function scanBytecode(hex) {
  const clean = hex.startsWith("0x") ? hex.slice(2) : hex;
  const bytes = Buffer.from(clean, "hex");
  const hits = [];

  let i = 0;
  while (i < bytes.length) {
    const op = bytes[i];
    if (FORBIDDEN_OPCODES[op]) {
      hits.push({ offset: i, opcode: `0x${op.toString(16)}`, name: FORBIDDEN_OPCODES[op] });
    }
    if (op >= 0x60 && op <= 0x7f) {
      const pushBytes = op - 0x5f;
      i += 1 + pushBytes;
    } else {
      i += 1;
    }
  }
  return hits;
}

function main() {
  const targetDir = path.resolve(process.cwd(), process.argv[2] || "out");
  if (!fs.existsSync(targetDir)) {
    console.error(`Artifact directory not found: ${targetDir}`);
    console.error("Run 'forge build' or 'npx hardhat compile' first.");
    process.exit(1);
  }

  const files = collectJsonFiles(targetDir);
  let checkedBlobs = 0;
  let violations = 0;

  for (const file of files) {
    let parsed;
    try {
      parsed = JSON.parse(fs.readFileSync(file, "utf8"));
    } catch {
      continue;
    }
    const blobs = extractBytecodeHex(parsed);
    for (const [label, hex] of blobs) {
      checkedBlobs += 1;
      const hits = scanBytecode(hex);
      if (hits.length > 0) {
        violations += hits.length;
        const rel = path.relative(process.cwd(), file);
        console.error(`✗ ${rel} (${label}): forbidden Cancun opcodes found:`, hits);
      }
    }
  }

  if (checkedBlobs === 0) {
    console.error(`No bytecode blobs found under ${targetDir}.`);
    process.exit(1);
  }

  if (violations > 0) {
    console.error(`Failed: ${violations} forbidden Cancun opcode(s) detected across ${checkedBlobs} blobs.`);
    process.exit(1);
  }

  console.log(`✓ ${checkedBlobs} bytecode blobs checked under ${path.relative(process.cwd(), targetDir) || "."}: Shanghai-safe.`);
}

main();
