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

test("Q05 current downloads and digest examples match the version and platform names", async () => {
  const { version } = JSON.parse(await readFile("package.json", "utf8"));
  const readme = await readFile("README.md", "utf8");
  const notes = await readFile(`docs/releases/v${version}.md`, "utf8");
  const names = ["Windows-x64", "macOS-Apple-Silicon-arm64", "macOS-Intel-x64"]
    .map(platform => `Anthropology-Canteen-${platform}-v${version}.zip`);
  for (const name of names) {
    assert.ok(notes.includes("`" + name + "`"), name);
    assert.ok(readme.includes("`" + name + "`"), name);
    assert.ok(readme.split("\n").some(line =>
      line.startsWith(name.includes("Windows") ? "Get-FileHash " : "shasum -a 256 ") &&
      line.includes(name + '"')), name);
  }
  assert.deepEqual(new Set(readme.match(/Anthropology-Canteen-[\w.-]+\.zip/g)), new Set(names));
  assert.ok(readme.includes(`docs/releases/v${version}.md`));
  assert.match(readme, /github\.com\/YZYanthrop\/anthropology-canteen\/releases\/latest/);
});

test("Q05 the historical r1 archive retains all three ZIPs and sidecars", async () => {
  const readme = await readFile("README.md", "utf8");
  const inventory = await readFile("docs/handoffs/v1.3.4-r1-release.md", "utf8");
  const names = [...inventory.matchAll(/^\| (Anthropology-Canteen-[^ ]+-r1\.zip) \|/gm)].map(m => m[1]);
  assert.equal(new Set(names).size, 3);
  for (const name of names) assert.ok(inventory.includes("| " + name + ".sha256 |"));
  assert.doesNotMatch(readme, /尚未完成 v1\.3\.4 的 macOS 原生验收|v1\.3\.4\.zip/);
  assert.match(readme, /v1\.3\.4-r1-release\.md/);
  assert.match(readme, /v1\.3\.4-r1-verification\.md/);
});
