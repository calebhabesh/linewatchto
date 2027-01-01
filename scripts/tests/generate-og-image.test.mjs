import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { describe, it } from "node:test";
import { promisify } from "node:util";
import { parseOgCliArgs } from "../../frontend/scripts/generate-og-image.mjs";

const execFileAsync = promisify(execFile);
const generatorScriptPath = new URL("../../frontend/scripts/generate-og-image.mjs", import.meta.url).pathname;

describe("generate-og-image CLI", () => {
  it("parses CLI arguments and flags correctly", () => {
    const parsed = parseOgCliArgs([
      "--input", "source.png",
      "--output", "dest.png",
      "--style", "blur",
      "--width", "1200",
      "--height", "630",
    ]);

    assert.equal(parsed.input, "source.png");
    assert.equal(parsed.output, "dest.png");
    assert.equal(parsed.style, "blur");
    assert.equal(parsed.width, 1200);
    assert.equal(parsed.height, 630);
    assert.equal(parsed.help, false);
  });

  it("supports shorthand and equals syntax for options", () => {
    const parsed = parseOgCliArgs([
      "-i", "input.png",
      "-o", "output.png",
      "-s", "glass",
    ]);
    assert.equal(parsed.input, "input.png");
    assert.equal(parsed.output, "output.png");
    assert.equal(parsed.style, "glass");

    const parsedEquals = parseOgCliArgs([
      "--input=image.png",
      "--output=og.png",
      "--style=blur",
      "--width=1920",
      "--height=1080",
    ]);
    assert.equal(parsedEquals.input, "image.png");
    assert.equal(parsedEquals.output, "og.png");
    assert.equal(parsedEquals.style, "blur");
    assert.equal(parsedEquals.width, 1920);
    assert.equal(parsedEquals.height, 1080);
  });

  it("respects wrapper default styles", () => {
    assert.equal(parseOgCliArgs([], { defaultStyle: "blur" }).style, "blur");
    assert.equal(parseOgCliArgs([], { defaultStyle: "glass" }).style, "glass");
  });

  it("fails with a clear message when required input is missing", async () => {
    await assert.rejects(
      async () => {
        await execFileAsync(process.execPath, [generatorScriptPath]);
      },
      (error) => {
        assert.equal(error.code, 1);
        assert.match(error.stderr, /Error: Missing required input image/);
        return true;
      },
    );
  });

  it("fails with an informative error when the input file does not exist", async () => {
    await assert.rejects(
      async () => {
        await execFileAsync(process.execPath, [generatorScriptPath, "--input", "/tmp/nonexistent-og-source-image.png"]);
      },
      (error) => {
        assert.equal(error.code, 1);
        assert.match(error.stderr, /Error: Source image not found/);
        return true;
      },
    );
  });

  it("fails cleanly when an invalid style preset is requested", async () => {
    await assert.rejects(
      async () => {
        await execFileAsync(process.execPath, [generatorScriptPath, "--style", "neon-rainbow", "--input", "fake.png"]);
      },
      (error) => {
        assert.equal(error.code, 1);
        assert.match(error.stderr, /Error: Unknown style "neon-rainbow"/);
        return true;
      },
    );
  });
});
