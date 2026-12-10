// Web page checks in headless Chromium, against a small data.json built with the CLI's own word lists.
// Needs Playwright: npm i -g playwright@1.63.0 && playwright install chromium; NODE_PATH=$(npm root -g) node test_page.cjs
const { chromium } = require("playwright");
const { execFileSync } = require("child_process");
const fs = require("fs"), path = require("path"), assert = require("assert");

const lists = JSON.parse(execFileSync("python3", ["-c",
  "import json, sponsor_check as s; print(json.dumps({'drop': s.DROP, 'fold': s.FOLD}))"], { cwd: __dirname }));
const data = { built: "2026-12-10", uk_date: "2026-12-09", us_year: 2025, ...lists, routes: ["Skilled Worker"],
  uk: [["Orsted Power (UK) Limited", "London", [0], "A"], ["On Running UK Ltd", "London", [0], "A"]],
  us: [["ORSTED NORTH AMERICA INC", 7, "Boston, MA"]] };

(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 360, height: 740 } });
  const errors = []; page.on("pageerror", (e) => errors.push(String(e)));
  await page.route("http://sponsor.test/**", (route) => {
    const file = new URL(route.request().url()).pathname.slice(1) || "index.html";
    if (file === "data.json") return route.fulfill({ json: data });
    route.fulfill({ path: path.join(__dirname, "site", file) });
  });
  const search = async (q) => {
    await page.fill("#q", q);
    await page.waitForFunction((q) => location.search === "?q=" + encodeURIComponent(q), q);
    return page.$$eval("#out .name", (els) => els.map((e) => e.textContent));
  };
  await page.goto("http://sponsor.test/");
  await page.waitForFunction(() => document.getElementById("status").textContent.includes("loaded"));

  assert.deepStrictEqual(await search("Ørsted"), ["Orsted Power (UK) Limited", "ORSTED NORTH AMERICA INC"]);
  assert.deepStrictEqual(await search("Ǿrsted"), ["Orsted Power (UK) Limited", "ORSTED NORTH AMERICA INC"]);
  assert.deepStrictEqual(await search("Æon"), []);

  // A pasted job link must wrap, not push the page sideways on a phone.
  await search("https://boards.greenhouse.io/thoughtmachine/jobs/5512345");
  assert.strictEqual(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), 0);

  // Only filler words: nothing was searched, so no "not on the register" answer.
  assert.deepStrictEqual(await search("Ltd"), []);
  assert.doesNotMatch(await page.textContent("#status") + await page.textContent("#out"), /not on the register|no H-1B/i);
  assert.match(await page.textContent("#status"), /nothing to search for/i);

  assert.deepStrictEqual(errors, []);
  await browser.close();
  console.log("ok");
})().catch((e) => { console.error(e); process.exit(1); });
