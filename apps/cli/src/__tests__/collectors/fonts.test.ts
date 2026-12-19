import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { FontsCollector } from "../../collectors/fonts.js";

describe("FontsCollector", () => {
  let tempHome: string;

  beforeEach(async () => {
    tempHome = await mkdtemp(join(tmpdir(), "otter-fonts-test-"));
    await mkdir(join(tempHome, "Library", "Fonts"), { recursive: true });
  });

  afterEach(async () => {
    await rm(tempHome, { recursive: true, force: true });
  });

  it("should collect installed fonts", async () => {
    await writeFile(join(tempHome, "Library", "Fonts", "JetBrainsMono.ttf"), "fake");
    await writeFile(join(tempHome, "Library", "Fonts", "CPMono.otf"), "fake");

    const collector = new FontsCollector(tempHome);
    const result = await collector.collect();

    expect(result.lists).toEqual([
      { name: "CPMono", meta: { type: "font", format: "otf" } },
      { name: "JetBrainsMono", meta: { type: "font", format: "ttf" } },
    ]);
  });

  it("treats files with no extension as 'unknown' format and skips subdirectories", async () => {
    await writeFile(join(tempHome, "Library", "Fonts", "NoExtension"), "fake");
    await mkdir(join(tempHome, "Library", "Fonts", "subdir"));

    const collector = new FontsCollector(tempHome);
    const result = await collector.collect();

    expect(result.lists).toEqual([
      { name: "NoExtension", meta: { type: "font", format: "unknown" } },
    ]);
  });

  it("records non-ENOENT failures when the font directory is unreadable", async () => {
    await rm(join(tempHome, "Library", "Fonts"), { recursive: true });
    await writeFile(join(tempHome, "Library", "Fonts"), "not-a-directory");

    const collector = new FontsCollector(tempHome);
    const result = await collector.collect();

    expect(result.errors.some((e) => e.includes("Failed to read fonts directory"))).toBe(true);
  });

  it("silently ignores ENOENT", async () => {
    await rm(join(tempHome, "Library", "Fonts"), { recursive: true });
    const collector = new FontsCollector(tempHome);
    const result = await collector.collect();
    expect(result.errors).toEqual([]);
    expect(result.lists).toEqual([]);
  });
});
