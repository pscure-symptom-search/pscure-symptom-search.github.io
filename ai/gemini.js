/* Gemini client helpers and strict catalog validation for AI recommendations. */
(function (root, factory) {
  if (typeof module === "object" && module.exports) {
    module.exports = factory(require("../js/zh.js"));
  } else {
    root.PscureAiGemini = factory(root.PscureZh);
  }
})(typeof self !== "undefined" ? self : this, function (Zh) {
  var RESPONSE_SCHEMA = {
    type: "OBJECT",
    properties: {
      summary: { type: "STRING" },
      recommendations: {
        type: "ARRAY",
        items: {
          type: "OBJECT",
          properties: {
            id: { type: "INTEGER" },
            name: { type: "STRING" },
            reason: { type: "STRING" },
            priority: { type: "INTEGER" }
          },
          required: ["id", "name", "reason", "priority"]
        }
      }
    },
    required: ["summary", "recommendations"]
  };

  var DEFAULT_MODEL = "gemini-3.5-flash-lite";
  var DEFAULT_THINKING_LEVEL = "low";
  var DEFAULT_MAX_OUTPUT_TOKENS = 16384;
  var THINKING_LEVELS = { low: true, medium: true, high: true };
  var CURATED_MODELS = {
    "gemini-3.5-flash-lite": true,
    "gemini-3.8-flash": true
  };

  function endpointUrl(model) {
    return "https://generativelanguage.googleapis.com/v1beta/models/" +
      encodeURIComponent(model) +
      ":generateContent";
  }

  function apiHeaders(apiKey, extra) {
    var headers = { "x-goog-api-key": String(apiKey || "") };
    extra = extra || {};
    Object.keys(extra).forEach(function (key) {
      headers[key] = extra[key];
    });
    return headers;
  }

  function migrateSavedModel(name) {
    var value = String(name == null ? "" : name).trim();
    if (value === "gemini-2.5-flash" || value === "gemini-2.0-flash" || value === "gemini-2.5-pro") {
      return DEFAULT_MODEL;
    }
    return value;
  }

  function isCuratedModel(name) {
    return !!CURATED_MODELS[String(name == null ? "" : name).trim()];
  }

  function resolveSavedPickerModel(name) {
    var value = migrateSavedModel(name);
    if (!value) return DEFAULT_MODEL;
    if (value === "gemini-3.6-flash") return "gemini-3.8-flash";
    if (value === "custom" || isCuratedModel(value)) return value;
    return DEFAULT_MODEL;
  }

  function usesThinkingLevel(model) {
    return /^gemini-3\.[6-9]/i.test(String(model || "").trim());
  }

  function normalizeThinkingLevel(level) {
    var value = String(level == null ? "" : level).trim().toLowerCase();
    return THINKING_LEVELS[value] ? value : DEFAULT_THINKING_LEVEL;
  }

  function applyGenerationControls(generationConfig, options) {
    options = options || {};
    if (usesThinkingLevel(options.model)) {
      generationConfig.thinkingConfig = {
        thinkingLevel: normalizeThinkingLevel(options.thinkingLevel)
      };
      return generationConfig;
    }
    if (options.model) {
      generationConfig.temperature = 1.0;
    } else if (typeof options.temperature === "number" && isFinite(options.temperature)) {
      generationConfig.temperature = options.temperature;
    }
    return generationConfig;
  }

  function contentPartsForPrompt(userPrompt, images) {
    var prompt = String(userPrompt || "");
    var attached = [];
    if (Array.isArray(images)) {
      for (var i = 0; i < images.length; i++) {
        var img = images[i];
        if (img && img.data) attached.push(img);
      }
    }
    if (!attached.length) return [{ text: prompt }];
    var parts = [];
    for (var j = 0; j < attached.length; j++) {
      var item = attached[j];
      parts.push({ text: "【附圖：" + String(item.label || "") + "】" });
      parts.push({
        inlineData: {
          mimeType: String(item.mimeType || "image/jpeg"),
          data: String(item.data)
        }
      });
    }
    parts.push({ text: prompt });
    return parts;
  }

  function buildGenerateBody(options) {
    options = options || {};
    var generationConfig = {
      responseMimeType: "application/json",
      responseSchema: RESPONSE_SCHEMA
    };
    applyGenerationControls(generationConfig, options);
    var userPrompt = options.userPrompt != null ? options.userPrompt : options.userText;
    var body = {
      contents: [
        {
          role: "user",
          parts: contentPartsForPrompt(userPrompt, options.images)
        }
      ],
      generationConfig: generationConfig
    };
    if (options.systemPrompt) {
      body.systemInstruction = {
        parts: [{ text: String(options.systemPrompt) }]
      };
    }
    body.generationConfig.maxOutputTokens = options.maxOutputTokens || DEFAULT_MAX_OUTPUT_TOKENS;
    return body;
  }

  function askGemini(options) {
    options = options || {};
    return buildGenerateBody({
      model: options.model,
      systemPrompt: options.systemPrompt,
      userText: options.userPrompt != null ? options.userPrompt : options.userText,
      images: options.images,
      temperature: options.temperature,
      thinkingLevel: options.thinkingLevel,
      maxOutputTokens: options.maxOutputTokens
    });
  }

  function buildTestConnectionBody(model, thinkingLevel) {
    var generationConfig = { maxOutputTokens: 16 };
    applyGenerationControls(generationConfig, {
      model: model,
      thinkingLevel: thinkingLevel,
      temperature: 1.0
    });
    return {
      contents: [{ role: "user", parts: [{ text: "Reply with the single word OK." }] }],
      generationConfig: generationConfig
    };
  }

  function extractTextFromApiResponse(payload) {
    if (!payload) return "";
    if (typeof payload === "string") return payload;
    var candidates = payload.candidates || [];
    var texts = [];
    for (var i = 0; i < candidates.length; i++) {
      var parts = (((candidates[i] || {}).content || {}).parts) || [];
      for (var j = 0; j < parts.length; j++) {
        if (parts[j] && typeof parts[j].text === "string") texts.push(parts[j].text);
      }
    }
    return texts.join("\n").trim();
  }

  function stripJsonFences(text) {
    var raw = String(text == null ? "" : text).trim();
    if (!raw) return "";
    var fenced = raw.match(/```(?:json)?\s*([\s\S]*?)```/i);
    if (fenced) raw = fenced[1].trim();
    var start = raw.indexOf("{");
    var end = raw.lastIndexOf("}");
    if (start !== -1 && end !== -1 && end > start) return raw.slice(start, end + 1);
    return raw;
  }

  function parseModelJson(text) {
    var cleaned = stripJsonFences(text);
    if (!cleaned) {
      return { ok: false, error: "模型沒有回傳可解析的內容", data: null };
    }
    try {
      var data = JSON.parse(cleaned);
      if (!data || typeof data !== "object" || Array.isArray(data)) {
        return { ok: false, error: "模型回傳的 JSON 不是物件", data: null };
      }
      return { ok: true, error: "", data: data };
    } catch (err) {
      return { ok: false, error: "無法解析模型 JSON：" + err.message, data: null };
    }
  }

  function normalizeName(name) {
    return Zh && Zh.normalize ? Zh.normalize(name) : String(name || "").trim().toLowerCase();
  }

  function indexCatalog(catalog) {
    var products = (catalog && catalog.products) || catalog || [];
    var byId = Object.create(null);
    var byName = Object.create(null);
    var byNorm = Object.create(null);
    for (var i = 0; i < products.length; i++) {
      var p = products[i];
      var id = String(p.id);
      var name = p.title || p.name || "";
      byId[id] = p;
      if (name) byName[name] = p;
      var norm = p._title || normalizeName(name);
      if (norm && !byNorm[norm]) byNorm[norm] = p;
    }
    return { products: products, byId: byId, byName: byName, byNorm: byNorm };
  }

  function indexCandidates(candidates) {
    var byId = Object.create(null);
    var byNorm = Object.create(null);
    (candidates || []).forEach(function (item) {
      byId[String(item.id)] = item;
      var norm = normalizeName(item.name || item.title || "");
      if (norm) byNorm[norm] = item;
    });
    return { byId: byId, byNorm: byNorm };
  }

  function lookupProduct(index, rec) {
    var id = rec && (rec.id != null ? rec.id : rec.productId || rec.product_id);
    if (id != null && index.byId[String(id)]) return index.byId[String(id)];
    var name = rec && (rec.name || rec.title || rec.productName);
    if (name && index.byName[name]) return index.byName[name];
    var norm = normalizeName(name);
    if (norm && index.byNorm[norm]) return index.byNorm[norm];
    return null;
  }

  function matchRecommendations(parsed, catalog, candidates) {
    var catalogIndex = indexCatalog(catalog);
    var candidateIndex = candidates ? indexCandidates(candidates) : null;
    var recs = [];
    if (parsed && Array.isArray(parsed.recommendations)) recs = parsed.recommendations;
    else if (Array.isArray(parsed)) recs = parsed;

    var accepted = [];
    var discarded = [];
    var seen = Object.create(null);

    for (var i = 0; i < recs.length; i++) {
      var rec = recs[i] || {};
      var product = lookupProduct(catalogIndex, rec);
      if (!product) {
        discarded.push({
          raw: rec,
          reason: "hallucinated",
          message: "不在商品目錄中"
        });
        continue;
      }
      if (candidateIndex) {
        var inPool = candidateIndex.byId[String(product.id)] ||
          candidateIndex.byNorm[normalizeName(product.title || product.name || "")];
        if (!inPool) {
          discarded.push({
            raw: rec,
            reason: "not-in-candidates",
            message: "不在本次候選清單中",
            product: product
          });
          continue;
        }
      }
      var key = String(product.id);
      if (seen[key]) continue;
      seen[key] = true;
      accepted.push({
        id: product.id,
        name: product.title || product.name || "",
        reason: String(rec.reason || rec.rationale || "").trim(),
        priority: Number(rec.priority) || (accepted.length + 1),
        product: product
      });
    }

    accepted.sort(function (a, b) {
      if (a.priority !== b.priority) return a.priority - b.priority;
      return 0;
    });

    return {
      summary: parsed && parsed.summary ? String(parsed.summary).trim() : "",
      recommendations: accepted,
      discarded: discarded
    };
  }

  function parseAndValidate(input, catalog, candidates) {
    var text = "";
    var apiError = null;
    if (input && typeof input === "object" && !Array.isArray(input) && (input.candidates || input.error)) {
      if (input.error) {
        apiError = input.error;
      } else {
        text = extractTextFromApiResponse(input);
      }
    } else if (typeof input === "string") {
      text = input;
    } else if (input && typeof input === "object") {
      var matchedDirect = matchRecommendations(input, catalog, candidates);
      matchedDirect.ok = true;
      matchedDirect.parseError = "";
      return matchedDirect;
    }

    if (apiError) {
      return {
        ok: false,
        parseError: explainApiError({ error: apiError }),
        summary: "",
        recommendations: [],
        discarded: []
      };
    }

    var parsed = parseModelJson(text);
    if (!parsed.ok) {
      return {
        ok: false,
        parseError: parsed.error,
        summary: "",
        recommendations: [],
        discarded: []
      };
    }
    var matched = matchRecommendations(parsed.data, catalog, candidates);
    matched.ok = true;
    matched.parseError = "";
    return matched;
  }

  function redactSecrets(text) {
    return String(text == null ? "" : text)
      .replace(/([?&]key=)[^&\s]+/gi, "$1[redacted]")
      .replace(/\bAIza[0-9A-Za-z_\-]{10,}\b/g, "[redacted]")
      .replace(/\bAQ\.[0-9A-Za-z._\-]{8,}\b/g, "[redacted]")
      .replace(/x-goog-api-key["']?\s*[:=]\s*["']?[^"',\s]+/gi, "x-goog-api-key:[redacted]");
  }

  function technicalErrorSuffix(payload, status) {
    var err = payload && payload.error ? payload.error : payload;
    var code = status || (err && err.code) || "";
    var detail = "";
    if (err && err.message) detail = String(err.message);
    else if (err && err.status) detail = String(err.status);
    detail = redactSecrets(detail).replace(/\s+/g, " ").trim();
    var suffix = code ? ("HTTP " + code) : "";
    if (detail) suffix = suffix ? (suffix + "：" + detail) : detail;
    suffix = redactSecrets(suffix);
    if (!suffix) return "";
    if (suffix.length > 120) suffix = suffix.slice(0, 117) + "...";
    return "（" + suffix + "）";
  }

  function withTechnicalSuffix(friendly, payload, status) {
    return String(friendly || "") + technicalErrorSuffix(payload, status);
  }

  function explainApiError(payload, status) {
    var err = payload && payload.error ? payload.error : payload;
    var message = "";
    var code = status || (err && err.code) || "";
    var statusText = (err && (err.status || err.message)) || "";
    if (err && err.message) message = String(err.message);
    var blob = redactSecrets(String(code) + " " + statusText + " " + message).toLowerCase();

    if (!navigatorOnline()) return withTechnicalSuffix("目前沒有網路連線，請檢查手機網路後再試。", payload, status);
    if (/api[_ ]?key|invalid.*key|permission denied|unauthenticated|401|403/.test(blob) && /key|auth|permission|credential/.test(blob)) {
      return withTechnicalSuffix("API Key 無效或沒有權限。請到 Google AI Studio 重新建立金鑰後再貼上。", payload, status);
    }
    if (/quota|resource exhausted|429|rate/.test(blob)) {
      return withTechnicalSuffix("Gemini 額度已用完或請求太頻繁。請稍後再試，或改用其他模型。", payload, status);
    }
    if (/not found|404|is not found|not supported/.test(blob)) {
      return withTechnicalSuffix("找不到這個模型名稱。請改選清單中的模型，或改用自訂模型名稱。", payload, status);
    }
    if (/schema|mime|invalid argument|400/.test(blob)) {
      return withTechnicalSuffix("模型拒絕了這次請求格式。可改用其他模型，或稍後再試。", payload, status);
    }
    if (message) return withTechnicalSuffix("Gemini 連線失敗：" + redactSecrets(message), payload, status);
    if (status) return withTechnicalSuffix("Gemini 連線失敗。", payload, status);
    return "Gemini 連線失敗，請稍後再試。";
  }

  function navigatorOnline() {
    try {
      if (typeof navigator !== "undefined" && navigator && navigator.onLine === false) return false;
    } catch (err) {}
    return true;
  }

  function buildUserPrompt(query, retrieval) {
    var lines = [];
    lines.push("使用者描述：");
    lines.push(String(query || "").trim());
    lines.push("");
    lines.push("篩選條件：");
    lines.push("- 排除百花齊放區：" + (retrieval.excludeBaihua ? "是" : "否"));
    lines.push("- 自動納入脊骨／筋骨正位候選：" + (retrieval.includeSpine === false ? "否" : "是"));
    lines.push("- 自動納入破局陣法候選：" + (retrieval.includePoju === false ? "否" : "是"));
    lines.push("- 候選筆數：" + retrieval.candidates.length);
    lines.push("- 抽出關鍵字：" + (retrieval.keywords || []).map(function (kw) { return kw.term || kw; }).join("、"));
    lines.push("");
    if (retrieval.nameMatches && retrieval.nameMatches.length) {
      lines.push("品名直接命中：");
      retrieval.nameMatches.slice(0, 20).forEach(function (item) {
        lines.push("- id=" + item.id + " | 品名=" + item.name + " | 分區=" + item.zone + " | 分類=" + (item.time || item.category || ""));
      });
      lines.push("");
    }
    lines.push("候選商品清單（只能從這裡挑選，禁止發明品名）：");
    retrieval.candidates.forEach(function (item, idx) {
      lines.push(
        (idx + 1) + ". id=" + item.id +
        " | 品名=" + item.name +
        " | 分區=" + item.zone +
        " | 分類/time=" + (item.time || item.category || "") +
        (item.matchReason ? (" | 納入原因=" + item.matchReason) : "") +
        " | 說明=" + (item.desc || "（無）")
      );
    });
    return lines.join("\n");
  }

  return {
    DEFAULT_MODEL: DEFAULT_MODEL,
    DEFAULT_THINKING_LEVEL: DEFAULT_THINKING_LEVEL,
    RESPONSE_SCHEMA: RESPONSE_SCHEMA,
    endpointUrl: endpointUrl,
    apiHeaders: apiHeaders,
    migrateSavedModel: migrateSavedModel,
    isCuratedModel: isCuratedModel,
    resolveSavedPickerModel: resolveSavedPickerModel,
    usesThinkingLevel: usesThinkingLevel,
    normalizeThinkingLevel: normalizeThinkingLevel,
    buildGenerateBody: buildGenerateBody,
    askGemini: askGemini,
    buildTestConnectionBody: buildTestConnectionBody,
    extractTextFromApiResponse: extractTextFromApiResponse,
    stripJsonFences: stripJsonFences,
    parseModelJson: parseModelJson,
    matchRecommendations: matchRecommendations,
    parseAndValidate: parseAndValidate,
    explainApiError: explainApiError,
    buildUserPrompt: buildUserPrompt
  };
});
