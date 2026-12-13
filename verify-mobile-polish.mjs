import assert from "node:assert/strict";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const puppeteer = require(process.env.PUPPETEER_CORE_PATH || "puppeteer-core");

const BASE = process.env.Z7_BASE_URL || "http://127.0.0.1:8099";
const CLUB = process.env.Z7_TEST_CLUB || "sukedhara";
const PASSWORD = process.env.Z7_TEST_PASSWORD;

async function checkAdmin(browser) {
  assert.ok(PASSWORD, "Set Z7_TEST_PASSWORD to the club's local test password before running admin checks.");
  const page = await browser.newPage();
  await page.setViewport({
    width: 390,
    height: 844,
    isMobile: true,
    hasTouch: true,
    deviceScaleFactor: 2
  });
  await page.goto(`${BASE}/admin.html`, { waitUntil: "networkidle2", timeout: 60000 });
  await page.select("#clubSelect", CLUB);
  await page.type("#password", PASSWORD);
  await page.click('#loginForm button[type="submit"]');
  await page.waitForFunction(
    () => document.body.classList.contains("has-sidebar"),
    { timeout: 30000 }
  );

  await page.waitForSelector("#learnSearchInput", { timeout: 15000 });
  const closedSearch = await page.evaluate(() => {
    const spot = document.querySelector("#lbSpot");
    const overlay = document.querySelector("#lspotlight");
    const style = getComputedStyle(spot);
    return {
      hidden: spot.classList.contains("hide"),
      position: style.position,
      opacity: Number(style.opacity),
      overlayOpacity: Number(getComputedStyle(overlay).opacity)
    };
  });
  assert.ok(closedSearch.hidden && closedSearch.position === "fixed" &&
    closedSearch.opacity <= 0.01 && closedSearch.overlayOpacity <= 0.01,
    `Closed site-search UI should stay hidden and out of page flow in mobile Club Admin: ${JSON.stringify(closedSearch)}`);

  await page.evaluate(() => window.LearnSpot.open());
  await page.waitForFunction(() => document.querySelector("#lspotlight")?.classList.contains("on"));
  const openSearch = await page.$eval("#learnSearchInput", el => {
    const r = el.getBoundingClientRect();
    return { focused: document.activeElement === el, width: r.width, top: r.top, bottom: r.bottom, height: innerHeight };
  });
  assert.ok(openSearch.width > 0 && openSearch.top >= 0 && openSearch.bottom <= openSearch.height,
    `Site search should remain usable when opened on mobile: ${JSON.stringify(openSearch)}`);
  await page.evaluate(() => window.LearnSpot.collapse());

  const header = await page.evaluate(() => {
    const title = document.querySelector(".dash-header h2");
    const actions = document.querySelector(".dash-header > div:last-child");
    const parent = document.querySelector(".dash-header");
    const tr = el => {
      const r = el.getBoundingClientRect();
      return { left: r.left, right: r.right, top: r.top, bottom: r.bottom };
    };
    return { title: tr(title), actions: tr(actions), parent: tr(parent), width: innerWidth };
  });
  assert.ok(header.title.left >= 0 && header.title.right <= header.width,
    `Dashboard title exceeds mobile viewport: ${JSON.stringify(header)}`);
  assert.ok(Math.abs(header.title.top - header.actions.top) <= 8,
    `Dashboard actions wrap away from the title on mobile: ${JSON.stringify(header)}`);

  await page.evaluate(() => switchView("minutes"));
  await page.waitForFunction(() => document.querySelector("#view-minutes")?.classList.contains("active"));
  const minutesGrid = await page.$eval("#view-minutes .row4", el => getComputedStyle(el).gridTemplateColumns);
  assert.equal(minutesGrid.trim().split(/\s+/).length, 1,
    `Minutes attendance grid should be one column on mobile, got ${minutesGrid}`);
  await page.evaluate(() => switchView("finance"));
  const financeTable = await page.$eval("#view-finance .a-table-scroll", el => {
    const r = el.getBoundingClientRect();
    return { left: r.left, right: r.right, clientWidth: el.clientWidth, scrollWidth: el.scrollWidth, viewport: innerWidth };
  });
  assert.ok(financeTable.left >= 0 && financeTable.right <= financeTable.viewport + 1,
    `Treasury table scroll area escapes the mobile viewport: ${JSON.stringify(financeTable)}`);

  for (const view of ["projects", "projects-list", "clubpage", "barometer", "dues", "events", "analytics", "minutes", "finance", "district", "distevents"]) {
    await page.evaluate(name => switchView(name), view);
    await page.waitForFunction(() => {
      const active = document.querySelector(".view.active");
      return active && active.getAnimations().every(animation => animation.playState === "finished");
    }, { timeout: 5000 });
    const overflow = await page.evaluate(() => ({
      viewport: innerWidth,
      document: document.documentElement.scrollWidth,
      gutters: (() => {
        const wrap = document.querySelector("#dashboard > .wrap");
        const r = wrap.getBoundingClientRect();
        const style = getComputedStyle(wrap);
        return {
          left: r.left + parseFloat(style.paddingLeft),
          right: innerWidth - (r.right - parseFloat(style.paddingRight)),
          paddingLeft: parseFloat(style.paddingLeft),
          paddingRight: parseFloat(style.paddingRight)
        };
      })(),
      controls: [...document.querySelectorAll(".view.active input, .view.active select, .view.active textarea, .view.active button")]
        .filter(el => {
          const r = el.getBoundingClientRect();
          const s = getComputedStyle(el);
          return r.width && r.height && s.display !== "none" && s.visibility !== "hidden" &&
            (r.left < -1 || r.right > innerWidth + 1);
        })
        .slice(0, 5)
        .map(el => {
          const r = el.getBoundingClientRect();
          return { tag: el.tagName, id: el.id, left: r.left, right: r.right };
        })
    }));
    assert.ok(overflow.gutters.paddingLeft >= 16 && overflow.gutters.paddingRight >= 16,
      `Club Admin "${view}" needs balanced phone gutters (at least 16px): ${JSON.stringify(overflow.gutters)}`);
    assert.ok(overflow.document <= overflow.viewport + 1 && overflow.controls.length === 0,
      `Club Admin "${view}" overflows at 390px: ${JSON.stringify(overflow)}`);
  }

  await page.setViewport({ width: 1440, height: 1000, deviceScaleFactor: 1 });
  await page.evaluate(() => switchView("projects"));
  const desktopWidth = await page.evaluate(() => ({
    viewport: innerWidth,
    document: document.documentElement.scrollWidth
  }));
  assert.ok(desktopWidth.document <= desktopWidth.viewport + 1,
    `Admin dashboard overflows at desktop width: ${JSON.stringify(desktopWidth)}`);

  await page.close();
}

async function checkLogin(browser) {
  const page = await browser.newPage();
  await page.setViewport({ width: 390, height: 844, isMobile: true, deviceScaleFactor: 2 });
  await page.goto(`${BASE}/admin.html`, { waitUntil: "networkidle2", timeout: 60000 });

  assert.equal(await page.$$(".demo-note").then(nodes => nodes.length), 0,
    "The demo-only note should not appear on the Club Admin login page.");
  const mobileCard = await page.$eval("#loginView .login-card", card => {
    const r = card.getBoundingClientRect();
    return { left: r.left, right: r.right, width: r.width, viewport: innerWidth };
  });
  assert.ok(mobileCard.left >= 16 && mobileCard.right <= mobileCard.viewport - 16,
    `Club login card should have balanced mobile margins: ${JSON.stringify(mobileCard)}`);

  await page.$eval("#switchToZonal", el => el.click());
  const zonalCard = await page.$eval("#zonalLoginCard", card => {
    const r = card.getBoundingClientRect();
    return { visible: getComputedStyle(card).display !== "none", left: r.left, right: r.right, viewport: innerWidth };
  });
  assert.ok(zonalCard.visible && zonalCard.left >= 16 && zonalCard.right <= zonalCard.viewport - 16,
    `Zone Team login card should fit the mobile viewport: ${JSON.stringify(zonalCard)}`);

  await page.setViewport({ width: 1440, height: 1000, deviceScaleFactor: 1 });
  await page.$eval("#switchToClub", el => el.click());
  const desktopCard = await page.$eval("#loginView .login-card", card => {
    const r = card.getBoundingClientRect();
    return { left: r.left, right: r.right, width: r.width, viewport: innerWidth };
  });
  assert.ok(desktopCard.width <= 460 &&
    Math.abs(desktopCard.left + desktopCard.right - desktopCard.viewport) <= 2,
    `Club login card should remain centered and restrained on desktop: ${JSON.stringify(desktopCard)}`);
  await page.close();
}

async function checkYearMenu(browser) {
  const page = await browser.newPage();
  await page.setViewport({
    width: 390,
    height: 844,
    isMobile: true,
    hasTouch: true,
    deviceScaleFactor: 2
  });
  await page.goto(`${BASE}/index.html`, { waitUntil: "networkidle2", timeout: 60000 });
  await page.evaluate(() => {
    const top = document.querySelector("#mosaicTabs").getBoundingClientRect().top + scrollY;
    window.scrollTo({ top: Math.max(0, top - 300), behavior: "instant" });
  });
  await new Promise(resolve => setTimeout(resolve, 350));
  await page.tap("#mosaicYearBtn");
  await page.waitForFunction(
    () => document.querySelector("#mosaicYearMenu")?.classList.contains("open"),
    { timeout: 8000 }
  );
  await page.evaluate(() => window.scrollBy(0, 2));
  await new Promise(resolve => setTimeout(resolve, 250));

  const state = await page.$eval("#mosaicYearMenu", el => {
    const style = getComputedStyle(el);
    const color = style.backgroundColor.match(/[\d.]+/g)?.map(Number) || [];
    const menu = el.getBoundingClientRect();
    const button = document.querySelector("#mosaicYearBtn").getBoundingClientRect();
    return {
      hidden: el.hidden,
      open: el.classList.contains("open"),
      opacity: Number(style.opacity),
      backgroundAlpha: color.length > 3 ? color[3] : 1,
      menuTop: menu.top,
      menuBottom: menu.bottom,
      buttonTop: button.top,
      buttonBottom: button.bottom,
      viewportHeight: innerHeight
    };
  });
  assert.ok(!state.hidden && state.open && state.opacity >= 0.99,
    `Year menu disappeared during a small mobile page scroll: ${JSON.stringify(state)}`);
  assert.ok(state.backgroundAlpha >= 0.99,
    `Year menu background is translucent on mobile: ${JSON.stringify(state)}`);
  assert.ok(state.menuTop >= 0 && state.menuBottom <= state.viewportHeight + 1,
    `Year menu is clipped by the mobile viewport: ${JSON.stringify(state)}`);
  const anchoredGap = Math.min(
    Math.abs(state.menuBottom - (state.buttonTop - 8)),
    Math.abs(state.menuTop - (state.buttonBottom + 8))
  );
  assert.ok(anchoredGap <= 20,
    `Year menu no longer tracks its trigger: ${JSON.stringify(state)}`);
  await page.close();
}

async function checkLearnOverview(browser) {
  const page = await browser.newPage();
  await page.setViewport({ width: 390, height: 844, isMobile: true, deviceScaleFactor: 2 });
  await page.goto(`${BASE}/tutorials.html`, { waitUntil: "networkidle2", timeout: 60000 });
  const overviewText = await page.$eval(".overview-hero", el => el.innerText.replace(/\s+/g, " ").trim());
  assert.ok(overviewText.length <= 360,
    `Learn overview is too long to scan quickly (${overviewText.length} characters)`);
  assert.equal(await page.$$(".role-card").then(cards => cards.length), 3,
    "Learn hub should retain its three topic shelves");
  await page.close();
}

(async () => {
  const browser = await puppeteer.launch({
    executablePath: process.env.CHROME_BIN || "C:/Program Files/Google/Chrome/Application/chrome.exe",
    headless: "new",
    args: ["--no-sandbox"]
  });
  const failures = [];
  try {
    for (const [name, check] of [
      ["login", checkLogin],
      ["admin", checkAdmin],
      ["photo wall", checkYearMenu],
      ["learn hub", checkLearnOverview]
    ]) {
      try {
        await check(browser);
        console.log(`PASS ${name}`);
      } catch (error) {
        failures.push({ name, error });
        console.error(`FAIL ${name}: ${error.message}`);
      }
    }
  } finally {
    await browser.close();
  }
  if (failures.length) process.exitCode = 1;
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
