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

  function endpointUrl(model, apiKey) {
    return "https://generativelanguage.googleapis.com/v1beta/models/" +
      encodeURIComponent(model) +
      ":generateContent?key=" +
      encodeURIComponent(apiKey);
  }

  function buildGenerateBody(options) {
    options = options || {};
    var body = {
      contents: [
        {
          role: "user",
          parts: [{ text: String(options.userText || "") }]
        }
      ],
      generationConfig: {
        temperature: typeof options.temperature === "number" ? options.temperature : 0.3,
        responseMimeType: "application/json",
        responseSchema: RESPONSE_SCHEMA
      }
    };
    if (options.systemPrompt) {
      body.systemInstruction = {
        parts: [{ text: String(options.systemPrompt) }]
      };
    }
    if (options.maxOutputTokens) {
      body.generationConfig.maxOutputTokens = options.maxOutputTokens;
    }
    return body;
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

  function explainApiError(payload, status) {
    var err = payload && payload.error ? payload.error : payload;
    var message = "";
    var code = status || (err && err.code) || "";
    var statusText = (err && (err.status || err.message)) || "";
    if (err && err.message) message = String(err.message);
    var blob = (String(code) + " " + statusText + " " + message).toLowerCase();

    if (!navigatorOnline()) return "目前沒有網路連線，請檢查手機網路後再試。";
    if (/api[_ ]?key|invalid.*key|permission denied|unauthenticated|401|403/.test(blob) && /key|auth|permission|credential/.test(blob)) {
      return "API Key 無效或沒有權限。請到 Google AI Studio 重新建立金鑰後再貼上。";
    }
    if (/quota|resource exhausted|429|rate/.test(blob)) {
      return "Gemini 額度已用完或請求太頻繁。請稍後再試，或改用其他模型。";
    }
    if (/not found|404|is not found|not supported/.test(blob)) {
      return "找不到這個模型名稱。請改選清單中的模型，或確認自訂模型名稱是否正確。";
    }
    if (/schema|mime|invalid argument|400/.test(blob)) {
      return "模型拒絕了這次請求格式。可改用其他模型，或稍後再試。";
    }
    if (message) return "Gemini 連線失敗：" + message;
    if (status) return "Gemini 連線失敗（HTTP " + status + "）。";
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
        " | 說明=" + (item.desc || "（無）")
      );
    });
    return lines.join("\n");
  }

  return {
    RESPONSE_SCHEMA: RESPONSE_SCHEMA,
    endpointUrl: endpointUrl,
    buildGenerateBody: buildGenerateBody,
    extractTextFromApiResponse: extractTextFromApiResponse,
    stripJsonFences: stripJsonFences,
    parseModelJson: parseModelJson,
    matchRecommendations: matchRecommendations,
    parseAndValidate: parseAndValidate,
    explainApiError: explainApiError,
    buildUserPrompt: buildUserPrompt
  };
});
