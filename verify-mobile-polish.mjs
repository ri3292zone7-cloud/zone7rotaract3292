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

  // Mobile bottom bar: Dashboard · Barometer · New Project (centre) · Requests · More
  const tabLayout = await page.evaluate(() => {
    const bar = document.querySelector("#mobTabbar");
    const barRect = bar.getBoundingClientRect();
    const slots = [...bar.querySelectorAll(".mob-tab")].map(tab => {
      const r = tab.getBoundingClientRect();
      return {
        view: tab.getAttribute("data-view") || "more",
        label: (tab.querySelector(".tl")?.textContent || "").trim(),
        centre: Math.round(r.left + r.width / 2)
      };
    });
    const fab = bar.querySelector('.mob-tab[data-view="projects"] .ic');
    const fabRect = fab.getBoundingClientRect();
    return {
      display: getComputedStyle(bar).display,
      slots,
      fab: {
        width: Math.round(fabRect.width),
        height: Math.round(fabRect.height),
        top: Math.round(fabRect.top),
        barTop: Math.round(barRect.top)
      },
      viewport: innerWidth
    };
  });
  assert.equal(tabLayout.display, "grid",
    `Mobile bar should be a fixed five-slot grid: ${JSON.stringify(tabLayout)}`);
  assert.deepEqual(tabLayout.slots.map(slot => slot.view), ["analytics", "barometer", "projects", "guests", "more"],
    `Mobile bar should read Dashboard · Barometer · New Project · Requests · More: ${JSON.stringify(tabLayout.slots)}`);
  assert.ok(Math.abs(tabLayout.slots[2].centre - tabLayout.viewport / 2) <= 6,
    `New Project should occupy the centre slot: ${JSON.stringify(tabLayout.slots)}`);
  assert.ok(tabLayout.fab.width >= 40 && tabLayout.fab.height >= 40 && tabLayout.fab.top < tabLayout.fab.barTop,
    `New Project should be a raised centre button: ${JSON.stringify(tabLayout.fab)}`);

  for (const view of ["guests", "barometer", "analytics", "projects"]) {
    await page.$eval(`#mobTabbar .mob-tab[data-view="${view}"]`, el => el.click());
    const active = await page.evaluate(() => ({
      view: document.querySelector(".view.active")?.id,
      tab: document.querySelector("#mobTabbar .mob-tab.active")?.getAttribute("data-view")
    }));
    assert.equal(active.view, `view-${view}`,
      `Tapping the ${view} tab should open that section, got ${JSON.stringify(active)}`);
    assert.equal(active.tab, view,
      `The ${view} tab should show as active, got ${JSON.stringify(active)}`);
  }

  await page.$eval("#mobMore", el => el.click());
  await page.waitForFunction(() => document.querySelector("#mobSheet")?.classList.contains("open"), { timeout: 8000 });
  const sheet = await page.evaluate(() => ({
    labels: [...document.querySelectorAll("#mobSheetBody .sh-item")].map(item => item.textContent.replace(/\s+/g, " ").trim()),
    insideViewport: (() => {
      const r = document.querySelector("#mobSheet").getBoundingClientRect();
      return r.top >= 0 && r.bottom <= innerHeight + 1;
    })()
  }));
  for (const label of ["Reports", "Club Members", "Dues", "Meeting Minutes", "Treasury"]) {
    assert.ok(sheet.labels.some(item => item.includes(label)),
      `More sheet should hold "${label}", got ${JSON.stringify(sheet.labels)}`);
  }
  /* Zone Events edits a zone-wide feed, so club logins no longer get it
     (zonal-team only, admin.html switchView zonalOnly). */
  assert.ok(!sheet.labels.some(item => item.includes("Zone Events")),
    `Zone Events is zonal-team only and should not show for a club login: ${JSON.stringify(sheet.labels)}`);
  for (const label of ["New Project", "Barometer", "Requests", "Dashboard"]) {
    assert.ok(!sheet.labels.some(item => item === label),
      `"${label}" already has a bar slot and should not repeat in More: ${JSON.stringify(sheet.labels)}`);
  }
  assert.ok(sheet.insideViewport,
    `More sheet spills outside the phone viewport: ${JSON.stringify(sheet)}`);
  await page.$eval("#mobSheetClose", el => el.click());

  // Compactness: smaller type and tighter rhythm so more of each form fits.
  await page.evaluate(() => switchView("projects"));
  const density = await page.evaluate(() => {
    const px = (el, prop) => parseFloat(getComputedStyle(el)[prop]);
    const clubName = document.querySelector("#dashClubName");
    const bar = document.querySelector("#mobTabbar").getBoundingClientRect();
    const summary = document.getElementById("pSummary").getBoundingClientRect();
    return {
      navHeight: Math.round(document.querySelector("nav .wrap").getBoundingClientRect().height),
      headerHeight: Math.round(document.querySelector(".dash-header").getBoundingClientRect().height),
      clubNameFont: px(clubName, "fontSize"),
      clubNameHeight: Math.round(clubName.getBoundingClientRect().height),
      panelPadding: px(document.querySelector("#view-clubpage .panel"), "paddingTop"),
      labelSpacing: px(document.querySelector("#view-projects label"), "marginBottom"),
      inputHeight: Math.round(document.getElementById("pTitle").getBoundingClientRect().height),
      summaryTop: Math.round(summary.top),
      barTop: Math.round(bar.top)
    };
  });
  assert.ok(density.navHeight <= 60,
    `Site header eats too much of the phone: ${JSON.stringify(density)}`);
  assert.ok(density.headerHeight <= 54,
    `Club Admin header is taller than 54px on phones: ${JSON.stringify(density)}`);
  assert.ok(density.clubNameFont <= 15 && density.clubNameHeight <= density.clubNameFont * 1.8,
    `Club name should be small and single-line on phones: ${JSON.stringify(density)}`);
  assert.ok(density.panelPadding <= 14,
    `Panels are still padded for desktop: ${JSON.stringify(density)}`);
  assert.ok(density.labelSpacing <= 6 && density.inputHeight <= 44,
    `Form controls are still oversized for phones: ${JSON.stringify(density)}`);
  assert.ok(density.summaryTop < density.barTop,
    `The Short Summary field should reach the first phone screen: ${JSON.stringify(density)}`);

  await page.evaluate(() => switchView("minutes"));
  await page.waitForFunction(() => document.querySelector("#view-minutes")?.classList.contains("active"));
  const minutesGrid = await page.$eval("#view-minutes .mm-att", el => getComputedStyle(el).gridTemplateColumns);
  assert.ok(/repeat\(2/.test(minutesGrid) || minutesGrid.trim().split(/\s+/).length === 2,
    `Minutes attendance fields should be two columns on mobile, got ${minutesGrid}`);
  await page.evaluate(() => switchView("finance"));
  const financeTable = await page.$eval(".tx-book", el => {
    const r = el.getBoundingClientRect();
    return { left: r.left, right: r.right, viewport: innerWidth };
  });
  assert.ok(financeTable.left >= 0 && financeTable.right <= financeTable.viewport + 1,
    `Treasury cash book escapes the mobile viewport: ${JSON.stringify(financeTable)}`);

  const amountField = await page.$eval("#txAmount", el => {
    const style = getComputedStyle(el);
    const rect = el.getBoundingClientRect();
    return {
      height: Math.round(rect.height),
      padding: style.paddingTop,
      radius: style.borderRadius,
      font: style.fontSize,
      border: style.borderTopWidth
    };
  });
  assert.ok(amountField.height >= 32 && parseFloat(amountField.padding) >= 8 && parseFloat(amountField.radius) > 0,
    `Treasury Amount (NRs) should use the shared admin input styling: ${JSON.stringify(amountField)}`);

  // Analytics: club-first year view
  await page.evaluate(() => switchView("analytics"));
  await page.waitForFunction(() => document.querySelectorAll("#anYears .an-year-option").length > 0, { timeout: 20000 });
  const an1 = await page.evaluate(() => ({
    options: document.querySelectorAll("#anYears .an-year-option").length,
    selectedOptions: document.querySelectorAll("#anYears .an-year-option.active").length,
    buttonYear: document.getElementById("anYearSelect")?.dataset.ry,
    menuHidden: document.getElementById("anYearMenu")?.hidden,
    stats: document.querySelectorAll("#analyticsStats .a-stat").length,
    shareShown: !document.getElementById("anShare").hidden && document.getElementById("anShare").textContent.trim().length > 10,
    lifeRows: document.querySelectorAll("#anLife .an-life-row").length,
    lifeTotal: document.getElementById("anLifeTotal").textContent.trim().length > 10,
    overflowX: document.documentElement.scrollWidth - innerWidth
  }));
  assert.ok(an1.options >= 1 && an1.selectedOptions === 1 && an1.buttonYear && an1.menuHidden && an1.stats === 4 && an1.shareShown && an1.lifeTotal && an1.overflowX <= 1,
    `Analytics should render a club year view (dropdown, 4 stats, share strip, lifetime): ${JSON.stringify(an1)}`);
  if (an1.options > 1) {
    /* click in-page and retry: the analytics panel can re-render (closing the
       menu) right after a click, so a single click sometimes loses the race */
    let yearMenuOpen = false;
    for (let attempt = 0; attempt < 6 && !yearMenuOpen; attempt++) {
      await page.evaluate(() => {
        if (document.getElementById("anYearMenu").hidden) {
          document.getElementById("anYearSelect").click();
        }
      });
      yearMenuOpen = await page.evaluate(() => !document.getElementById("anYearMenu").hidden);
      if (!yearMenuOpen) await new Promise(r => setTimeout(r, 300));
    }
    assert.ok(yearMenuOpen, "Analytics year menu should open on click");
    await page.evaluate(() => document.querySelector("#anYears .an-year-option:last-child").click());
    await new Promise(r => setTimeout(r, 500));
    const an2 = await page.evaluate(() => ({
      buttonYear: document.getElementById("anYearSelect")?.dataset.ry,
      selectedYear: document.querySelector("#anYears .an-year-option.active")?.dataset.ry,
      menuHidden: document.getElementById("anYearMenu")?.hidden,
      lifeYear: document.querySelector("#anLife .an-life-row.active")?.dataset.ry,
      overflowX: document.documentElement.scrollWidth - innerWidth
    }));
    assert.ok(an2.buttonYear && an2.buttonYear === an2.selectedYear && an2.buttonYear === an2.lifeYear && an2.menuHidden && an2.overflowX <= 1,
      `Switching the analytics year should sync dropdown, stats and lifetime highlight: ${JSON.stringify(an2)}`);
    await page.evaluate(() => document.querySelector("#anLife .an-life-row:first-child").click());
    await new Promise(r => setTimeout(r, 500));
    const an3 = await page.evaluate(() => ({
      buttonYear: document.getElementById("anYearSelect")?.dataset.ry,
      selectedYear: document.querySelector("#anYears .an-year-option.active")?.dataset.ry,
      lifeYear: document.querySelector("#anLife .an-life-row.active")?.dataset.ry
    }));
    assert.ok(an3.buttonYear && an3.buttonYear === an3.selectedYear && an3.buttonYear === an3.lifeYear,
      `Clicking a lifetime row should jump the year dropdown to it: ${JSON.stringify(an3)}`);
  }

  // Treasury: chips + card ledger
  await page.evaluate(() => switchView("finance"));
  await page.waitForFunction(() => document.querySelectorAll(".tx-chip").length === 2, { timeout: 15000 });
  await page.click('.tx-chip[data-type="expense"]');
  await page.click('.tx-cat[data-cat="Dues"]');
  const tx1 = await page.evaluate(() => ({
    type: document.getElementById("txType").value,
    cat: document.getElementById("txCategory").value,
    catVisible: getComputedStyle(document.getElementById("txCategory")).display !== "none",
    date: document.getElementById("txDate").value,
    tableGone: !document.getElementById("txTbody"),
    bookColumns: document.querySelectorAll(".tx-book .tx-col").length
  }));
  assert.ok(tx1.type === "expense" && tx1.cat === "Dues" && !tx1.catVisible && tx1.date && tx1.tableGone && tx1.bookColumns >= 2,
    `Treasury chips should set type/category and the ledger should be a two-column cash book: ${JSON.stringify(tx1)}`);
  await page.click('.tx-cat[data-cat="Other"]');
  const tx2 = await page.evaluate(() => getComputedStyle(document.getElementById("txCategory")).display !== "none");
  assert.ok(tx2, "Treasury Other chip should reveal the free-text category input");

  // Minutes: collapsible sections, button-free typing flow, sticky actions
  await page.evaluate(() => switchView("minutes"));
  await page.waitForFunction(() => document.querySelector("[data-mmsec]:not([data-mmflat]) .mm-sec-head")?.dataset.bound === "1", { timeout: 20000 });
  const mm1 = await page.evaluate(() => ({
    sections: document.querySelectorAll("[data-mmsec]").length,
    openSections: document.querySelectorAll("[data-mmsec].open").length,
    stickyDisplay: getComputedStyle(document.querySelector(".mm-sticky")).display,
    overflowX: document.documentElement.scrollWidth - innerWidth
  }));
  assert.ok(mm1.sections >= 7 && mm1.openSections >= 1 && mm1.stickyDisplay === "flex" && mm1.overflowX <= 1,
    `Minutes should render its sections with a mobile sticky bar: ${JSON.stringify(mm1)}`);
  /* Collapsible sections (letterhead) toggle open; the main steps stay flat. */
  await page.evaluate(() => {
    const sec = document.getElementById("mmLetterheadSec");
    if (sec.classList.contains("open")) sec.querySelector(".mm-sec-head").click();
    sec.querySelector(".mm-sec-head").click();
    sec.scrollIntoView({ block: "center" });
  });
  await new Promise(r => setTimeout(r, 300));
  const mm2 = await page.evaluate(() => {
    const sec = document.getElementById("mmLetterheadSec");
    return { open: sec.classList.contains("open"), expanded: sec.querySelector(".mm-sec-head").getAttribute("aria-expanded") };
  });
  assert.ok(mm2.open && mm2.expanded === "true", `Minutes section head should toggle the section open: ${JSON.stringify(mm2)}`);
  await page.evaluate(() => document.getElementById("mmDiscList").scrollIntoView({ block: "center" }));
  await new Promise(r => setTimeout(r, 350));
  const mm3 = await page.evaluate(() => {
    const gen = document.getElementById("mmAGen");
    gen.value = "2";
    gen.dispatchEvent(new Event("input", { bubbles: true }));
    const before = document.querySelectorAll("#mmDiscList .dyn-row").length;
    const topic = document.querySelector("#mmDiscList .mm-disc-inp[data-f='t']");
    topic.value = "Charter's Day";
    topic.dispatchEvent(new Event("input", { bubbles: true }));
    return {
      type: gen.type,
      total: document.getElementById("mmTotalVal").textContent,
      addButtons: document.querySelectorAll("#view-minutes [data-mmadd], #view-minutes .mm-step-btn").length,
      discBefore: before,
      discAfter: document.querySelectorAll("#mmDiscList .dyn-row").length
    };
  });
  assert.ok(mm3.type === "number" && mm3.total === "2" && mm3.addButtons === 0,
    `Attendance should be typed number inputs with an auto total and no add/step buttons: ${JSON.stringify(mm3)}`);
  assert.ok(mm3.discAfter === mm3.discBefore + 1,
    `Typing in the last discussion row should grow a fresh row: ${JSON.stringify(mm3)}`);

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
        if (process.env.Z7_VERBOSE) console.error(error.stack);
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
