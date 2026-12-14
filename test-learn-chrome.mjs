import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (name) => readFileSync(new URL(name, import.meta.url), "utf8");
const nav = read("site-nav.js");
const learn = read("tutorials.html");
const guides = read("guides.html");
const quiz = read("rkt-quiz.html");

test("learn subnav has no duplicate search trigger", () => {
  assert.doesNotMatch(nav, /lb-search/);
  assert.doesNotMatch(nav, /Search the Learn section/);
});

test("learn subnav has no hamburger and no extra strip row", () => {
  assert.doesNotMatch(nav, /learn-strip/);
  assert.doesNotMatch(nav, /&#9776;|\u2630/);
  assert.doesNotMatch(nav, /html\.learn-hub #siteNav \.learn-chapters/);
});

test("only the learn hub gets the mobile chapters trigger, as a text button", () => {
  assert.match(nav, /id="learnChaptersBtn"/);
  assert.match(nav, />Chapters</);
  assert.doesNotMatch(nav, />Menu</);
});

test("learn hub toolbar keeps breadcrumb + copy link but drops search and theme", () => {
  assert.doesNotMatch(learn, /data-spot/);
  assert.doesNotMatch(learn, /data-theme/);
  assert.doesNotMatch(learn, /sb-search \.kbd/);
  assert.match(learn, /data-copylink/);
});

test("resources toolbar drops the duplicate theme toggle", () => {
  assert.doesNotMatch(guides, /data-theme/);
});

test("quiz page does not inject empty menu chrome", () => {
  assert.doesNotMatch(nav, /learn-quiz/);
  assert.doesNotMatch(quiz, /openSidebar/);
});
