import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";

test("Q04 CI runs UI and real portable-server browser regressions", async () => {
  const workflow = await readFile(".github/workflows/ci.yml", "utf8");
  assert.match(workflow, /run: pnpm (?:run )?test:ui/);
  assert.match(workflow, /run: pnpm (?:run )?typecheck/);
  assert.match(workflow, /run: pnpm test\s[\s\S]+run: pnpm test:repair/);
  assert.doesNotMatch(workflow, /continue-on-error:\s*true/);
  assert.match(workflow, /run: pnpm (?:run )?test:repair/);
  const { scripts } = JSON.parse(await readFile("package.json", "utf8"));
  assert.match(scripts["test:repair"], /tests\/repair\/(?:browser|\*)\.mjs/);
});

test("Q05 published ZIP names and verification examples match the r1 handoff", async () => {
  const readme = await readFile("README.md", "utf8");
  const inventory = await readFile("docs/handoffs/v1.3.4-r1-release.md", "utf8");
  const names = [...inventory.matchAll(/^\| (Anthropology-Canteen-[^ ]+-r1\.zip) \|/gm)].map(m => m[1]);
  assert.equal(names.length, 3);
  for (const name of names) {
    assert.ok(readme.split(name).length >= 3, name);
    assert.ok(inventory.includes("| " + name + ".sha256 |"));
    assert.ok(readme.split("\n").some(line =>
      line.startsWith(name.includes("Windows") ? "Get-FileHash " : "shasum -a 256 ") &&
      line.includes(name + '"')), name);
  }
  assert.doesNotMatch(readme, /尚未完成 v1\.3\.4 的 macOS 原生验收|v1\.3\.4\.zip/);
  assert.match(readme, /v1\.3\.4-r1-verification\.md/);
});
