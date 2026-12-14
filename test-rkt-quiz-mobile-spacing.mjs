import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const html = readFileSync(new URL("./rkt-quiz.html", import.meta.url), "utf8");
const mobileBlock = html.match(
  /^[ \t]*@media\s*\(max-width:\s*600px\)\s*\{\r?\n([\s\S]*?)^[ \t]*\}/m
)?.[1] ?? "";

function mobileRule(selector) {
  return mobileBlock.match(new RegExp(`${selector}\\s*\\{([^{}]*)\\}`))?.[1] ?? "";
}

test("mobile RotaQuiz overview tightens gaps and keeps comfortable card padding", () => {
  const modes = mobileRule("\\.modes");
  const card = mobileRule("\\.mode-card");

  assert.match(modes, /gap:\s*10px/);
  assert.match(modes, /margin:\s*18px\s+0\s+40px/);
  assert.match(card, /padding:\s*18px/);
});
