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

const mapped = Zh.normalizeWithMap("頭、痛 失眠");
assert.equal(mapped.norm, Zh.normalize("頭、痛 失眠"));
assert.equal(mapped.norm, "頭痛失眠");
assert.deepEqual(mapped.map, [0, 2, 4, 5]);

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

const headacheQuery = Search.expandQuery("頭痛");
assert.equal(
  Search.highlightHtml("改善頭痛與休息", headacheQuery),
  "改善<mark>頭痛</mark>與休息"
);

const simplifiedQuery = Search.expandQuery("头痛");
assert.equal(
  Search.highlightHtml("改善頭痛與休息", simplifiedQuery),
  "改善<mark>頭痛</mark>與休息",
  "Simplified 头痛 should highlight Traditional 頭痛"
);

const punctuated = Search.highlightHtml("頭、痛發作", Search.expandQuery("頭痛"));
assert.equal(punctuated, "<mark>頭、痛</mark>發作", "normalized match should keep original punctuation inside the mark");

const synonymHtml = Search.highlightHtml("改善偏頭痛與頭暈", headacheQuery);
assert.ok(synonymHtml.includes("<mark>頭痛</mark>"), "direct keyword should use plain mark");
assert.ok(synonymHtml.includes('<mark class="syn">'), "expanded synonym should use mark.syn");
assert.ok(synonymHtml.includes("頭暈"), "synonym 頭暈 should be highlighted");
assert.ok(!synonymHtml.includes("<mark>頭暈</mark>"), "synonym should not use the direct-match mark");

const overlapHtml = Search.highlightHtml("偏頭痛", headacheQuery);
assert.ok(overlapHtml.includes("<mark>頭痛</mark>"), "direct match wins over overlapping synonym");
assert.ok(
  overlapHtml === "<mark>偏頭痛</mark>" || overlapHtml === '<mark class="syn">偏</mark><mark>頭痛</mark>',
  "overlapping ranges should stay clean"
);

const escaped = Search.highlightHtml('A<B>&"頭痛\'C', headacheQuery);
assert.equal(escaped, "A&lt;B&gt;&amp;&quot;<mark>頭痛</mark>&#39;C");
assert.ok(!escaped.includes("<B>"));
assert.ok(!escaped.includes("<script>"));

const xss = Search.highlightHtml("<script>alert(1)</script>頭痛", headacheQuery);
assert.equal(xss, "&lt;script&gt;alert(1)&lt;/script&gt;<mark>頭痛</mark>");

const longDesc = "前言說明".repeat(30) + "此處開始頭痛發作，宜休息。" + "後記".repeat(20);
const descView = Search.buildDescView(longDesc, headacheQuery);
assert.ok(descView.canExpand, "long description should remain expandable");
assert.ok(descView.collapsedHtml.includes("<mark>頭痛</mark>"), "collapsed snippet should include the matched keyword");
assert.ok(descView.collapsedHtml.startsWith("…"), "late matches should shift the collapsed snippet");
assert.ok(!descView.collapsedHtml.startsWith("前言說明前言說明"), "collapsed snippet should not stay pinned to the unmatched opening");
assert.ok(descView.fullHtml.startsWith("前言說明"), "expanded description should keep the full original text");
assert.ok(descView.fullHtml.includes("<mark>頭痛</mark>"));

const earlyView = Search.buildDescView("頭痛發作後宜休息。" + "補充說明".repeat(20), headacheQuery);
assert.ok(earlyView.collapsedHtml.startsWith("<mark>頭痛</mark>"), "early matches should keep the snippet at the start");

const newlineDesc = "前言\n\n".repeat(20) + "此處頭痛發作\n後記".repeat(8);
const newlineView = Search.buildDescView(newlineDesc, headacheQuery);
assert.ok(newlineView.collapsedHtml.includes("<mark>頭痛</mark>"));
assert.ok(!newlineView.collapsedHtml.includes("\n"), "shifted collapsed snippets should flatten line breaks so the match stays visible");

const catalogHighlight = Search.searchProducts(catalog, "头痛", { limit: 5 });
assert.ok(catalogHighlight.results.length > 0);
const firstTitle = catalogHighlight.results[0].product.title;
const highlightedTitle = Search.highlightHtml(firstTitle, catalogHighlight.query);
if (Zh.normalize(firstTitle).includes(catalogHighlight.query.norm)) {
  assert.ok(highlightedTitle.includes("<mark>"), "catalog titles matching Simplified query should highlight");
}

console.log("search tests passed");
console.log("sample 流鼻水:", titles("流鼻水", "全部", 5));
console.log("sample 头痛:", titles("头痛", "全部", 5));
console.log("sample 46:", titles("46", "全部", 3));
