#!/usr/bin/env node
// The checks for a finished frontend change, run at the same time: npm --prefix frontend run check
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

const cwd = fileURLToPath(new URL("..", import.meta.url));

function check(name) {
  const started = performance.now();
  return new Promise((resolve) => {
    const child = spawn("npm", ["run", "--silent", name], { cwd });
    let output = "";
    child.stdout.on("data", (chunk) => { output += chunk; });
    child.stderr.on("data", (chunk) => { output += chunk; });
    child.once("error", (error) => resolve({ name, output: String(error), failed: true }));
    child.once("close", (code) => {
      const failed = code !== 0;
      console.log(`${failed ? "FAILED" : "passed"}  ${name}  ${((performance.now() - started) / 1000).toFixed(1)}s`);
      resolve({ name, output, failed });
    });
  });
}

const failures = (await Promise.all(["test:fast", "typecheck", "lint"].map(check))).filter((result) => result.failed);
for (const { name, output } of failures) console.log(`\n--- ${name} ---\n${output}`);
if (failures.length) process.exitCode = 1;
