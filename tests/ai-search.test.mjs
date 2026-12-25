import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";
import vm from "node:vm";

const require = createRequire(import.meta.url);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const Zh = require(path.join(root, "js/zh.js"));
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
assert.ok(retrieval.candidates.length <= 116, "candidate pool should stay within limit plus thematic injection slots");
assert.ok(
  retrieval.candidates.every((item) => item.zone !== "百花齊放區"),
  "default excludeBaihua should drop 百花齊放區 products"
);
assert.ok(
  retrieval.candidates.every((item) => item.id && item.name && item.zone && "time" in item && "desc" in item),
  "each candidate should include id, name, zone, time, and desc"
);
assert.ok(
  retrieval.candidates.every((item) => {
    const product = catalog.products.find((row) => String(row.id) === String(item.id));
    return product && item.url === product.url && /^https?:\/\//.test(item.url);
  }),
  "retrieveCandidates should preserve each product url"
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
assert.equal(Retrieve.toCandidate(real).url, real.url, "toCandidate should preserve product url");
assert.match(Retrieve.toCandidate(real).url, /^https?:\/\//, "toCandidate url should be an http(s) product page");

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

const twentyPool = retrieval.candidates.slice(0, 20);
assert.ok(twentyPool.length >= 15, "candidate pool should be large enough to validate 15-20 recommendations");
const twentyParsed = Gemini.parseAndValidate(
  {
    summary: "測試可回傳 15 到 20 項推薦。",
    recommendations: twentyPool.map((item, idx) => ({
      id: item.id,
      name: item.name,
      reason: "對準使用者描述的推薦理由，確認不會被截成少於 15 項。",
      priority: idx + 1
    }))
  },
  catalog,
  twentyPool
);
assert.equal(twentyParsed.ok, true);
assert.equal(twentyParsed.recommendations.length, twentyPool.length, "parser must keep at least 15-20 valid recommendations");
assert.ok(twentyParsed.recommendations.length >= 15);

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

const leakedKeyError = Gemini.explainApiError({
  error: { message: "API key not valid: AQ.TestSecretKeyValue123456 and AIzaSyDummyKeyValue1234567890" }
}, 401);
assert.match(leakedKeyError, /API Key 無效/);
assert.match(leakedKeyError, /（HTTP 401：/);
assert.ok(!leakedKeyError.includes("AQ.TestSecretKeyValue123456"), "error text must not echo authorization keys");
assert.ok(!leakedKeyError.includes("AIzaSyDummyKeyValue1234567890"), "error text must not echo standard API keys");
assert.ok(leakedKeyError.length < 280, "friendly error plus technical suffix should stay screenshot-friendly");

const notFoundError = Gemini.explainApiError({ error: { message: "models/gemini-2.5-flash is not found for API version v1beta" } }, 404);
assert.match(notFoundError, /找不到這個模型/);
assert.match(notFoundError, /改選清單中的模型/);
assert.ok(!notFoundError.includes("偵測可用模型"), "404 errors should not mention the removed model detection button");
assert.match(notFoundError, /（HTTP 404：/);
assert.ok(notFoundError.includes("gemini-2.5-flash"));

const longError = Gemini.explainApiError({
  error: { message: "x".repeat(200) }
}, 500);
const suffixMatch = longError.match(/（HTTP 500：[^）]+）/);
assert.ok(suffixMatch, "technical suffix should be appended");
assert.ok(suffixMatch[0].length <= 122, "technical suffix should be truncated to about 120 characters");

const body = Gemini.buildGenerateBody({
  systemPrompt: "系統提示",
  userText: "使用者內容",
  temperature: 0.3
});
assert.equal(body.generationConfig.responseMimeType, "application/json");
assert.equal(body.generationConfig.temperature, 0.3);
assert.equal(body.systemInstruction.parts[0].text, "系統提示");
assert.equal(body.generationConfig.responseSchema, Gemini.RESPONSE_SCHEMA);
assert.equal("maxItems" in Gemini.RESPONSE_SCHEMA.properties.recommendations, false, "recommendation schema must not cap the list below 15 items");
assert.ok(
  !body.generationConfig.maxOutputTokens || body.generationConfig.maxOutputTokens >= 4096,
  "generate requests must allow enough output tokens for 15 recommendations with reasons"
);
assert.ok(body.generationConfig.maxOutputTokens >= 8192, "default generate maxOutputTokens should leave room for 15-20 recommendations");

const bodyWithoutTemp = Gemini.buildGenerateBody({
  systemPrompt: "系統提示",
  userText: "使用者內容"
});
assert.equal(bodyWithoutTemp.generationConfig.responseMimeType, "application/json");
assert.equal("temperature" in bodyWithoutTemp.generationConfig, false, "temperature should stay optional");

assert.equal(Gemini.DEFAULT_MODEL, "gemini-3.5-flash-lite");
assert.equal(Gemini.DEFAULT_THINKING_LEVEL, "low");
assert.equal(Gemini.migrateSavedModel("gemini-2.5-flash"), "gemini-3.5-flash-lite");
assert.equal(Gemini.migrateSavedModel("gemini-2.0-flash"), "gemini-3.5-flash-lite");
assert.equal(Gemini.migrateSavedModel("gemini-2.5-pro"), "gemini-3.5-flash-lite");
assert.equal(Gemini.migrateSavedModel("gemini-3.6-flash"), "gemini-3.6-flash");
assert.equal(Gemini.migrateSavedModel(""), "");
assert.equal(Gemini.isCuratedModel("gemini-3.5-flash-lite"), true);
assert.equal(Gemini.isCuratedModel("gemini-3.6-flash"), false);
assert.equal(Gemini.isCuratedModel("gemini-3.8-flash"), true);
assert.equal(Gemini.isCuratedModel("custom"), false);
assert.equal(Gemini.isCuratedModel("gemini-2.5-flash"), false);
assert.equal(Gemini.resolveSavedPickerModel("gemini-3.5-flash-lite"), "gemini-3.5-flash-lite");
assert.equal(Gemini.resolveSavedPickerModel("gemini-3.6-flash"), "gemini-3.8-flash");
assert.equal(Gemini.resolveSavedPickerModel("gemini-3.8-flash"), "gemini-3.8-flash");
assert.equal(Gemini.resolveSavedPickerModel("custom"), "custom");
assert.equal(Gemini.resolveSavedPickerModel("gemini-2.5-flash"), "gemini-3.5-flash-lite");
assert.equal(Gemini.resolveSavedPickerModel("gemini-2.5-flash-lite"), "gemini-3.5-flash-lite");
assert.equal(Gemini.resolveSavedPickerModel("gemini-3.1-pro-preview"), "gemini-3.5-flash-lite");
assert.equal(Gemini.resolveSavedPickerModel("gemini-flash-latest"), "gemini-3.5-flash-lite");
assert.equal(Gemini.resolveSavedPickerModel(""), "gemini-3.5-flash-lite");
assert.equal(Gemini.usesThinkingLevel("gemini-3.8-flash"), true);
assert.equal(Gemini.usesThinkingLevel("gemini-3.6-flash"), true);
assert.equal(Gemini.usesThinkingLevel("gemini-3.5-flash-lite"), false);
assert.equal(Gemini.normalizeThinkingLevel(""), "low");
assert.equal(Gemini.normalizeThinkingLevel("HIGH"), "high");
assert.equal(Gemini.normalizeThinkingLevel("unknown"), "low");

const flash38Body = Gemini.buildGenerateBody({
  model: "gemini-3.8-flash",
  systemPrompt: "系統提示",
  userText: "使用者內容",
  temperature: 0.3,
  thinkingLevel: "low"
});
assert.equal("temperature" in flash38Body.generationConfig, false, "gemini-3.8-flash must omit deprecated temperature");
assert.deepEqual(flash38Body.generationConfig.thinkingConfig, { thinkingLevel: "low" });
assert.ok(flash38Body.generationConfig.maxOutputTokens >= 8192, "thinking models still need enough output tokens for 15 recommendations");

const flash38DefaultThinking = Gemini.buildGenerateBody({
  model: "gemini-3.8-flash",
  systemPrompt: "系統提示",
  userText: "使用者內容",
  temperature: 1.0
});
assert.equal("temperature" in flash38DefaultThinking.generationConfig, false);
assert.equal(flash38DefaultThinking.generationConfig.thinkingConfig.thinkingLevel, "low");

const flash36Body = Gemini.buildGenerateBody({
  model: "gemini-3.6-flash",
  temperature: 0.4,
  thinkingLevel: "medium"
});
assert.equal("temperature" in flash36Body.generationConfig, false, "gemini-3.6-flash must omit deprecated temperature");
assert.equal(flash36Body.generationConfig.thinkingConfig.thinkingLevel, "medium");

const flashLiteBody = Gemini.buildGenerateBody({
  model: "gemini-3.5-flash-lite",
  temperature: 0.3
});
assert.equal(flashLiteBody.generationConfig.temperature, 1.0, "gemini-3.5-flash-lite should always use temperature 1.0");
assert.equal("thinkingConfig" in flashLiteBody.generationConfig, false);

const flashLiteDefaultTemp = Gemini.buildGenerateBody({
  model: "gemini-3.5-flash-lite"
});
assert.equal(flashLiteDefaultTemp.generationConfig.temperature, 1.0);

assert.deepEqual(
  body.contents[0].parts,
  [{ text: "使用者內容" }],
  "text-only generate requests should keep a single text part"
);
const imageBody = Gemini.buildGenerateBody({
  systemPrompt: "系統提示",
  userText: "使用者內容",
  images: [
    { label: "舌象照片", mimeType: "image/jpeg", data: "abc123" },
    { label: "臉部／氣色照片", mimeType: "image/jpeg", data: "def456" }
  ]
});
assert.deepEqual(imageBody.contents[0].parts, [
  { text: "【附圖：舌象照片】" },
  { inlineData: { mimeType: "image/jpeg", data: "abc123" } },
  { text: "【附圖：臉部／氣色照片】" },
  { inlineData: { mimeType: "image/jpeg", data: "def456" } },
  { text: "使用者內容" }
]);
const askGeminiBody = Gemini.askGemini({
  systemPrompt: "系統提示",
  userPrompt: "使用者內容",
  images: [{ label: "舌象照片", mimeType: "image/jpeg", data: "abc123" }]
});
assert.deepEqual(askGeminiBody.contents[0].parts, [
  { text: "【附圖：舌象照片】" },
  { inlineData: { mimeType: "image/jpeg", data: "abc123" } },
  { text: "使用者內容" }
]);
assert.deepEqual(
  Gemini.askGemini({ userPrompt: "使用者內容" }).contents[0].parts,
  [{ text: "使用者內容" }],
  "askGemini should keep text-only parts when images are omitted"
);
assert.deepEqual(
  Gemini.buildGenerateBody({ userText: "使用者內容", images: [] }).contents[0].parts,
  [{ text: "使用者內容" }],
  "empty images array should keep the existing text-only parts"
);

const testBody38 = Gemini.buildTestConnectionBody("gemini-3.8-flash", "low");
assert.equal("temperature" in testBody38.generationConfig, false, "test connection for gemini-3.8-flash must omit temperature");
assert.deepEqual(testBody38.generationConfig.thinkingConfig, { thinkingLevel: "low" });
assert.equal(testBody38.generationConfig.maxOutputTokens, 16);

const testBodyLite = Gemini.buildTestConnectionBody("gemini-3.5-flash-lite", "low");
assert.equal(testBodyLite.generationConfig.temperature, 1.0);
assert.equal("thinkingConfig" in testBodyLite.generationConfig, false);

const generateUrl = Gemini.endpointUrl("gemini-3.5-flash-lite");
assert.equal(
  generateUrl,
  "https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent"
);
assert.ok(!generateUrl.includes("?key="), "generateContent URL must not put the API key in the query string");
assert.ok(!generateUrl.includes("key="), "generateContent URL must not include a key parameter");
assert.equal(typeof Gemini.modelsListUrl, "undefined", "models list helper should be removed with model detection");
assert.equal(typeof Gemini.filterGenerateContentModels, "undefined", "detected-model filter should be removed with model detection");
assert.deepEqual(Gemini.apiHeaders("AQ.example-key"), { "x-goog-api-key": "AQ.example-key" });
assert.equal(Gemini.apiHeaders("AQ.example-key", { "Content-Type": "application/json" })["x-goog-api-key"], "AQ.example-key");

const aiHtml = fs.readFileSync(path.join(root, "ai/index.html"), "utf8");
assert.match(aiHtml, /個人版・最佳模型輔助/);
assert.ok(!aiHtml.includes("Gemini 模型輔助"), "header subtitle should no longer say Gemini 模型輔助");
assert.ok(!aiHtml.includes("Gemini模型輔助"), "header subtitle should no longer say Gemini模型輔助");
assert.match(aiHtml, /gemini-3\.5-flash-lite（預設・免費最穩）/);
assert.ok(!aiHtml.includes("gemini-3.6-flash"), "gemini-3.6-flash should be removed from the /ai/ picker HTML");
assert.match(aiHtml, /gemini-3\.8-flash（深度推理・免費層較易塞車）/);
assert.match(aiHtml, /<option value="gemini-3\.5-flash-lite" selected>/);
assert.match(aiHtml, /自訂模型名稱/);
assert.match(aiHtml, /例如 gemini-3\.5-flash-lite/);
const modelSelectMatch = aiHtml.match(/<select id="model-select">([\s\S]*?)<\/select>/);
assert.ok(modelSelectMatch, "model-select dropdown should exist");
const modelOptionValues = [...modelSelectMatch[1].matchAll(/<option value="([^"]+)"/g)].map((match) => match[1]);
assert.deepEqual(
  modelOptionValues,
  ["gemini-3.5-flash-lite", "gemini-3.8-flash", "custom"],
  "model-select should keep only the curated models plus custom"
);
assert.match(aiHtml, /id="thinking-level"/);
assert.match(aiHtml, /思考等級（Thinking Level）/);
assert.match(aiHtml, /low（低：推薦，省費又快）/);
assert.match(aiHtml, /medium（中：預設深度）/);
assert.match(aiHtml, /high（高：深度推理）/);
assert.match(aiHtml, /<option value="low" selected>/);
assert.match(aiHtml, /id="thinking-controls" class="hidden"/);
assert.ok(
  /id="thinking-controls"[\s\S]*id="thinking-level"[\s\S]*thinking-hint/.test(aiHtml),
  "thinking-controls should wrap the Thinking Level select and hint"
);
assert.ok(!aiHtml.includes('id="temperature"'), "Temperature slider should be removed from the settings UI");
assert.ok(!aiHtml.includes('id="temp-chips"'), "Temperature preset chips should be removed from the settings UI");
assert.ok(!aiHtml.includes('id="temp-value"'), "Temperature value label should be removed from the settings UI");
assert.ok(!aiHtml.includes('id="temperature-controls"'), "Temperature controls container should be removed from the settings UI");
assert.ok(!/Temperature：/.test(aiHtml), "Temperature UI label should not appear in the settings HTML");
assert.ok(!aiHtml.includes("穩定精準 0.2"), "Temperature preset chips should not remain in the settings HTML");
assert.ok(!aiHtml.includes('id="detect-models"'), "detect available models button should be removed");
assert.ok(!aiHtml.includes("偵測可用模型"), "detect available models copy should be removed from the settings HTML");
assert.ok(!aiHtml.includes("gemini-2.5-flash"), "retired Gemini 2.5 models should not remain in the picker HTML");
assert.ok(!aiHtml.includes("gemini-2.5-pro"), "retired Gemini 2.5 Pro should not remain in the picker HTML");
assert.match(aiHtml, /id="include-spine"/);
assert.match(aiHtml, /自動納入脊骨／筋骨正位候選/);
assert.match(aiHtml, /id="include-poju"/);
assert.match(aiHtml, /自動納入破局陣法候選/);
assert.match(aiHtml, /id="exclude-baihua"/);
assert.match(aiHtml, /id="pool-size"/);
const poolSelectMatch = aiHtml.match(/<select id="pool-size">([\s\S]*?)<\/select>/);
assert.ok(poolSelectMatch, "pool-size dropdown should exist");
const poolOptionValues = [...poolSelectMatch[1].matchAll(/<option value="([^"]+)"/g)].map((match) => match[1]);
assert.deepEqual(poolOptionValues, ["80", "100", "150"], "pool-size options should be 80, 100, and 150");
assert.match(poolSelectMatch[1], /<option value="80" selected>80 筆送給 AI 篩選<\/option>/);
assert.ok(!aiHtml.includes('value="60"'), "retired 60-item pool size should be removed from the dropdown");
assert.match(aiHtml, /href="app\.css\?v=20261226-1"/, "ai/index.html should cache-bust app.css");
assert.match(aiHtml, /src="gemini\.js\?v=20261226-1"/, "ai/index.html should cache-bust gemini.js");
assert.match(aiHtml, /src="app\.js\?v=20261226-1"/, "ai/index.html should cache-bust app.js");
assert.match(aiHtml, /src="\.\.\/js\/zh\.js\?v=20261226-1"/, "ai/index.html should cache-bust zh.js");
assert.match(aiHtml, /src="\.\.\/js\/synonyms\.js\?v=20261226-1"/, "ai/index.html should cache-bust synonyms.js");
assert.match(aiHtml, /src="\.\.\/js\/search\.js\?v=20261226-1"/, "ai/index.html should cache-bust search.js");
assert.match(aiHtml, /src="retrieve\.js\?v=20261226-1"/, "ai/index.html should cache-bust retrieve.js");
assert.ok(!aiHtml.includes("20261225-17"), "ai/index.html should bump cache-busters from 20261225-17 to 20261226-1");
assert.ok(!aiHtml.includes("20261225-16"), "ai/index.html should not keep older cache-busters");
assert.ok(!aiHtml.includes("20261225-15"), "ai/index.html should not keep older cache-busters");
assert.ok(!aiHtml.includes("20261225-14"), "ai/index.html should not keep older cache-busters");
assert.ok(!aiHtml.includes("20261225-13"), "ai/index.html should not keep older cache-busters");
assert.ok(!aiHtml.includes("20261225-12"), "ai/index.html should not keep older cache-busters");
assert.ok(!aiHtml.includes("20261225-11"), "ai/index.html should not keep older cache-busters");
assert.match(aiHtml, /id="history-panel"/);
assert.match(aiHtml, /id="history-count"/);
assert.match(aiHtml, /id="export-history"/);
assert.match(aiHtml, /id="clear-history"/);
assert.match(aiHtml, /id="history-list"/);
assert.match(aiHtml, /<details class="card history-panel" id="history-panel">/);
assert.match(aiHtml, /本機查詢紀錄（<span id="history-count">0<\/span> 筆・僅存於此裝置、不含照片）/);
assert.match(aiHtml, /<span class="history-summary-text">本機查詢紀錄（<span id="history-count">0<\/span> 筆・僅存於此裝置、不含照片）<\/span>/);
assert.match(aiHtml, /全部匯出 \.txt/);
assert.match(aiHtml, /清空全部/);
assert.match(aiHtml, /目前還沒有查詢紀錄；成功完成 AI 選品後會自動保存在這裡（最多 30 筆，不存照片）。/);
assert.ok(
  /<main id="results"[\s\S]*<details class="card history-panel" id="history-panel">[\s\S]*<footer class="footer">/.test(aiHtml),
  "history panel should sit below the results area"
);
assert.match(aiHtml, /id="photo-tongue"/);
assert.match(aiHtml, /id="photo-face"/);
assert.match(aiHtml, /<input type="file" id="photo-tongue" accept="image\/\*">/);
assert.match(aiHtml, /<input type="file" id="photo-face" accept="image\/\*">/);
assert.ok(!/capture\s*=/.test(aiHtml), "photo inputs should not force camera capture");
assert.match(aiHtml, /選填：上傳照片輔助望診（不強制，傳完即丟不儲存）/);
assert.match(aiHtml, /選擇／拍攝舌象/);
assert.match(aiHtml, /選擇／拍攝臉部/);
assert.match(aiHtml, /照片僅供本次 AI 望診分析，送出後立即從記憶體清除，不儲存於瀏覽器或伺服器。/);
assert.ok(
  /<\/div>\s*<div class="photo-upload"[\s\S]*id="photo-tongue"[\s\S]*id="photo-face"[\s\S]*<div class="filter-bar">/.test(aiHtml),
  "optional photo upload should sit directly below the clue chips"
);
assert.match(aiHtml, /點選補充體感（幫助 AI 區分寒熱虛實）：/);
assert.match(aiHtml, /class="clue-bar"/);
const expectedClues = [
  "怕冷無汗",
  "怕冷有汗",
  "發熱咽痛",
  "忽冷忽熱",
  "清涕白痰",
  "黃涕黃痰",
  "有停水感",
  "口渴喜冷飲",
  "口淡喜熱飲",
  "手腳冰冷",
  "燥熱盜汗",
  "口苦煩躁",
  "脹氣便軟",
  "便祕乾硬",
  "夜尿頻多",
  "容易疲倦",
  "睡不好易醒",
  "壓力大情緒悶",
  "固定刺痛點"
];
expectedClues.forEach((clue) => {
  assert.match(
    aiHtml,
    new RegExp('<button type="button" class="clue-chip" data-clue="' + clue + '" aria-pressed="false">' + clue + "</button>"),
    "ai/index.html should include clue chip " + clue
  );
});
const clueBarMatch = aiHtml.match(/<div class="clue-bar" id="clue-bar">([\s\S]*?)<\/div>/);
assert.ok(clueBarMatch, "clue-bar should exist");
const clueChipValues = [...clueBarMatch[1].matchAll(/<button type="button" class="clue-chip" data-clue="([^"]+)" aria-pressed="false">([^<]+)<\/button>/g)];
assert.equal(clueChipValues.length, 19, "clue-bar should include all 19 clinical clue chips");
assert.deepEqual(
  clueChipValues.map((match) => match[1]),
  expectedClues,
  "clue chips should stay in the clinical differentiation order"
);
assert.ok(
  clueChipValues.every((match) => match[1] === match[2]),
  "each clue chip label should match its data-clue value"
);
assert.ok(
  /<textarea id="query"[\s\S]*<\/textarea>\s*<div class="clue-bar"/.test(aiHtml),
  "clue chips should sit directly below the symptom textarea"
);
assert.ok(
  /data-clue="發熱咽痛"[\s\S]*data-clue="忽冷忽熱"[\s\S]*data-clue="清涕白痰"/.test(aiHtml),
  "忽冷忽熱 should sit with the exterior cold/heat clue chips"
);
assert.ok(
  /data-clue="黃涕黃痰"[\s\S]*data-clue="有停水感"[\s\S]*data-clue="口渴喜冷飲"/.test(aiHtml),
  "有停水感 should sit with the dampness/phlegm clue chips"
);
assert.ok(
  /data-clue="手腳冰冷"[\s\S]*data-clue="燥熱盜汗"[\s\S]*data-clue="口苦煩躁"/.test(aiHtml),
  "燥熱盜汗 should sit with the heat/cold interior clue chips"
);
assert.ok(
  /data-clue="脹氣便軟"[\s\S]*data-clue="便祕乾硬"[\s\S]*data-clue="夜尿頻多"[\s\S]*data-clue="容易疲倦"/.test(aiHtml),
  "便祕乾硬 and 夜尿頻多 should sit with the bowel and urinary clue chips"
);
assert.ok(
  /data-clue="壓力大情緒悶"[\s\S]*data-clue="固定刺痛點"/.test(aiHtml),
  "固定刺痛點 should be the last clue chip"
);
assert.ok(!aiHtml.includes("固定刺痛／血塊"), "固定刺痛／血塊 should be removed from the clue chips");

const aiApp = fs.readFileSync(path.join(root, "ai/app.js"), "utf8");
assert.match(aiApp, /limit: Number\(els\.poolSize && els\.poolSize\.value\) \|\| 80/);
assert.match(aiApp, /function restoredPoolSize\(/);
assert.match(aiApp, /if \(saved === "60"\) saved = "80"/);
assert.match(aiApp, /els\.poolSize\.value = restoredPoolSize\(\)/);
assert.ok(!aiApp.includes('localStorage.getItem(STORAGE.poolSize) || "100"'), "pool size restore should no longer fall back to 100");

function restorePoolSizeFromApp(savedPoolSize) {
  const start = aiApp.indexOf("function restoredPoolSize()");
  const end = aiApp.indexOf("function restoreSettings()");
  assert.ok(start >= 0 && end > start, "restoredPoolSize should remain in ai/app.js");
  const store = {};
  if (savedPoolSize != null) store["pscure-ai.poolSize"] = savedPoolSize;
  const sandbox = {
    localStorage: {
      getItem(key) {
        return Object.prototype.hasOwnProperty.call(store, key) ? store[key] : null;
      },
      setItem(key, value) {
        store[key] = String(value);
      }
    }
  };
  vm.createContext(sandbox);
  vm.runInContext(
    [
      'var STORAGE = { poolSize: "pscure-ai.poolSize" };',
      aiApp.slice(start, end),
      "this.restoredPoolSize = restoredPoolSize;",
      "this.store = null;"
    ].join("\n"),
    sandbox
  );
  return { value: sandbox.restoredPoolSize(), saved: store["pscure-ai.poolSize"] };
}

assert.deepEqual(restorePoolSizeFromApp(null), { value: "80", saved: "80" }, "missing pool size should default to 80");
assert.deepEqual(restorePoolSizeFromApp("60"), { value: "80", saved: "80" }, "saved pool size 60 should upgrade to 80");
assert.deepEqual(restorePoolSizeFromApp("100"), { value: "100", saved: "100" }, "saved pool size 100 should stay 100");
assert.deepEqual(restorePoolSizeFromApp("150"), { value: "150", saved: "150" }, "saved pool size 150 should stay 150");
assert.deepEqual(restorePoolSizeFromApp("999"), { value: "80", saved: "80" }, "invalid pool size should fall back to 80");
assert.match(aiApp, /var DEFAULT_PROMPT_NAME = "預設提示詞"/);
assert.match(aiApp, /你是「屏山 AI 選品（個人版）」的選品助理。使用者會提供症狀描述、個案筆記或關鍵字，以及一份從公開商品目錄快速篩選出的候選清單。/);
assert.match(aiApp, /請嚴格遵守：/);
assert.match(aiApp, /1\. 先分析使用者的症狀、病程、部位、伴隨表現與可能需求，再從候選清單挑選最適合的商品。/);
assert.match(aiApp, /2\. 只能從候選清單中挑選，必須使用清單裡的原始 id 與品名；嚴禁發明、改寫、合併或臆造任何商品名稱。/);
assert.match(aiApp, /3\. 挑選 12 到 15 項，讓使用者有較多選擇；若真正相關的不足 12 項，就少選，不要用無關商品湊數。/);
assert.ok(!aiApp.includes("挑選 5 到 10 項"), "default prompt should no longer ask for only 5 to 10 recommendations");
assert.match(aiApp, /4\. 依相關性由高到低排序，priority 從 1 開始，數字越小越優先。/);
assert.match(aiApp, /5\. 若同一主題同時有一般版本與「華佗」版本（品名含「華佗」），除非使用者明確要求華佗、雲端華佗或華佗校正，否則優先選擇非華佗版本。/);
assert.match(aiApp, /6\. 每項用 1 到 2 句繁體中文說明推薦理由，理由要對準使用者描述，不要空泛套話。/);
assert.match(aiApp, /7\. summary 用 1 到 3 句繁體中文總結整體判斷與選品思路。/);
assert.match(aiApp, /8\. 只輸出 JSON 物件，不要 Markdown、不要額外說明。格式為：/);
assert.match(aiApp, /\{"summary":"\.\.\.","recommendations":\[\{"id":123,"name":"品名","reason":"理由","priority":1\}\]\}/);
assert.match(aiApp, /9\. 本結果僅供個人查找參考，不能取代專業醫療診斷或治療建議。/);
assert.ok(!aiApp.includes("解冤釋結"), "public app.js must not contain 解冤釋結");
assert.ok(!aiApp.includes("慈悲三昧水懺"), "public app.js must not contain 慈悲三昧水懺");
assert.ok(!aiApp.includes("往生資糧"), "public app.js must not contain 往生資糧");
assert.ok(!aiApp.includes("先辨外感，外感優先"), "public app.js must not contain 先辨外感，外感優先");
assert.ok(!aiApp.includes("PREVIOUS_DEFAULT_PROMPTS"), "public app.js must not keep previous private default prompts");
assert.match(aiApp, /pscure-ai\.includeSpine/);
assert.match(aiApp, /pscure-ai\.includePoju/);
assert.match(aiApp, /pscure-ai\.thinkingLevel/);
assert.match(aiApp, /DEFAULT_MODEL \|\| "gemini-3\.5-flash-lite"/);
assert.match(aiApp, /gemini-3\.8-flash/);
assert.match(aiApp, /DEFAULT_THINKING_LEVEL \|\| "low"/);
assert.match(aiApp, /localStorage\.removeItem\("pscure-ai\.detectedModels"\)/);
assert.match(aiApp, /resolveSavedPickerModel/);
assert.match(aiApp, /model === "gemini-3\.6-flash"/);
assert.match(aiApp, /model = "gemini-3\.8-flash"/);
assert.ok(!aiApp.includes('model === "gemini-3.6-flash" || model === "gemini-3.8-flash"'), "app.js curated fallback should no longer treat gemini-3.6-flash as a dropdown model");
assert.ok(!aiApp.includes("detectAvailableModels"), "app.js should not keep model detection logic");
assert.ok(!aiApp.includes("detect-models"), "app.js should not bind the removed detect-models button");
assert.ok(!aiApp.includes("populateDetectedModels"), "app.js should not inject detected models into the dropdown");
assert.ok(!aiApp.includes("modelsListUrl"), "app.js should not call the models list endpoint");
assert.ok(!aiApp.includes("filterGenerateContentModels"), "app.js should not filter a detected model list");
assert.ok(!aiApp.includes("偵測可用模型"), "app.js should not mention the removed detection button");
assert.ok(
  aiApp.indexOf("function restoreSettings()") < aiApp.indexOf('localStorage.removeItem("pscure-ai.detectedModels")') &&
    aiApp.indexOf('localStorage.removeItem("pscure-ai.detectedModels")') < aiApp.indexOf("function retrieveNow()"),
  "restoreSettings should clear any previously cached detected model list"
);
assert.match(aiApp, /thinkingLevel: currentThinkingLevel\(\)/);
assert.match(aiApp, /buildTestConnectionBody\(model, currentThinkingLevel\(\)\)/);
assert.ok(!/generationConfig:\s*\{\s*temperature:\s*0/.test(aiApp), "test connection should not hardcode temperature for every model");
assert.match(aiApp, /function syncGenerationControlsUi\(/);
assert.match(aiApp, /usesThinkingLevel\(currentModel\(\)\)/);
assert.match(aiApp, /thinkingControls\.classList\.remove\("hidden"\)/);
assert.match(aiApp, /thinkingControls\.classList\.add\("hidden"\)/);
assert.match(aiApp, /els\.modelSelect\.addEventListener\("change"[\s\S]*syncGenerationControlsUi\(\)/);
assert.match(aiApp, /els\.customModel\.addEventListener\("input"[\s\S]*syncGenerationControlsUi\(\)/);
assert.match(aiApp, /syncGenerationControlsUi\(\);/);
assert.ok(
  aiApp.indexOf("function boot()") < aiApp.lastIndexOf("syncGenerationControlsUi()"),
  "syncGenerationControlsUi should run during init"
);
assert.match(aiApp, /temperature: 1\.0/);
assert.ok(!aiApp.includes('getElementById("temperature")'), "app.js should not bind a Temperature slider");
assert.ok(!aiApp.includes('getElementById("temp-chips")'), "app.js should not bind Temperature chips");
assert.ok(!aiApp.includes("pscure-ai.temperature"), "app.js should not persist a Temperature UI setting");
assert.ok(!aiApp.includes("currentTemperature"), "app.js should not read a Temperature slider value");

function loadPromptStoreFromApp(savedStore) {
  const start = aiApp.indexOf("var DEFAULT_PROMPT_NAME");
  const end = aiApp.indexOf("function forkDefaultIfNeeded");
  assert.ok(start >= 0 && end > start, "prompt store helpers should remain in ai/app.js");
  const sandbox = {
    localStorage: {
      getItem(key) {
        return key === "pscure-ai.prompts" && savedStore != null ? JSON.stringify(savedStore) : null;
      }
    },
    document: {
      getElementById() {
        return {};
      }
    }
  };
  vm.createContext(sandbox);
  vm.runInContext(
    [
      'var STORAGE = { prompts: "pscure-ai.prompts" };',
      "function loadJson(key, fallback) {",
      "  try {",
      "    var raw = localStorage.getItem(key);",
      "    return raw ? JSON.parse(raw) : fallback;",
      "  } catch (err) {",
      "    return fallback;",
      "  }",
      "}",
      aiApp.slice(start, end),
      "this.DEFAULT_PROMPT = DEFAULT_PROMPT;",
      "this.DEFAULT_PROMPT_NAME = DEFAULT_PROMPT_NAME;",
      "this.loadPromptStore = loadPromptStore;"
    ].join("\n"),
    sandbox
  );
  return sandbox;
}

const missingStore = loadPromptStoreFromApp(null);
assert.equal(missingStore.loadPromptStore().presets[0].text, missingStore.DEFAULT_PROMPT);
assert.equal(missingStore.loadPromptStore().presets[0].name, "預設提示詞");

const savedClinicalPrompt = "使用者本機已儲存的私人提示詞，不應被公開預設覆蓋。";
const savedStore = loadPromptStoreFromApp({
  activeId: "default",
  presets: [{ id: "default", name: "我的提示詞", text: savedClinicalPrompt }]
});
const loadedSaved = savedStore.loadPromptStore();
assert.equal(loadedSaved.presets[0].text, savedClinicalPrompt, "non-empty localStorage prompt must be preserved");
assert.equal(loadedSaved.presets[0].name, "我的提示詞");

const emptySaved = loadPromptStoreFromApp({
  activeId: "working",
  presets: [
    { id: "default", name: "預設提示詞", text: "   " },
    { id: "working", name: "自訂提示詞", text: "" }
  ]
});
const loadedEmpty = emptySaved.loadPromptStore();
assert.equal(loadedEmpty.presets[0].text, emptySaved.DEFAULT_PROMPT);
assert.equal(loadedEmpty.presets[1].text, emptySaved.DEFAULT_PROMPT);

const aiCss = fs.readFileSync(path.join(root, "ai/app.css"), "utf8");
assert.match(aiCss, /white-space:\s*pre-line/);
assert.match(aiCss, /\.clue-bar\s*\{[\s\S]*flex-wrap:\s*wrap/);
assert.match(aiCss, /\.clue-chip\s*\{[\s\S]*min-height:\s*34px/);
assert.match(aiCss, /\.clue-chip\s*\{[\s\S]*font-size:\s*13px/);
assert.match(aiCss, /\.clue-chip\.is-active\s*\{[\s\S]*background:\s*#2b4470/);
assert.match(aiCss, /\.photo-slots\s*\{[\s\S]*grid-template-columns:\s*1fr 1fr/);
assert.match(aiApp, /var ephemeralPhotos = \{ tongue: null, face: null \}/);
assert.match(aiApp, /PHOTO_MAX_DIMENSION = 1024/);
assert.match(aiApp, /PHOTO_JPEG_QUALITY = 0\.8/);
assert.match(aiApp, /image\/jpeg/);
assert.match(aiApp, /function compressImageFile\(/);
assert.match(aiApp, /function clearEphemeralPhotos\(/);
assert.match(aiApp, /function snapshotEphemeralPhotos\(/);
assert.match(aiApp, /function runAiSearch\(/);
assert.match(aiApp, /images: images/);
assert.match(aiApp, /pagehide/);
assert.match(aiApp, /beforeunload/);
assert.ok(!aiApp.includes("sessionStorage"), "photo data must not be written to sessionStorage");
assert.ok(!/indexedDB/i.test(aiApp), "photo data must not be written to IndexedDB");
assert.ok(!/localStorage\.setItem\([^)]*photo/i.test(aiApp), "photo data must not be written to localStorage");
assert.ok(!/STORAGE\.[A-Za-z]*[Pp]hoto/.test(aiApp), "STORAGE keys must not include photo data");

const runAiSearchStart = aiApp.indexOf("function runAiSearch()");
const runAiSearchEnd = aiApp.indexOf("function runAi()");
assert.ok(runAiSearchStart >= 0 && runAiSearchEnd > runAiSearchStart, "runAiSearch should remain in ai/app.js");
const runAiSearchSrc = aiApp.slice(runAiSearchStart, runAiSearchEnd);
assert.match(runAiSearchSrc, /snapshotEphemeralPhotos\(\)/);
assert.match(runAiSearchSrc, /\.finally\(function \(\) \{\s*clearEphemeralPhotos\(\);/);
assert.match(aiApp, /function retrieveNow\(\) \{[\s\S]*if \(!query\)/);
assert.ok(
  runAiSearchSrc.indexOf("retrieveNow()") < runAiSearchSrc.indexOf("snapshotEphemeralPhotos()"),
  "AI search should still require non-empty query text before calling Gemini"
);
assert.match(aiApp, /function appendClueToQuery\(/);
assert.match(aiApp, /function removeClueFromQuery\(/);
assert.match(aiApp, /function syncClueChips\(/);
assert.match(aiApp, /els\.query\.addEventListener\("input"[\s\S]*syncClueChips\(\)/);
assert.match(aiApp, /els\.clueBar\.addEventListener\("click"/);
assert.match(aiApp, /aria-pressed/);

function loadClueHelpersFromApp() {
  const start = aiApp.indexOf("function queryHasClue(");
  const end = aiApp.indexOf("function persistSettings()");
  assert.ok(start >= 0 && end > start, "clue query helpers should remain in ai/app.js");
  const sandbox = {};
  vm.createContext(sandbox);
  vm.runInContext(
    [
      aiApp.slice(start, end),
      "this.appendClueToQuery = appendClueToQuery;",
      "this.removeClueFromQuery = removeClueFromQuery;",
      "this.queryHasClue = queryHasClue;"
    ].join("\n"),
    sandbox
  );
  return sandbox;
}

const clueHelpers = loadClueHelpersFromApp();
assert.equal(clueHelpers.appendClueToQuery("", "有停水感"), "有停水感");
assert.equal(clueHelpers.appendClueToQuery("腰痠背痛", "有停水感"), "腰痠背痛、有停水感");
assert.equal(clueHelpers.appendClueToQuery("腰痠背痛、有停水感", "有停水感"), "腰痠背痛、有停水感");
assert.equal(clueHelpers.removeClueFromQuery("腰痠背痛、有停水感", "有停水感"), "腰痠背痛");
assert.equal(clueHelpers.removeClueFromQuery("有停水感", "有停水感"), "");
assert.equal(clueHelpers.queryHasClue("腰痠背痛、有停水感", "有停水感"), true);
assert.equal(clueHelpers.appendClueToQuery("", "固定刺痛點"), "固定刺痛點");
assert.equal(clueHelpers.appendClueToQuery("腰痠背痛", "固定刺痛點"), "腰痠背痛、固定刺痛點");
assert.equal(clueHelpers.appendClueToQuery("腰痠背痛、固定刺痛點", "固定刺痛點"), "腰痠背痛、固定刺痛點");
assert.equal(clueHelpers.removeClueFromQuery("腰痠背痛、固定刺痛點", "固定刺痛點"), "腰痠背痛");
assert.equal(clueHelpers.removeClueFromQuery("固定刺痛點", "固定刺痛點"), "");
assert.equal(clueHelpers.queryHasClue("腰痠背痛、固定刺痛點", "固定刺痛點"), true);
assert.match(aiApp, /開啟商品頁/);
assert.match(aiApp, /class="link-btn"/);
assert.match(aiApp, /target="_blank"/);
assert.match(aiApp, /rel="noopener noreferrer"/);
assert.match(aiApp, /var productUrl = \(product && product\.url\) \|\| \(item && item\.url\) \|\| ""/);
assert.match(aiApp, /history: "pscure_ai_history_v1"/);
assert.match(aiApp, /var HISTORY_LIMIT = 30/);
assert.match(aiApp, /function addHistoryEntry\(/);
assert.match(aiApp, /function deleteHistoryEntry\(/);
assert.match(aiApp, /function clearHistoryEntries\(/);
assert.match(aiApp, /function formatHistoryExport\(/);
assert.match(aiApp, /function sanitizePhotoLabels\(/);
assert.match(aiApp, /saveSuccessfulAiHistory\(parsed, \{ query: queryText, photoLabels: photoLabels, model: model \}\)/);
assert.match(aiApp, /window\.confirm\("確定要清空所有本機查詢紀錄嗎？"\)/);
assert.match(aiApp, /檢視歷史紀錄（/);
const runLocalStart = aiApp.indexOf("function runLocal()");
const runLocalEnd = aiApp.indexOf("function geminiFetch(");
assert.ok(runLocalStart >= 0 && runLocalEnd > runLocalStart, "runLocal should remain in ai/app.js");
assert.ok(!aiApp.slice(runLocalStart, runLocalEnd).includes("saveSuccessfulAiHistory"), "local-only quick filter should not save history");
assert.match(aiCss, /\.history-panel\s*\{/);
assert.match(aiCss, /\.history-panel > summary\s*\{[\s\S]*display:\s*block/);
assert.match(aiCss, /\.history-query\s*\{[\s\S]*-webkit-line-clamp:\s*2/);
const renderHistoryStart = aiApp.indexOf("function renderHistoryPanel()");
const renderHistoryEnd = aiApp.indexOf("function findHistoryEntry(");
assert.ok(renderHistoryStart >= 0 && renderHistoryEnd > renderHistoryStart, "renderHistoryPanel should remain in ai/app.js");
const renderHistorySrc = aiApp.slice(renderHistoryStart, renderHistoryEnd);
assert.ok(!renderHistorySrc.includes("entry.model"), "history cards should not render the stored model name");
assert.ok(!renderHistorySrc.includes("gemini-3.5-flash-lite"), "history card rendering should not include gemini-3.5-flash-lite");
assert.ok(!renderHistorySrc.includes("模型："), "history card rendering should not include 模型：");
assert.match(renderHistorySrc, /history-time/);
assert.match(renderHistorySrc, /photoNote/);

function loadHistoryHelpersFromApp(seed) {
  const start = aiApp.indexOf("var HISTORY_LIMIT = 30");
  const end = aiApp.indexOf("function catalogProducts()");
  assert.ok(start >= 0 && end > start, "history helpers should remain in ai/app.js");
  const store = {};
  if (seed != null) store["pscure_ai_history_v1"] = JSON.stringify(seed);
  const sandbox = {
    localStorage: {
      getItem(key) {
        return Object.prototype.hasOwnProperty.call(store, key) ? store[key] : null;
      },
      setItem(key, value) {
        store[key] = String(value);
      }
    },
    Date,
    Math,
    JSON
  };
  vm.createContext(sandbox);
  vm.runInContext(
    [
      'var STORAGE = { history: "pscure_ai_history_v1" };',
      "function loadJson(key, fallback) {",
      "  try {",
      "    var raw = localStorage.getItem(key);",
      "    return raw ? JSON.parse(raw) : fallback;",
      "  } catch (err) {",
      "    return fallback;",
      "  }",
      "}",
      "function saveJson(key, value) {",
      "  localStorage.setItem(key, JSON.stringify(value));",
      "}",
      aiApp.slice(start, end),
      "this.loadHistory = loadHistory;",
      "this.saveHistory = saveHistory;",
      "this.addHistoryEntry = addHistoryEntry;",
      "this.deleteHistoryEntry = deleteHistoryEntry;",
      "this.clearHistoryEntries = clearHistoryEntries;",
      "this.sanitizeHistoryEntry = sanitizeHistoryEntry;",
      "this.sanitizePhotoLabels = sanitizePhotoLabels;",
      "this.formatHistoryExport = formatHistoryExport;",
      "this.formatHistoryEntryText = formatHistoryEntryText;",
      "this.historyExportFilename = historyExportFilename;"
    ].join("\n"),
    sandbox
  );
  sandbox.store = store;
  return sandbox;
}

const historyHelpers = loadHistoryHelpersFromApp([]);
const fakeJpeg = "data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD" + "A".repeat(220);
const firstSaved = historyHelpers.addHistoryEntry({
  id: "old-entry",
  createdAt: "2026-12-25T10:00:00.000Z",
  query: "腰痠背痛",
  photoLabels: ["舌象照片", { label: "臉部／氣色照片", dataUrl: fakeJpeg, data: fakeJpeg }, fakeJpeg],
  model: "gemini-3.5-flash-lite",
  summary: "先處理腰背。",
  previewUrl: fakeJpeg,
  recommendations: [
    {
      id: 101,
      name: "腰痠",
      category: "筋骨",
      reason: "對準腰痠。",
      priority: 1,
      url: "https://www.pscure.co/index.php/shop/content/show/id/101.html",
      product: { desc: "不應整包存進紀錄", dataUrl: fakeJpeg }
    }
  ]
});
assert.equal(firstSaved.length, 1);
assert.equal(firstSaved[0].id, "old-entry");
assert.equal(firstSaved[0].photoLabels.join("、"), "舌象照片、臉部／氣色照片");
assert.equal(firstSaved[0].recommendations[0].name, "腰痠");
assert.equal(firstSaved[0].recommendations[0].url, "https://www.pscure.co/index.php/shop/content/show/id/101.html");
assert.ok(!("previewUrl" in firstSaved[0]), "history entries must not keep preview URLs");
assert.ok(!("dataUrl" in firstSaved[0].recommendations[0]), "history recommendations must not keep photo data URLs");
assert.ok(!JSON.stringify(historyHelpers.store).includes("data:image"), "localStorage history must not contain image data URLs");
assert.ok(!JSON.stringify(historyHelpers.store).includes(fakeJpeg), "localStorage history must not contain photo base64");

const secondSaved = historyHelpers.addHistoryEntry({
  id: "new-entry",
  createdAt: "2026-12-25T14:10:00.000Z",
  query: "晚上睡不著",
  photoLabels: [],
  model: "gemini-3.8-flash",
  summary: "先處理睡眠。",
  recommendations: [{ id: 202, name: "失眠", category: "睡眠", reason: "對準失眠。", priority: 1, url: "https://example.com/202" }]
});
assert.equal(secondSaved[0].id, "new-entry", "new history entries should be stored newest first");
assert.equal(secondSaved[1].id, "old-entry");

for (let i = 0; i < 32; i++) {
  historyHelpers.addHistoryEntry({
    id: "cap-" + i,
    createdAt: "2026-12-25T15:00:00.000Z",
    query: "紀錄 " + i,
    photoLabels: [],
    model: "gemini-3.5-flash-lite",
    summary: "摘要 " + i,
    recommendations: []
  });
}
const capped = historyHelpers.loadHistory();
assert.equal(capped.length, 30, "history should keep at most 30 entries");
assert.equal(capped[0].id, "cap-31", "the newest capped entry should stay first");
assert.ok(!capped.some((item) => item.id === "old-entry" || item.id === "new-entry" || item.id === "cap-0" || item.id === "cap-1"));

const afterDelete = historyHelpers.deleteHistoryEntry("cap-31");
assert.equal(afterDelete.length, 29);
assert.ok(!afterDelete.some((item) => item.id === "cap-31"), "deleteHistoryEntry should remove only the chosen entry");
assert.equal(afterDelete[0].id, "cap-30");

const exportText = historyHelpers.formatHistoryExport(afterDelete);
assert.match(exportText, /屏山 AI 選品・本機查詢紀錄/);
assert.match(exportText, /僅存文字與推薦結果，不含照片。/);
assert.match(exportText, /查詢：紀錄 30/);
assert.match(exportText, /AI 總結：摘要 30/);
assert.ok(!exportText.includes("data:image"), "txt export must not include photo data URLs");
assert.ok(!exportText.includes("gemini-3.5-flash-lite"), "txt export must not include the model name");
assert.ok(!exportText.includes("模型："), "txt export must not include 模型：");
assert.equal(
  historyHelpers.historyExportFilename(new Date("2026-12-25T12:00:00")),
  "pscure-ai-history-20261225.txt"
);

const copied = historyHelpers.formatHistoryEntryText({
  createdAt: "2026-12-25T14:10:00.000Z",
  query: "晚上睡不著",
  photoLabels: ["舌象照片", "臉部／氣色照片"],
  model: "gemini-3.5-flash-lite",
  summary: "先處理睡眠。",
  recommendations: [{ id: 202, name: "失眠", reason: "對準失眠。", priority: 1 }]
});
assert.match(copied, /查詢：晚上睡不著/);
assert.match(copied, /含望診照（舌象照片、臉部／氣色照片）/);
assert.match(copied, /1\. 失眠/);
assert.match(copied, /理由：對準失眠。/);
assert.ok(!copied.includes("gemini-3.5-flash-lite"), "copied history text must not include the model name");
assert.ok(!copied.includes("模型："), "copied history text must not include 模型：");

historyHelpers.clearHistoryEntries();
assert.equal(historyHelpers.loadHistory().length, 0);
assert.equal(JSON.parse(historyHelpers.store["pscure_ai_history_v1"]).length, 0);

function isSpineItem(item) {
  return /脊骨|脊椎|整脊|正骨|筋骨|頸椎|胸椎|腰椎|骨盆|骶骨|薦骨|椎間盤|調正|活化整條脊椎/.test(item.name || "");
}
function isPojuItem(item) {
  return /破局|陣法|局陣/.test(item.name || "") || String(item.category || "").includes("破局陣法");
}

const bloatingOn = Retrieve.retrieveCandidates(catalog, "胃脹氣", {
  excludeBaihua: true,
  includeSpine: true,
  includePoju: true,
  limit: 100
});
assert.ok(bloatingOn.candidates.length > 0, "胃脹氣 should return candidates");
assert.ok(
  /脹氣|胃/.test(bloatingOn.candidates[0].name),
  "胃脹氣 symptom matches should stay at the top of the candidate pool"
);
assert.ok(
  bloatingOn.candidates.slice(0, 8).some((item) => /脹氣|消化不良|胃痛/.test(item.name)),
  "direct 胃脹氣 matches should remain near the top"
);
assert.ok(
  bloatingOn.candidates.some((item) => isSpineItem(item)),
  "includeSpine should inject spine/bone alignment products from the real catalog"
);
assert.ok(
  bloatingOn.candidates.some((item) => String(item.matchReason || "").includes("補充候選：脊骨／筋骨正位")),
  "injected spine items should be tagged for the candidate preview"
);
assert.ok(
  bloatingOn.candidates.some((item) => isPojuItem(item)),
  "includePoju should keep or inject 破局／陣法 products from the real catalog"
);
assert.ok(
  bloatingOn.candidates.some((item) => String(item.matchReason || "").includes("補充候選：破局陣法")) ||
    bloatingOn.candidates.some((item) => isPojuItem(item)),
  "破局／陣法 items should be present when includePoju is on"
);
assert.ok(
  bloatingOn.candidates.every((item) => item.zone !== "百花齊放區"),
  "excludeBaihua should keep injected items out of 百花齊放區"
);
assert.ok(
  bloatingOn.candidates.some((item) => /胸|全身|整條脊椎|整脊|筋骨/.test(item.name) && isSpineItem(item)),
  "胃脹氣 should prefer thoracic or whole-spine alignment items"
);

const bloatingOff = Retrieve.retrieveCandidates(catalog, "胃脹氣", {
  excludeBaihua: true,
  includeSpine: false,
  includePoju: false,
  limit: 100
});
assert.ok(
  bloatingOff.candidates.every((item) => !String(item.matchReason || "").includes("補充候選：脊骨／筋骨正位")),
  "includeSpine false should stop injecting spine candidates"
);
assert.ok(
  bloatingOff.candidates.every((item) => !String(item.matchReason || "").includes("補充候選：破局陣法")),
  "includePoju false should stop injecting 破局陣法 candidates"
);
assert.ok(
  !bloatingOff.candidates.some((item) => item.injected && isSpineItem(item)),
  "turning includeSpine off should not inject alignment products"
);

const bloatingNoSpine = Retrieve.retrieveCandidates(catalog, "胃脹氣", {
  excludeBaihua: true,
  includeSpine: false,
  includePoju: true,
  limit: 100
});
assert.ok(
  bloatingNoSpine.candidates.every((item) => !String(item.matchReason || "").includes("補充候選：脊骨／筋骨正位")),
  "includeSpine false should not tag spine injections"
);

const bloatingNoPoju = Retrieve.retrieveCandidates(catalog, "胃脹氣", {
  excludeBaihua: true,
  includeSpine: true,
  includePoju: false,
  limit: 100
});
assert.ok(
  bloatingNoPoju.candidates.every((item) => !String(item.matchReason || "").includes("補充候選：破局陣法")),
  "includePoju false should not tag 破局 injections"
);

const bloatingBaihua = Retrieve.retrieveCandidates(catalog, "胃脹氣", {
  excludeBaihua: true,
  includeSpine: true,
  includePoju: true,
  limit: 60
});
assert.ok(
  bloatingBaihua.candidates.every((item) => item.zone !== "百花齊放區"),
  "excludeBaihua true must never inject 百花齊放區 items"
);
assert.ok(
  (bloatingBaihua.injectedCandidates || []).every((item) => item.zone !== "百花齊放區"),
  "injected candidate list must respect excludeBaihua"
);

const promptForModel = Gemini.buildUserPrompt("胃脹氣", bloatingOn);
assert.match(promptForModel, /補充候選：脊骨／筋骨正位/);
assert.match(promptForModel, /候選商品清單/);
assert.ok(
  bloatingOn.candidates.some((item) => promptForModel.includes("id=" + item.id) && promptForModel.includes(item.name)),
  "buildUserPrompt should include injected catalog items for Gemini"
);

const insomniaReasons = Retrieve.retrieveCandidates(catalog, "失眠", {
  excludeBaihua: true,
  includeSpine: false,
  includePoju: false,
  limit: 20
});
const insomniaDirect = insomniaReasons.candidates.find((item) => item.name === "失眠");
assert.ok(insomniaDirect, "失眠 should remain a direct local candidate");
assert.ok(
  (insomniaDirect.searchReasons || []).includes("title-exact") || (insomniaDirect.reasons || []).includes("title-exact"),
  "retrieve.js should preserve PscureSearch title-exact reasons on direct hits"
);
assert.match(insomniaDirect.matchReason, /關鍵字「失眠」/);
assert.match(insomniaDirect.matchReason, /品名完全符合|品名直接命中|品名命中/);

const runnyReasons = Retrieve.retrieveCandidates(catalog, "流鼻水", {
  excludeBaihua: true,
  includeSpine: false,
  includePoju: false,
  limit: 20
});
assert.ok(
  runnyReasons.candidates.some((item) =>
    (item.searchReasons || []).some((code) => /synonym/.test(code)) &&
    /同義詞命中/.test(item.matchReason || "")
  ),
  "retrieve.js should preserve synonym hit reasons from PscureSearch"
);
assert.ok(
  runnyReasons.candidates.some((item) =>
    (item.searchReasons || []).some((code) => code === "desc-query" || code === "desc-synonym") &&
    /說明/.test(item.matchReason || "")
  ),
  "retrieve.js should preserve description hit reasons from PscureSearch"
);

const injectedSpine = (bloatingOn.injectedCandidates || []).find((item) =>
  String(item.matchReason || "").includes("補充候選：脊骨／筋骨正位")
);
assert.ok(injectedSpine, "supplemental spine candidates should carry a clear match reason");
assert.ok(injectedSpine.injected, "spine supplemental candidates should stay marked as injected");
if (!(injectedSpine.searchReasons || []).length) {
  assert.equal(injectedSpine.matchReason, "補充候選：脊骨／筋骨正位");
}

const keywordAndPoju = bloatingOn.candidates.find((item) =>
  /關鍵字/.test(item.matchReason || "") && /補充候選：破局陣法/.test(item.matchReason || "")
);
assert.ok(keywordAndPoju, "keyword hits that are also 破局陣法 products should keep both reasons");

assert.match(aiApp, /篩選原因：/);
assert.match(aiApp, /function renderLocalList\(/);
assert.match(aiApp, /productCard\(item, idx, \{ local: true, highlightQuery: highlightQuery \}\)/);
assert.match(aiApp, /highlightLocalHtml\(name, highlightQuery\)/);
assert.match(aiApp, /buildLocalDescView\(descSource, highlightQuery\)/);
assert.match(aiCss, /mark\s*\{[\s\S]*background:\s*#ffe08a/);
assert.match(aiCss, /mark\.syn\s*\{[\s\S]*background:\s*#cfe8ff/);
assert.match(aiCss, /\.match-reason\s*\{/);

function loadLocalCardHelpers() {
  const helperStart = aiApp.indexOf("function escapeHtml(");
  const helperEnd = aiApp.indexOf("function showToast(");
  const cardStart = aiApp.indexOf("function productCard(");
  const cardEnd = aiApp.indexOf("function renderLocalList(");
  assert.ok(helperStart >= 0 && helperEnd > helperStart, "local highlight helpers should remain in ai/app.js");
  assert.ok(cardStart >= 0 && cardEnd > cardStart, "productCard should remain in ai/app.js");
  const sandbox = {
    window: {
      PscureZh: Zh,
      PscureSearch: Search,
      PscureAiRetrieve: Retrieve
    },
    state: { highlightQuery: null, retrieval: null },
    URL
  };
  vm.createContext(sandbox);
  vm.runInContext(
    [
      aiApp.slice(helperStart, helperEnd),
      aiApp.slice(cardStart, cardEnd),
      "this.escapeHtml = escapeHtml;",
      "this.buildLocalHighlightQuery = buildLocalHighlightQuery;",
      "this.highlightLocalHtml = highlightLocalHtml;",
      "this.buildLocalDescView = buildLocalDescView;",
      "this.productCard = productCard;"
    ].join("\n"),
    sandbox
  );
  return sandbox;
}

const localCards = loadLocalCardHelpers();
const headacheHighlight = localCards.buildLocalHighlightQuery({
  query: { raw: "頭痛" },
  keywords: [{ term: "頭痛" }]
});
assert.equal(
  localCards.highlightLocalHtml("改善頭痛與休息", headacheHighlight),
  "改善<mark>頭痛</mark>與休息"
);
assert.equal(
  localCards.highlightLocalHtml('A<B>&"頭痛\'C', headacheHighlight),
  "A&lt;B&gt;&amp;&quot;<mark>頭痛</mark>&#39;C"
);
const xssHighlight = localCards.highlightLocalHtml("<script>alert(1)</script>頭痛", headacheHighlight);
assert.equal(xssHighlight, "&lt;script&gt;alert(1)&lt;/script&gt;<mark>頭痛</mark>");
assert.ok(!xssHighlight.includes("<script>"));

const synonymHighlight = localCards.highlightLocalHtml("改善偏頭痛與頭暈", headacheHighlight);
assert.ok(synonymHighlight.includes("<mark>頭痛</mark>"), "direct keyword should use plain mark on local cards");
assert.ok(synonymHighlight.includes('<mark class="syn">'), "expanded synonym should use mark.syn on local cards");

const lateDesc = "前言說明".repeat(30) + "此處開始頭痛發作，宜休息。" + "後記".repeat(20);
const lateView = localCards.buildLocalDescView(lateDesc, headacheHighlight);
assert.ok(lateView.collapsedHtml.includes("<mark>頭痛</mark>"), "collapsed local snippet should highlight the matched keyword");
assert.ok(lateView.collapsedHtml.startsWith("…"), "late matches should shift the local collapsed snippet");

const localHtml = localCards.productCard(
  {
    id: 46,
    name: 'A<B>頭痛',
    title: 'A<B>頭痛',
    zone: "屏山校正區",
    category: "睡眠",
    desc: "<script>alert(1)</script>頭痛說明",
    fullDesc: "<script>alert(1)</script>頭痛說明與休息",
    matchReason: "關鍵字「頭痛」・品名命中",
    url: "https://www.pscure.co/index.php/shop/content/show/id/46.html"
  },
  0,
  { local: true, highlightQuery: headacheHighlight }
);
assert.match(localHtml, /篩選原因：關鍵字「頭痛」・品名命中/);
assert.ok(localHtml.includes("<mark>頭痛</mark>"), "local candidate cards should highlight matched title/description terms");
assert.ok(localHtml.includes("&lt;script&gt;alert(1)&lt;/script&gt;"), "local card highlighting must keep HTML escaping");
assert.ok(!localHtml.includes("<script>"), "local card highlighting must not emit raw script tags");
assert.ok(!localHtml.includes("<B>"), "local card titles must escape raw HTML");
assert.match(localHtml, /data-local-card="1"/);

const injectedHtml = localCards.productCard(
  {
    id: 9001,
    name: "調正胸部筋骨",
    title: "調正胸部筋骨",
    zone: "屏山校正區",
    category: "筋骨",
    desc: "協助胸椎與筋骨恢復正位。",
    fullDesc: "協助胸椎與筋骨恢復正位。",
    matchReason: "補充候選：脊骨／筋骨正位",
    injected: true,
    injectKind: "spine",
    url: "https://www.pscure.co/index.php/shop/content/show/id/9001.html"
  },
  1,
  { local: true, highlightQuery: headacheHighlight }
);
assert.match(injectedHtml, /篩選原因：補充候選：脊骨／筋骨正位/);
assert.match(injectedHtml, /badge inject-spine/);

console.log("ai search tests passed");
console.log("paragraph keywords:", keywordTerms);
console.log("top candidates:", retrieval.candidates.slice(0, 8).map((item) => item.id + " " + item.name));
