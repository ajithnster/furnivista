// Build a Workplace plan model: node build.mjs "<model>.html[?options]" <out.glb> [preview.png]
// Opens the model page headless (Playwright), saves the GLB it exports and, optionally, a preview.
import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
const pw = process.env.PLAYWRIGHT || "playwright";
const { chromium } = await import(pw);
const [html, out, png] = process.argv.slice(2);
const b = await chromium.launch({ args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"] });
const pg = await b.newPage({ viewport: { width: 1000, height: 700 } });
await pg.goto("file://" + resolve(html.split("?")[0]) + (html.includes("?") ? "?" + html.split("?")[1] : "")); await pg.waitForFunction(() => window.ready);
console.log("size (m):", JSON.stringify(await pg.evaluate(() => window.size())));
writeFileSync(out, Buffer.from(await pg.evaluate(() => window.buildGLB()), "base64"));
if (png) { await pg.evaluate(() => window.preview()); await pg.waitForTimeout(500); await pg.locator("canvas").screenshot({ path: png }); }
await b.close();
console.log("wrote", out, readFileSync(out).length, "bytes");
