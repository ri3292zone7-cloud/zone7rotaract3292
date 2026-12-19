import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";

const read = (name) => readFileSync(new URL(name, import.meta.url), "utf8");

test("five Learn pages use accessible 16:7 PNG illustrations and retain SVG rollback assets", () => {
  const illustrations = [
    ["tutorial-meetings.html", "learn-meetings-agenda.png"],
    ["handbook-grants.html", "learn-grant-application.png"],
    ["tutorial-blood.html", "learn-blood-camp-flow.png"],
    ["handbook-projects.html", "learn-projects-environment.png"],
    ["handbook-newclub.html", "learn-new-club-kickoff.png"]
  ];
  const rollbackAssets = [
    "tutorial-meetings-agenda.svg",
    "handbook-grants-apply.svg",
    "tutorial-blood-day.svg",
    "handbook-projects-environment.svg",
    "handbook-newclub-buzz.svg",
    "codex-meetings-agenda.svg",
    "codex-grant-application.svg",
    "codex-blood-day-flow.svg",
    "codex-projects-environment.svg",
    "codex-new-club-kickoff.svg"
  ];

  for (const asset of rollbackAssets) {
    assert.ok(existsSync(new URL(`media/learn/${asset}`, import.meta.url)), `${asset} should remain available for rollback`);
  }

  const hub = read("tutorials.html");
  for (const [page, asset] of illustrations) {
    const source = read(page);
    assert.match(source, new RegExp(`img:"media/learn/${asset}",\\s*alt:"[^"]{20,}"`), `${page} should use ${asset} with descriptive alt text`);
    assert.match(hub, new RegExp(`img:"media/learn/${asset}",alt:"[^"]{20,}"`), `the Learn hub should show ${asset} with descriptive alt text`);

    const assetUrl = new URL(`media/learn/${asset}`, import.meta.url);
    assert.ok(existsSync(assetUrl), `${asset} should exist`);
    const png = readFileSync(assetUrl);
    assert.deepEqual(png.subarray(0, 8), Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), `${asset} should be a PNG`);
    const width = png.readUInt32BE(16);
    const height = png.readUInt32BE(20);
    assert.equal(width * 7, height * 16, `${asset} should match the existing 16:7 illustration frame`);
  }
});
