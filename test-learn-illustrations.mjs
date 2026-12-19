import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";

const read = (name) => readFileSync(new URL(name, import.meta.url), "utf8");

const HUB_ILLUSTRATIONS = [
  "learn-meetings-agenda.png",
  "learn-board-meetings.png",
  "learn-club-assemblies.png",
  "learn-zrr-visits.png",
  "learn-drr-visits.png",
  "learn-blood-camp-flow.png",
  "learn-grant-application.png",
  "learn-twinship.png",
  "learn-new-club-kickoff.png",
  "learn-projects-environment.png",
  "learn-health-checkup.png",
  "learn-officer-transition.png",
  "learn-project-execution.png",
  "learn-finance.png",
  "learn-public-image.png",
  "learn-professional-development.png",
  "learn-international.png",
  "learn-recognition.png",
  "learn-sponsor-relationship.png",
  "learn-digital-tools.png",
  "learn-wellbeing.png",
  "learn-attendance-makeup.png"
];

const PAGE_ILLUSTRATIONS = [
  ["tutorial-meetings.html", "learn-meetings-agenda.png"],
  ["handbook-grants.html", "learn-grant-application.png"],
  ["tutorial-blood.html", "learn-blood-camp-flow.png"],
  ["handbook-projects.html", "learn-projects-environment.png"],
  ["handbook-newclub.html", "learn-new-club-kickoff.png"]
];

const ROLLBACK_ASSETS = [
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

function assertPng(asset) {
  const assetUrl = new URL(`media/learn/${asset}`, import.meta.url);
  assert.ok(existsSync(assetUrl), `${asset} should exist`);
  const png = readFileSync(assetUrl);
  assert.deepEqual(png.subarray(0, 8), Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), `${asset} should be a PNG`);
  const width = png.readUInt32BE(16);
  const height = png.readUInt32BE(20);
  assert.equal(width * 7, height * 16, `${asset} should match the existing 16:7 illustration frame`);
  const webpUrl = new URL(`media/learn/${asset.replace(/\.png$/, ".webp")}`, import.meta.url);
  assert.ok(existsSync(webpUrl), `${asset.replace(/\.png$/, ".webp")} should exist as the fast WebP source`);
  assert.ok(readFileSync(webpUrl).length < readFileSync(assetUrl).length, `${asset.replace(/\.png$/, ".webp")} should be lighter than its PNG fallback`);
}

test("every Learn hub chapter shows three accessible 16:7 PNG illustrations", () => {
  const hub = read("tutorials.html");
  for (const asset of HUB_ILLUSTRATIONS) {
    const stem = asset.replace(/\.png$/, "");
    assert.match(hub, new RegExp(`img:"media/learn/${asset}",imgMedium:"[^"]+",imgSmall:"[^"]+",alt:"[^"]{20,}"`), `the Learn hub should show ${asset} with descriptive alt text`);
    assert.match(hub, new RegExp(`imgMedium:"media/learn/${stem}-medium\\.png",imgSmall:"media/learn/${stem}-small\\.png"`), `the Learn hub should pair ${stem} with its medium and small illustrations`);
    assertPng(asset);
    assertPng(`${stem}-medium.png`);
    assertPng(`${stem}-small.png`);
  }
  assert.equal(new Set(HUB_ILLUSTRATIONS).size, 22, "the hub set should cover all 22 guides without duplicates");
  assert.match(hub, /type="image\/webp"/, "the hub renderer should offer a WebP source");
});

test("five standalone Learn pages use the same PNGs and keep SVG rollback assets", () => {
  for (const asset of ROLLBACK_ASSETS) {
    assert.ok(existsSync(new URL(`media/learn/${asset}`, import.meta.url)), `${asset} should remain available for rollback`);
  }
  for (const [page, asset] of PAGE_ILLUSTRATIONS) {
    const source = read(page);
    assert.match(source, new RegExp(`img:"media/learn/${asset}",\\s*alt:"[^"]{20,}"`), `${page} should use ${asset} with descriptive alt text`);
    assert.match(source, /type="image\/webp"/, `${page} should offer a WebP source`);
    assertPng(asset);
  }
});
