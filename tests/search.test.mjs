import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";

const require = createRequire(import.meta.url);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const Zh = require(path.join(root, "js/zh.js"));
const Search = require(path.join(root, "js/search.js"));

const payload = JSON.parse(fs.readFileSync(path.join(root, "data/products.json"), "utf8"));
const catalog = Search.prepareCatalog(payload);

function titles(query, zone = "全部", limit = 8) {
  return Search.searchProducts(catalog, query, { zone, limit }).results.map((item) => ({
    id: item.product.id,
    title: item.product.title,
    zone: item.product.zone,
    score: item.score,
    reasons: item.reasons
  }));
}

function hasTitle(results, fragment) {
  return results.some((item) => item.title.includes(fragment));
}

assert.equal(Zh.toTraditional("头痛流鼻涕"), "頭痛流鼻涕");
assert.equal(Zh.normalize(" 便 秘！ "), "便祕");

const idHits = titles("46");
assert.equal(idHits[0].id, 46, "exact product ID should rank first");
assert.equal(idHits[0].title, "失眠");

const insomnia = titles("失眠");
assert.ok(insomnia.length > 0, "失眠 should return results");
assert.ok(hasTitle(insomnia, "失眠"), "失眠 title matches should appear");
assert.ok(insomnia[0].reasons.includes("title-exact") || insomnia[0].title.includes("失眠"));

const headache = titles("頭痛");
assert.ok(headache.length > 0, "頭痛 should return results");
assert.ok(hasTitle(headache, "頭痛"));

const simplified = titles("头痛");
assert.ok(simplified.length > 0, "Simplified 头痛 should match Traditional catalog");
assert.equal(simplified[0].id, headache[0].id);

const runny = Search.searchProducts(catalog, "流鼻水", { limit: 20 });
assert.ok(runny.total > 0, "流鼻水 should expand and match related products");
const runnyTitles = runny.results.map((item) => item.product.title + item.product.desc).join("\n");
assert.ok(
  /流鼻水|流鼻涕|鼻涕|鼻塞|鼻竇|過敏性鼻炎|感冒|三叉三穴/.test(runnyTitles),
  "流鼻水 synonym expansion should surface related catalog text"
);
assert.ok(runny.query.terms.includes(Zh.normalize("鼻涕")));
assert.ok(runny.query.terms.includes(Zh.normalize("過敏性鼻炎")));

const simplifiedRunny = titles("流鼻涕", "全部", 10);
assert.ok(simplifiedRunny.length > 0);

const zoneFiltered = Search.searchProducts(catalog, "失眠", { zone: "百花齊放區" });
assert.ok(zoneFiltered.results.every((item) => item.product.zone === "百花齊放區"));

const pingshan = Search.searchProducts(catalog, "失眠", { zone: "屏山校正區", limit: 5 });
assert.ok(pingshan.results.every((item) => item.product.zone === "屏山校正區"));
assert.ok(pingshan.total >= 1);

console.log("search tests passed");
console.log("sample 流鼻水:", titles("流鼻水", "全部", 5));
console.log("sample 头痛:", titles("头痛", "全部", 5));
console.log("sample 46:", titles("46", "全部", 3));
