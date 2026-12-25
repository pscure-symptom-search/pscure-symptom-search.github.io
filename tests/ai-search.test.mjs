import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";

const require = createRequire(import.meta.url);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const Search = require(path.join(root, "js/search.js"));
const Retrieve = require(path.join(root, "ai/retrieve.js"));
const Gemini = require(path.join(root, "ai/gemini.js"));

const payload = JSON.parse(fs.readFileSync(path.join(root, "data/products.json"), "utf8"));
const catalog = Search.prepareCatalog(payload);

const paragraph = "這兩天腰痠背痛、晚上睡不著又有點頭痛";
const extracted = Retrieve.extractKeywords(paragraph);
const keywordTerms = extracted.keywords.map((item) => item.term);

assert.ok(keywordTerms.includes("腰痠背痛") || keywordTerms.includes("腰酸"), "long sentence should extract 腰痠背痛");
assert.ok(keywordTerms.includes("睡不著") || keywordTerms.includes("失眠"), "long sentence should extract sleep keywords");
assert.ok(keywordTerms.includes("頭痛"), "long sentence should extract 頭痛");

const retrieval = Retrieve.retrieveCandidates(catalog, paragraph, { excludeBaihua: true, limit: 100 });
assert.ok(retrieval.candidates.length > 0, "natural-language paragraph should return candidates");
assert.ok(retrieval.candidates.length <= 100, "candidate pool should respect the selected limit");
assert.ok(
  retrieval.candidates.every((item) => item.zone !== "百花齊放區"),
  "default excludeBaihua should drop 百花齊放區 products"
);
assert.ok(
  retrieval.candidates.every((item) => item.id && item.name && item.zone && "time" in item && "desc" in item),
  "each candidate should include id, name, zone, time, and desc"
);

const titles = retrieval.candidates.map((item) => item.name).join("\n");
assert.ok(/失眠|睡|頭痛|腰|痠|酸/.test(titles), "candidates should include products related to the extracted symptoms");
assert.ok(
  retrieval.candidates.some((item) => item.name === "失眠" || item.name === "頭痛" || item.name.includes("腰")),
  "Stage 1 should surface strong title matches for the paragraph symptoms"
);
assert.ok(
  retrieval.candidates.some((item) => item.name === "失眠"),
  "sleep keyword 睡不著 should keep 失眠 in the candidate pool"
);
assert.ok(
  retrieval.candidates.findIndex((item) => item.name === "失眠") < 30,
  "失眠 should rank near the top of the diversified candidate pool"
);

const withBaihua = Retrieve.retrieveCandidates(catalog, "失眠", { excludeBaihua: false, limit: 60 });
assert.ok(withBaihua.candidates.some((item) => item.zone === "百花齊放區") || withBaihua.total > 0);

const nameHit = Retrieve.retrieveCandidates(catalog, "我想找失眠這個商品", { excludeBaihua: true, limit: 20 });
assert.ok(nameHit.nameMatches.some((item) => item.name === "失眠"), "product name appearing in the query should be a direct name hit");
assert.equal(nameHit.candidates[0].nameHit, true, "direct name matches should be ranked first");

const modelRows = Retrieve.candidatesForModel(retrieval.candidates.slice(0, 3));
assert.deepEqual(Object.keys(modelRows[0]).sort(), ["desc", "id", "name", "time", "zone"]);

const catalogIndexProducts = catalog.products;
const real = catalogIndexProducts.find((item) => item.title === "失眠");
assert.ok(real, "catalog should contain 失眠");

const fenced = [
  "```json",
  JSON.stringify({
    summary: "先處理睡眠與頭痛。",
    recommendations: [
      { id: real.id, name: real.title, reason: "品名直接對應失眠。", priority: 1 },
      { id: 99999999, name: "不存在的神奇商品", reason: "幻覺", priority: 2 }
    ]
  }),
  "```"
].join("\n");

const parsedFence = Gemini.parseAndValidate(fenced, catalog, retrieval.candidates.concat(Retrieve.retrieveCandidates(catalog, "失眠", { limit: 20 }).candidates));
assert.equal(parsedFence.ok, true);
assert.equal(parsedFence.summary, "先處理睡眠與頭痛。");
assert.equal(parsedFence.recommendations.length, 1);
assert.equal(parsedFence.recommendations[0].id, real.id);
assert.equal(parsedFence.discarded.length, 1);
assert.equal(parsedFence.discarded[0].reason, "hallucinated");

const apiEnvelope = {
  candidates: [
    {
      content: {
        parts: [
          {
            text: JSON.stringify({
              summary: "依頭痛挑選。",
              recommendations: [{ name: "頭痛", reason: "品名相符。", priority: 1 }]
            })
          }
        ]
      }
    }
  ]
};
const headachePool = Retrieve.retrieveCandidates(catalog, "頭痛", { limit: 30 }).candidates;
const parsedApi = Gemini.parseAndValidate(apiEnvelope, catalog, headachePool);
assert.equal(parsedApi.ok, true);
assert.equal(parsedApi.recommendations[0].name, "頭痛");

const mismatch = Gemini.matchRecommendations(
  {
    summary: "測試",
    recommendations: [{ id: real.id, name: "被模型改寫的品名", reason: "仍應以編號對回真品。", priority: 1 }]
  },
  catalog,
  [{ id: real.id, name: real.title }]
);
assert.equal(mismatch.recommendations[0].name, "失眠", "id match should restore the catalog product name");

const notInPool = Gemini.matchRecommendations(
  {
    summary: "測試",
    recommendations: [{ id: real.id, name: real.title, reason: "不在候選池", priority: 1 }]
  },
  catalog,
  headachePool
);
assert.equal(notInPool.recommendations.length, 0);
assert.equal(notInPool.discarded[0].reason, "not-in-candidates");

const badJson = Gemini.parseAndValidate("這不是 JSON", catalog, headachePool);
assert.equal(badJson.ok, false);

assert.match(
  Gemini.explainApiError({ error: { message: "API key not valid. Please pass a valid API key." } }, 400),
  /API Key 無效/
);
assert.match(
  Gemini.explainApiError({ error: { message: "Quota exceeded", status: "RESOURCE_EXHAUSTED" } }, 429),
  /額度/
);
assert.match(
  Gemini.explainApiError({ error: { message: "models/foo is not found" } }, 404),
  /找不到這個模型/
);

const body = Gemini.buildGenerateBody({
  systemPrompt: "系統提示",
  userText: "使用者內容",
  temperature: 0.3
});
assert.equal(body.generationConfig.responseMimeType, "application/json");
assert.equal(body.generationConfig.temperature, 0.3);
assert.equal(body.systemInstruction.parts[0].text, "系統提示");
assert.ok(Gemini.endpointUrl("gemini-2.5-flash", "abc").includes("gemini-2.5-flash"));

console.log("ai search tests passed");
console.log("paragraph keywords:", keywordTerms);
console.log("top candidates:", retrieval.candidates.slice(0, 8).map((item) => item.id + " " + item.name));
