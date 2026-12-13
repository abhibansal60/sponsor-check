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
// Synthetic rows for paging. Names in one group share a length, so the page keeps data order within it.
const pad = (i) => String(i).padStart(3, "0");
const evil = 'Global <img src=x onerror="window.pwned=1"> & "Co" Ltd';
for (let i = 0; i < 10; i++) data.uk.push([`Tenco ${pad(i)} Limited`, "Leeds", [0], "A"]);
for (let i = 0; i < 11; i++) data.us.push([`TENCO ${pad(i)} INC`, 3, "Austin, TX"]);
for (let i = 0; i < 14; i++) data.uk.push([`Global ${pad(i)} Ltd`, "York", [0], "A"]);
data.uk.push([evil, "<b>Hull</b>", [0], "A"]); // longest UK name, so it sorts last: on the second page
for (let i = 0; i < 125; i++) data.us.push([`GLOBAL CO ${pad(i)} INC`, 1, ""]);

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

  const rows = (c) => page.$$eval(`#out section:nth-child(${c === "uk" ? 1 : 2}) .name`, (els) => els.map((e) => e.textContent));
  const more = (c) => page.$(`#${c}-more`);
  const focused = () => page.evaluate(() => [document.activeElement.closest("ul")?.id, document.activeElement.querySelector(".name")?.textContent]);
  const names = (re) => (c) => data[c].filter((r) => re.test(r[0])).map((r) => r[0]);

  // 10 matches fit on the first page with no button; 11 leave one more behind a button.
  await search("Tenco");
  assert.deepStrictEqual(await rows("uk"), names(/^Tenco/)("uk"));
  assert.strictEqual(await more("uk"), null);
  assert.deepStrictEqual(await rows("us"), names(/^TENCO/)("us").slice(0, 10));
  assert.ok(await more("us"), "the eleventh match must be reachable");
  assert.strictEqual(await page.textContent("#us-more"), "Show 1 more H-1B employer");
  assert.match(await page.textContent("#status"), /^UK: 10 licensed sponsors\. US: 11 H-1B employers\.$/);
  await page.focus("#us-more"); await page.keyboard.press("Enter");
  assert.deepStrictEqual(await rows("us"), names(/^TENCO/)("us"));
  assert.strictEqual(await more("us"), null);
  assert.deepStrictEqual(await focused(), ["us-list", "TENCO 010 INC"]);

  // Many matches: each country pages on its own, 50 at a time, and focus moves to the first new row.
  const ukGlobal = names(/^Global/)("uk"), usGlobal = names(/^GLOBAL/)("us");
  await search("Global");
  assert.strictEqual(await page.textContent("#status"), "UK: 15 licensed sponsors. US: 125 H-1B employers.");
  assert.deepStrictEqual(await rows("us"), usGlobal.slice(0, 10));
  assert.strictEqual(await page.textContent("#us-more"), "Show 50 more H-1B employers (115 not shown)");
  await page.click("#us-more");
  assert.deepStrictEqual(await rows("us"), usGlobal.slice(0, 60));
  assert.deepStrictEqual(await focused(), ["us-list", usGlobal[10]]);
  assert.deepStrictEqual(await rows("uk"), ukGlobal.slice(0, 10)); // the other country did not move
  await page.focus("#uk-more"); await page.keyboard.press("Enter");
  assert.deepStrictEqual(await rows("uk"), ukGlobal);
  assert.deepStrictEqual(await focused(), ["uk-list", ukGlobal[10]]);
  assert.strictEqual(await more("uk"), null);
  assert.strictEqual((await rows("us")).length, 60);
  assert.strictEqual(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), 0);
  await page.click("#us-more"); await page.click("#us-more");
  assert.deepStrictEqual(await rows("us"), usGlobal);
  assert.strictEqual(await more("us"), null);
  assert.deepStrictEqual(await focused(), ["us-list", usGlobal[110]]);

  // Names on later pages are still text, not markup.
  assert.strictEqual((await rows("uk")).at(-1), evil);
  assert.match(await page.textContent("#uk-list li:last-child .meta"), /<b>Hull<\/b>/);
  assert.strictEqual(await page.$$eval("#out img, #out b", (els) => els.length), 0);
  assert.strictEqual(await page.evaluate(() => window.pwned), undefined);

  // A new query starts both lists over at 10.
  await search("Globa");
  assert.deepStrictEqual([(await rows("uk")).length, (await rows("us")).length], [0, 0]); // "Globa" is not a whole word
  await search("Global");
  assert.deepStrictEqual([await rows("uk"), await rows("us")], [ukGlobal.slice(0, 10), usGlobal.slice(0, 10)]);
  assert.ok(await more("uk")); assert.ok(await more("us"));

  assert.deepStrictEqual(errors, []);
  await browser.close();
  console.log("ok");
})().catch((e) => { console.error(e); process.exit(1); });
