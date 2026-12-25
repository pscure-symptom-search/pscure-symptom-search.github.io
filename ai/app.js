(function () {
  var STORAGE = {
    apiKey: "pscure-ai.apiKey",
    model: "pscure-ai.model",
    customModel: "pscure-ai.customModel",
    detectedModels: "pscure-ai.detectedModels",
    temperature: "pscure-ai.temperature",
    thinkingLevel: "pscure-ai.thinkingLevel",
    excludeBaihua: "pscure-ai.excludeBaihua",
    includeSpine: "pscure-ai.includeSpine",
    includePoju: "pscure-ai.includePoju",
    poolSize: "pscure-ai.poolSize",
    prompts: "pscure-ai.prompts",
    lastQuery: "pscure-ai.lastQuery"
  };

  var DEFAULT_PROMPT_NAME = "預設提示詞";
  var DEFAULT_PROMPT = [
    "你是「屏山 AI 選品（個人版）」的選品助理。使用者會提供症狀描述、個案筆記或關鍵字，以及一份從公開商品目錄快速篩選出的候選清單。",
    "",
    "請嚴格遵守：",
    "1. 先分析使用者的症狀、病程、部位、伴隨表現與可能需求，再從候選清單挑選最適合的商品。",
    "2. 只能從候選清單中挑選，必須使用清單裡的原始 id 與品名；嚴禁發明、改寫、合併或臆造任何商品名稱。",
    "3. 挑選 5 到 10 項；若真正相關的不足 5 項，就少選，不要用無關商品湊數。",
    "4. 依相關性由高到低排序，priority 從 1 開始，數字越小越優先。",
    "5. 若同一主題同時有一般版本與「華佗」版本（品名含「華佗」），除非使用者明確要求華佗、雲端華佗或華佗校正，否則優先選擇非華佗版本。",
    "6. 每項用 1 到 2 句繁體中文說明推薦理由，理由要對準使用者描述，不要空泛套話。",
    "7. summary 用 1 到 3 句繁體中文總結整體判斷與選品思路。",
    "8. 只輸出 JSON 物件，不要 Markdown、不要額外說明。格式為：",
    '{"summary":"...","recommendations":[{"id":123,"name":"品名","reason":"理由","priority":1}]}',
    "9. 本結果僅供個人查找參考，不能取代專業醫療診斷或治療建議。"
  ].join("\n");

  var state = {
    catalog: null,
    retrieval: null,
    aiResult: null,
    tab: "ai",
    busy: false,
    promptStore: null
  };

  var els = {
    pill: document.getElementById("status-pill"),
    query: document.getElementById("query"),
    clearQuery: document.getElementById("clear-query"),
    excludeBaihua: document.getElementById("exclude-baihua"),
    includeSpine: document.getElementById("include-spine"),
    includePoju: document.getElementById("include-poju"),
    poolSize: document.getElementById("pool-size"),
    runAi: document.getElementById("run-ai"),
    runLocal: document.getElementById("run-local"),
    presetSelect: document.getElementById("preset-select"),
    savePreset: document.getElementById("save-preset"),
    deletePreset: document.getElementById("delete-preset"),
    resetPrompt: document.getElementById("reset-prompt"),
    presetNameRow: document.getElementById("preset-name-row"),
    presetName: document.getElementById("preset-name"),
    confirmPreset: document.getElementById("confirm-preset"),
    systemPrompt: document.getElementById("system-prompt"),
    apiKey: document.getElementById("api-key"),
    toggleKey: document.getElementById("toggle-key"),
    modelSelect: document.getElementById("model-select"),
    customModel: document.getElementById("custom-model"),
    thinkingLevel: document.getElementById("thinking-level"),
    thinkingControls: document.getElementById("thinking-controls"),
    temperature: document.getElementById("temperature"),
    temperatureControls: document.getElementById("temperature-controls"),
    tempValue: document.getElementById("temp-value"),
    tempChips: document.getElementById("temp-chips"),
    testConnection: document.getElementById("test-connection"),
    detectModels: document.getElementById("detect-models"),
    testFeedback: document.getElementById("test-feedback"),
    settingsDrawer: document.getElementById("settings-drawer"),
    statusLine: document.getElementById("status-line"),
    resultTools: document.getElementById("result-tools"),
    copyAll: document.getElementById("copy-all"),
    resultTabs: document.getElementById("result-tabs"),
    results: document.getElementById("results"),
    footerUpdated: document.getElementById("footer-updated"),
    toast: document.getElementById("toast")
  };

  function loadJson(key, fallback) {
    try {
      var raw = localStorage.getItem(key);
      return raw ? JSON.parse(raw) : fallback;
    } catch (err) {
      return fallback;
    }
  }

  function saveJson(key, value) {
    localStorage.setItem(key, JSON.stringify(value));
  }

  function uid() {
    return "p" + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
  }

  function defaultPromptStore() {
    var id = "default";
    return {
      activeId: id,
      presets: [{ id: id, name: DEFAULT_PROMPT_NAME, text: DEFAULT_PROMPT }]
    };
  }

  function isEmptyPrompt(text) {
    return !String(text == null ? "" : text).trim();
  }

  function loadPromptStore() {
    var store = loadJson(STORAGE.prompts, null);
    if (!store || !Array.isArray(store.presets) || !store.presets.length) return defaultPromptStore();
    var hasDefault = store.presets.some(function (item) { return item.id === "default"; });
    if (!hasDefault) {
      store.presets.unshift({ id: "default", name: DEFAULT_PROMPT_NAME, text: DEFAULT_PROMPT });
    }
    store.presets.forEach(function (item) {
      if (item.id === "default" && !item.name) item.name = DEFAULT_PROMPT_NAME;
      if (isEmptyPrompt(item.text)) item.text = DEFAULT_PROMPT;
    });
    if (!store.presets.some(function (item) { return item.id === store.activeId; })) {
      store.activeId = store.presets[0].id;
    }
    return store;
  }

  function forkDefaultIfNeeded() {
    if (state.promptStore.activeId !== "default") return;
    var working = null;
    for (var i = 0; i < state.promptStore.presets.length; i++) {
      if (state.promptStore.presets[i].id === "working") working = state.promptStore.presets[i];
    }
    if (!working) {
      working = { id: "working", name: "自訂提示詞", text: els.systemPrompt.value };
      state.promptStore.presets.push(working);
    }
    working.text = els.systemPrompt.value;
    state.promptStore.activeId = "working";
    renderPresetSelect();
  }

  function activePreset() {
    var store = state.promptStore;
    for (var i = 0; i < store.presets.length; i++) {
      if (store.presets[i].id === store.activeId) return store.presets[i];
    }
    return store.presets[0];
  }

  function persistPrompts() {
    saveJson(STORAGE.prompts, state.promptStore);
  }

  function renderPresetSelect() {
    els.presetSelect.innerHTML = state.promptStore.presets.map(function (preset) {
      return '<option value="' + escapeHtml(preset.id) + '"' +
        (preset.id === state.promptStore.activeId ? " selected" : "") + ">" +
        escapeHtml(preset.name) + "</option>";
    }).join("");
  }

  function escapeHtml(str) {
    return String(str == null ? "" : str)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function isHttpUrl(value) {
    var text = String(value || "").trim();
    if (!/^https?:\/\//i.test(text)) return false;
    try {
      var parsed = new URL(text);
      return parsed.protocol === "http:" || parsed.protocol === "https:";
    } catch (err) {
      return false;
    }
  }

  function showToast(message) {
    els.toast.textContent = message;
    els.toast.classList.add("show");
    clearTimeout(showToast._t);
    showToast._t = setTimeout(function () {
      els.toast.classList.remove("show");
    }, 1800);
  }

  function copyText(text) {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      return navigator.clipboard.writeText(text);
    }
    return new Promise(function (resolve, reject) {
      var area = document.createElement("textarea");
      area.value = text;
      area.setAttribute("readonly", "");
      area.style.position = "fixed";
      area.style.left = "-9999px";
      document.body.appendChild(area);
      area.select();
      try {
        document.execCommand("copy");
        resolve();
      } catch (err) {
        reject(err);
      } finally {
        document.body.removeChild(area);
      }
    });
  }

  function geminiApi() {
    return window.PscureAiGemini;
  }

  function defaultModel() {
    return geminiApi().DEFAULT_MODEL || "gemini-3.8-flash";
  }

  function defaultThinkingLevel() {
    return geminiApi().DEFAULT_THINKING_LEVEL || "low";
  }

  function currentThinkingLevel() {
    var Gemini = geminiApi();
    if (Gemini.normalizeThinkingLevel) return Gemini.normalizeThinkingLevel(els.thinkingLevel && els.thinkingLevel.value);
    var value = String((els.thinkingLevel && els.thinkingLevel.value) || "").trim().toLowerCase();
    return value === "medium" || value === "high" ? value : defaultThinkingLevel();
  }

  function currentModel() {
    var selected = els.modelSelect.value;
    if (selected === "custom") return (els.customModel.value || "").trim();
    return selected;
  }

  function syncGenerationControlsUi() {
    var Gemini = geminiApi();
    var useThinking = !!(Gemini && Gemini.usesThinkingLevel && Gemini.usesThinkingLevel(currentModel()));
    if (els.thinkingControls) {
      if (useThinking) els.thinkingControls.classList.remove("hidden");
      else els.thinkingControls.classList.add("hidden");
    }
    if (els.temperatureControls) {
      if (useThinking) els.temperatureControls.classList.add("hidden");
      else els.temperatureControls.classList.remove("hidden");
    }
  }

  function knownModelValues() {
    var values = Object.create(null);
    Array.prototype.forEach.call(els.modelSelect.options, function (opt) {
      values[opt.value] = true;
    });
    return values;
  }

  function populateDetectedModels(ids, selected) {
    var previous = els.modelSelect.querySelector('optgroup[label="此金鑰可用模型"]');
    if (previous) previous.parentNode.removeChild(previous);
    ids = ids || [];
    if (ids.length) {
      var group = document.createElement("optgroup");
      group.label = "此金鑰可用模型";
      ids.forEach(function (id) {
        var option = document.createElement("option");
        option.value = id;
        option.textContent = id;
        group.appendChild(option);
      });
      var customOption = els.modelSelect.querySelector('option[value="custom"]');
      els.modelSelect.insertBefore(group, customOption);
    }
    if (selected && knownModelValues()[selected]) {
      els.modelSelect.value = selected;
    }
    els.customModel.classList.toggle("hidden", els.modelSelect.value !== "custom");
    syncGenerationControlsUi();
  }

  function restoreModelSelection(savedModel, savedCustom) {
    var Gemini = geminiApi();
    var model = Gemini.migrateSavedModel(savedModel || defaultModel()) || defaultModel();
    var custom = Gemini.migrateSavedModel(savedCustom || "");
    els.customModel.value = custom;
    var detected = loadJson(STORAGE.detectedModels, []);
    if (!Array.isArray(detected)) detected = [];
    populateDetectedModels(detected, model);
    if (model === "custom" || !knownModelValues()[model]) {
      if (model && model !== "custom" && !knownModelValues()[model]) {
        els.customModel.value = custom || model;
        els.modelSelect.value = "custom";
      } else {
        els.modelSelect.value = knownModelValues()[model] ? model : defaultModel();
      }
    } else {
      els.modelSelect.value = model;
    }
    els.customModel.classList.toggle("hidden", els.modelSelect.value !== "custom");
    if (savedModel && model !== savedModel) localStorage.setItem(STORAGE.model, els.modelSelect.value);
    if (savedCustom && custom !== savedCustom) localStorage.setItem(STORAGE.customModel, custom);
    syncGenerationControlsUi();
  }

  function currentTemperature() {
    var value = Number(els.temperature.value);
    return isFinite(value) ? value : 1.0;
  }

  function updateTempUi() {
    var value = currentTemperature().toFixed(1);
    els.tempValue.textContent = value;
    Array.prototype.forEach.call(els.tempChips.querySelectorAll(".chip"), function (btn) {
      btn.classList.toggle("active", btn.getAttribute("data-temp") === value);
    });
  }

  function updateStatusPill() {
    var keyReady = !!(els.apiKey.value || "").trim();
    var count = state.catalog ? state.catalog.count : 0;
    els.pill.classList.toggle("ready", keyReady && !!state.catalog);
    els.pill.classList.toggle("missing", !keyReady);
    els.pill.innerHTML = (keyReady ? "API Key 已設定" : "API Key 未設定") +
      "<br>" + (state.catalog ? ("已載入 " + count + " 項商品") : "商品載入中…");
  }

  function setBusy(busy) {
    state.busy = busy;
    els.runAi.disabled = busy;
    els.runLocal.disabled = busy;
    els.testConnection.disabled = busy;
    els.detectModels.disabled = busy;
  }

  function currentOptions() {
    return {
      excludeBaihua: !!els.excludeBaihua.checked,
      includeSpine: !!els.includeSpine.checked,
      includePoju: !!els.includePoju.checked,
      limit: Number(els.poolSize.value) || 100
    };
  }

  function persistSettings() {
    localStorage.setItem(STORAGE.apiKey, els.apiKey.value || "");
    localStorage.setItem(STORAGE.model, geminiApi().migrateSavedModel(els.modelSelect.value) || defaultModel());
    localStorage.setItem(STORAGE.customModel, geminiApi().migrateSavedModel(els.customModel.value || ""));
    localStorage.setItem(STORAGE.temperature, String(currentTemperature()));
    localStorage.setItem(STORAGE.thinkingLevel, currentThinkingLevel());
    localStorage.setItem(STORAGE.excludeBaihua, els.excludeBaihua.checked ? "1" : "0");
    localStorage.setItem(STORAGE.includeSpine, els.includeSpine.checked ? "1" : "0");
    localStorage.setItem(STORAGE.includePoju, els.includePoju.checked ? "1" : "0");
    localStorage.setItem(STORAGE.poolSize, els.poolSize.value);
    localStorage.setItem(STORAGE.lastQuery, els.query.value || "");
  }

  function restoreSettings() {
    els.apiKey.value = localStorage.getItem(STORAGE.apiKey) || "";
    restoreModelSelection(localStorage.getItem(STORAGE.model), localStorage.getItem(STORAGE.customModel));
    var temp = localStorage.getItem(STORAGE.temperature);
    els.temperature.value = temp == null ? "0.3" : temp;
    var thinking = localStorage.getItem(STORAGE.thinkingLevel);
    els.thinkingLevel.value = geminiApi().normalizeThinkingLevel
      ? geminiApi().normalizeThinkingLevel(thinking || defaultThinkingLevel())
      : (thinking || defaultThinkingLevel());
    var exclude = localStorage.getItem(STORAGE.excludeBaihua);
    els.excludeBaihua.checked = exclude == null ? true : exclude === "1";
    var includeSpine = localStorage.getItem(STORAGE.includeSpine);
    els.includeSpine.checked = includeSpine == null ? true : includeSpine === "1";
    var includePoju = localStorage.getItem(STORAGE.includePoju);
    els.includePoju.checked = includePoju == null ? true : includePoju === "1";
    els.poolSize.value = localStorage.getItem(STORAGE.poolSize) || "100";
    els.query.value = localStorage.getItem(STORAGE.lastQuery) || "";
    updateTempUi();
    syncGenerationControlsUi();
  }

  function retrieveNow() {
    var query = (els.query.value || "").trim();
    if (!query) {
      els.statusLine.textContent = "請先輸入症狀、個案筆記或關鍵字。";
      return null;
    }
    if (!state.catalog) {
      els.statusLine.textContent = "商品資料尚未載入完成。";
      return null;
    }
    persistSettings();
    var retrieval = window.PscureAiRetrieve.retrieveCandidates(state.catalog, query, currentOptions());
    state.retrieval = retrieval;
    return retrieval;
  }

  function productCard(item, index, options) {
    options = options || {};
    var product = item.product || item;
    var name = product.title || product.name || item.name;
    var zone = product.zone || item.zone || "";
    var category = product.category || item.category || item.time || "";
    var desc = product.desc || item.fullDesc || item.desc || "";
    var zoneClass = zone === "百花齊放區" ? "badge zone-b" : "badge";
    var reason = options.reason ? '<p class="reason">' + escapeHtml(options.reason) + "</p>" : "";
    var rank = options.rank ? '<span class="rank">' + options.rank + "</span>" : "";
    var nameHit = item.nameHit ? '<span class="badge name-hit">品名直接命中</span>' : "";
    var injectClass = item.matchReason && item.matchReason.indexOf("破局") !== -1 ? "badge inject-poju" : "badge inject-spine";
    var injectBadge = item.matchReason ? '<span class="' + injectClass + '">' + escapeHtml(item.matchReason) + "</span>" : "";
    var canExpand = desc.length > 72 || desc.indexOf("\n") !== -1;
    var productUrl = (product && product.url) || (item && item.url) || "";
    var productLink = isHttpUrl(productUrl)
      ? '<a class="link-btn" href="' + escapeHtml(productUrl) + '" target="_blank" rel="noopener noreferrer">開啟商品頁</a>'
      : "";
    return (
      '<article class="card" data-id="' + escapeHtml(product.id || item.id) + '">' +
        '<div class="pid">編號 ' + escapeHtml(product.id || item.id) + "</div>" +
        "<h2>" + rank + "<span>" + escapeHtml(name) + "</span></h2>" +
        '<div class="badges">' +
          '<span class="' + zoneClass + '">' + escapeHtml(zone) + "</span>" +
          (category ? '<span class="badge">' + escapeHtml(category) + "</span>" : "") +
          nameHit +
          injectBadge +
        "</div>" +
        reason +
        '<p class="desc' + (canExpand ? " collapsed" : "") + '">' + escapeHtml(desc || "（此商品尚無公開說明）") + "</p>" +
        '<div class="card-actions">' +
          (canExpand ? '<button class="ghost-btn toggle-desc" type="button">展開說明</button>' : "") +
          '<button class="copy-btn" type="button" data-copy="' + escapeHtml(name) + '">複製商品名</button>' +
          productLink +
        "</div>" +
      "</article>"
    );
  }

  function renderLocalList(retrieval) {
    if (!retrieval || !retrieval.candidates.length) {
      return '<div class="empty">快速篩選沒有找到候選商品，可改用較短的症狀關鍵字，或關閉「排除百花齊放區」。</div>';
    }
    var keywordText = (retrieval.keywords || []).map(function (kw) { return kw.term; }).join("、");
    var html = '<p class="status-line">抽出關鍵字：' + escapeHtml(keywordText || "（無）") +
      "　候選 " + retrieval.candidates.length + " 筆" +
      (retrieval.nameMatchCount ? "　品名直接命中 " + retrieval.nameMatchCount + " 筆" : "") +
      "</p>";
    html += retrieval.candidates.map(function (item, idx) {
      return productCard(item, idx, {});
    }).join("");
    return html;
  }

  function renderAiResults() {
    var result = state.aiResult;
    var retrieval = state.retrieval;
    if (!result) {
      els.results.innerHTML = renderLocalList(retrieval);
      return;
    }
    var html = "";
    if (result.summary) {
      html += '<section class="summary-card"><h2>AI 總結分析</h2><p>' + escapeHtml(result.summary) + "</p></section>";
    }
    if (result.discarded && result.discarded.length) {
      html += '<p class="status-line">已略過 ' + result.discarded.length + " 筆不在商品目錄或候選清單中的項目。</p>";
    }
    if (!result.recommendations.length) {
      html += '<div class="empty">AI 沒有回傳可對應到商品目錄的推薦。可改看快速篩選候選清單。</div>';
    } else {
      html += result.recommendations.map(function (rec, idx) {
        return productCard(rec.product, idx, { rank: idx + 1, reason: rec.reason });
      }).join("");
    }
    els.results.innerHTML = html;
  }

  function renderResults() {
    var hasRetrieval = !!(state.retrieval && state.retrieval.candidates);
    els.resultTabs.classList.toggle("hidden", !hasRetrieval);
    var showCopy = !!(state.aiResult && state.aiResult.recommendations && state.aiResult.recommendations.length);
    els.resultTools.classList.toggle("hidden", !showCopy);
    Array.prototype.forEach.call(els.resultTabs.querySelectorAll(".tab"), function (btn) {
      btn.classList.toggle("active", btn.getAttribute("data-tab") === state.tab);
    });
    if (!hasRetrieval) {
      els.results.innerHTML = "";
      return;
    }
    if (state.tab === "local" || !state.aiResult) {
      els.results.innerHTML = renderLocalList(state.retrieval);
    } else {
      renderAiResults();
    }
  }

  function runLocal() {
    var retrieval = retrieveNow();
    if (!retrieval) return;
    state.aiResult = null;
    state.tab = "local";
    els.statusLine.textContent = "快速篩選完成，共 " + retrieval.candidates.length + " 筆候選。這次沒有呼叫 Gemini。";
    renderResults();
  }

  function geminiFetch(model, apiKey, body) {
    var Gemini = geminiApi();
    return fetch(Gemini.endpointUrl(model), {
      method: "POST",
      headers: Gemini.apiHeaders(apiKey, { "Content-Type": "application/json" }),
      body: JSON.stringify(body)
    }).then(function (res) {
      return res.json().catch(function () { return {}; }).then(function (payload) {
        return { ok: res.ok, status: res.status, payload: payload };
      });
    });
  }

  function modelsFetch(apiKey) {
    var Gemini = geminiApi();
    return fetch(Gemini.modelsListUrl(), {
      method: "GET",
      headers: Gemini.apiHeaders(apiKey)
    }).then(function (res) {
      return res.json().catch(function () { return {}; }).then(function (payload) {
        return { ok: res.ok, status: res.status, payload: payload };
      });
    });
  }

  function runAi() {
    var retrieval = retrieveNow();
    if (!retrieval) return;
    var apiKey = (els.apiKey.value || "").trim();
    var model = currentModel();
    if (!apiKey) {
      els.settingsDrawer.open = true;
      els.statusLine.textContent = "請先在「API 與模型設定」貼上 Gemini API Key。";
      showToast("尚未設定 API Key");
      return;
    }
    if (!model) {
      els.settingsDrawer.open = true;
      els.statusLine.textContent = "請選擇模型，或填寫自訂模型名稱。";
      return;
    }
    if (!retrieval.candidates.length) {
      state.aiResult = null;
      state.tab = "local";
      els.statusLine.textContent = "快速篩選沒有候選商品，因此沒有呼叫 Gemini。";
      renderResults();
      return;
    }

    setBusy(true);
    els.statusLine.textContent = "已完成快速篩選，正在請 Gemini 從 " + retrieval.candidates.length + " 筆候選中選品…";
    var body = window.PscureAiGemini.buildGenerateBody({
      model: model,
      systemPrompt: els.systemPrompt.value || DEFAULT_PROMPT,
      userText: window.PscureAiGemini.buildUserPrompt(els.query.value, retrieval),
      temperature: currentTemperature(),
      thinkingLevel: currentThinkingLevel()
    });

    geminiFetch(model, apiKey, body).then(function (res) {
      if (!res.ok) {
        throw new Error(window.PscureAiGemini.explainApiError(res.payload, res.status));
      }
      var parsed = window.PscureAiGemini.parseAndValidate(res.payload, state.catalog, retrieval.candidates);
      if (!parsed.ok) throw new Error(parsed.parseError || "無法解析模型回覆");
      state.aiResult = parsed;
      state.tab = "ai";
      els.statusLine.textContent = "AI 選品完成，共推薦 " + parsed.recommendations.length + " 項。";
      renderResults();
    }).catch(function (err) {
      state.tab = "local";
      els.statusLine.textContent = err.message || "AI 選品失敗，已保留快速篩選候選清單。";
      renderResults();
    }).then(function () {
      setBusy(false);
    });
  }

  function testConnection() {
    var apiKey = (els.apiKey.value || "").trim();
    var model = currentModel();
    els.testFeedback.className = "feedback show";
    if (!apiKey) {
      els.testFeedback.classList.add("err");
      els.testFeedback.textContent = "請先貼上 Gemini API Key。";
      return;
    }
    if (!model) {
      els.testFeedback.classList.add("err");
      els.testFeedback.textContent = "請選擇模型，或填寫自訂模型名稱。";
      return;
    }
    persistSettings();
    els.testFeedback.className = "feedback show";
    els.testFeedback.textContent = "正在測試連線…";
    setBusy(true);
    var body = window.PscureAiGemini.buildTestConnectionBody(model, currentThinkingLevel());
    geminiFetch(model, apiKey, body).then(function (res) {
      if (!res.ok) {
        var message = window.PscureAiGemini.explainApiError(res.payload, res.status);
        els.testFeedback.className = "feedback show err";
        if (res.status === 404) {
          els.testFeedback.textContent = message + " 正在自動偵測此金鑰可用模型…";
          return detectAvailableModels({ from404: true, prefix: message });
        }
        els.testFeedback.textContent = message;
        return;
      }
      var text = window.PscureAiGemini.extractTextFromApiResponse(res.payload) || "OK";
      els.testFeedback.className = "feedback show ok";
      els.testFeedback.textContent = "連線成功。模型「" + model + "」已回應：" + text.slice(0, 40);
    }).catch(function () {
      els.testFeedback.className = "feedback show err";
      els.testFeedback.textContent = "連線失敗，請檢查網路後再試。";
    }).then(function () {
      setBusy(false);
    });
  }

  function detectAvailableModels(options) {
    options = options || {};
    var apiKey = (els.apiKey.value || "").trim();
    els.testFeedback.className = "feedback show";
    if (!apiKey) {
      els.testFeedback.classList.add("err");
      els.testFeedback.textContent = "請先貼上 Gemini API Key，再偵測可用模型。";
      return Promise.resolve();
    }
    persistSettings();
    if (!options.from404) {
      els.testFeedback.className = "feedback show";
      els.testFeedback.textContent = "正在偵測此金鑰可用模型…";
      setBusy(true);
    }
    return modelsFetch(apiKey).then(function (res) {
      if (!res.ok) {
        els.testFeedback.className = "feedback show err";
        var fail = window.PscureAiGemini.explainApiError(res.payload, res.status);
        els.testFeedback.textContent = options.prefix ? (options.prefix + " " + fail) : fail;
        return;
      }
      var ids = window.PscureAiGemini.filterGenerateContentModels(res.payload);
      saveJson(STORAGE.detectedModels, ids);
      populateDetectedModels(ids, currentModel() || els.modelSelect.value);
      els.testFeedback.className = "feedback show " + (ids.length ? "ok" : "err");
      var summary = ids.length
        ? ("已偵測到 " + ids.length + " 個可用文字模型，已加入模型清單。")
        : "這組金鑰沒有偵測到可用的文字生成模型。";
      if (options.from404) {
        els.testFeedback.className = "feedback show err";
        els.testFeedback.textContent = (options.prefix || "找不到這個模型名稱。") +
          " 請按「偵測可用模型」或改選清單中的模型。" +
          (ids.length ? (" " + summary) : "");
      } else {
        els.testFeedback.textContent = summary;
      }
    }).catch(function () {
      els.testFeedback.className = "feedback show err";
      els.testFeedback.textContent = (options.prefix ? options.prefix + " " : "") + "偵測可用模型失敗，請檢查網路後再試。";
    }).then(function () {
      if (!options.from404) setBusy(false);
    });
  }

  function bindEvents() {
    els.clearQuery.addEventListener("click", function () {
      els.query.value = "";
      persistSettings();
      state.retrieval = null;
      state.aiResult = null;
      state.tab = "ai";
      els.statusLine.textContent = "請輸入症狀描述後，先用快速篩選查看候選，或直接請 AI 選品。";
      renderResults();
      els.query.focus();
    });
    els.query.addEventListener("input", persistSettings);
    els.excludeBaihua.addEventListener("change", persistSettings);
    els.includeSpine.addEventListener("change", persistSettings);
    els.includePoju.addEventListener("change", persistSettings);
    els.poolSize.addEventListener("change", persistSettings);
    els.runLocal.addEventListener("click", runLocal);
    els.runAi.addEventListener("click", runAi);

    els.presetSelect.addEventListener("change", function () {
      if (state.promptStore.activeId !== "default") {
        activePreset().text = els.systemPrompt.value;
      }
      state.promptStore.activeId = els.presetSelect.value;
      persistPrompts();
      els.systemPrompt.value = activePreset().text || DEFAULT_PROMPT;
    });
    els.systemPrompt.addEventListener("input", function () {
      forkDefaultIfNeeded();
      activePreset().text = els.systemPrompt.value;
      persistPrompts();
    });
    els.savePreset.addEventListener("click", function () {
      els.presetNameRow.classList.remove("hidden");
      els.presetName.value = "";
      els.presetName.focus();
    });
    els.confirmPreset.addEventListener("click", function () {
      var name = (els.presetName.value || "").trim() || ("範本 " + (state.promptStore.presets.length + 1));
      var preset = { id: uid(), name: name, text: els.systemPrompt.value || DEFAULT_PROMPT };
      state.promptStore.presets.push(preset);
      state.promptStore.activeId = preset.id;
      persistPrompts();
      renderPresetSelect();
      els.presetNameRow.classList.add("hidden");
      showToast("已另存範本：" + name);
    });
    els.deletePreset.addEventListener("click", function () {
      if (state.promptStore.presets.length <= 1) {
        activePreset().text = DEFAULT_PROMPT;
        activePreset().name = DEFAULT_PROMPT_NAME;
        els.systemPrompt.value = DEFAULT_PROMPT;
        persistPrompts();
        renderPresetSelect();
        showToast("已重設為預設提示詞");
        return;
      }
      var current = state.promptStore.activeId;
      state.promptStore.presets = state.promptStore.presets.filter(function (item) { return item.id !== current; });
      state.promptStore.activeId = state.promptStore.presets[0].id;
      persistPrompts();
      renderPresetSelect();
      els.systemPrompt.value = activePreset().text;
      showToast("已刪除範本");
    });
    els.resetPrompt.addEventListener("click", function () {
      state.promptStore.activeId = "default";
      var preset = activePreset();
      preset.text = DEFAULT_PROMPT;
      preset.name = DEFAULT_PROMPT_NAME;
      els.systemPrompt.value = DEFAULT_PROMPT;
      persistPrompts();
      renderPresetSelect();
      showToast("已重設為預設提示詞");
    });

    els.toggleKey.addEventListener("click", function () {
      var hidden = els.apiKey.type === "password";
      els.apiKey.type = hidden ? "text" : "password";
      els.toggleKey.textContent = hidden ? "隱藏" : "顯示";
    });
    els.apiKey.addEventListener("input", function () {
      persistSettings();
      updateStatusPill();
    });
    els.modelSelect.addEventListener("change", function () {
      els.customModel.classList.toggle("hidden", els.modelSelect.value !== "custom");
      persistSettings();
      syncGenerationControlsUi();
    });
    els.customModel.addEventListener("input", function () {
      persistSettings();
      syncGenerationControlsUi();
    });
    els.thinkingLevel.addEventListener("change", persistSettings);
    els.temperature.addEventListener("input", function () {
      updateTempUi();
      persistSettings();
    });
    els.tempChips.addEventListener("click", function (ev) {
      var btn = ev.target.closest("[data-temp]");
      if (!btn) return;
      els.temperature.value = btn.getAttribute("data-temp");
      updateTempUi();
      persistSettings();
    });
    els.testConnection.addEventListener("click", testConnection);
    els.detectModels.addEventListener("click", function () {
      detectAvailableModels();
    });

    els.resultTabs.addEventListener("click", function (ev) {
      var btn = ev.target.closest("[data-tab]");
      if (!btn) return;
      state.tab = btn.getAttribute("data-tab");
      renderResults();
    });
    els.copyAll.addEventListener("click", function () {
      var names = ((state.aiResult && state.aiResult.recommendations) || []).map(function (rec) { return rec.name; });
      if (!names.length) return;
      copyText(names.join("\n")).then(function () {
        showToast("已複製全部推薦品名");
      }).catch(function () {
        showToast("複製失敗，請長按文字手動複製");
      });
    });
    els.results.addEventListener("click", function (ev) {
      var toggle = ev.target.closest(".toggle-desc");
      if (toggle) {
        var card = toggle.closest(".card");
        var desc = card.querySelector(".desc");
        var collapsed = desc.classList.toggle("collapsed");
        toggle.textContent = collapsed ? "展開說明" : "收合說明";
        return;
      }
      var copyBtn = ev.target.closest(".copy-btn");
      if (copyBtn) {
        copyText(copyBtn.getAttribute("data-copy")).then(function () {
          showToast("已複製：" + copyBtn.getAttribute("data-copy"));
        }).catch(function () {
          showToast("複製失敗，請長按文字手動複製");
        });
      }
    });
  }

  function boot() {
    state.promptStore = loadPromptStore();
    persistPrompts();
    restoreSettings();
    renderPresetSelect();
    els.systemPrompt.value = activePreset().text || DEFAULT_PROMPT;
    bindEvents();
    syncGenerationControlsUi();
    updateStatusPill();

    fetch("../data/products.json", { cache: "no-cache" })
      .then(function (res) {
        if (!res.ok) throw new Error("HTTP " + res.status);
        return res.json();
      })
      .then(function (payload) {
        state.catalog = window.PscureSearch.prepareCatalog(payload);
        els.footerUpdated.textContent = "資料更新時間：" + (payload.updatedAt || "未知") + "（台北時間）";
        updateStatusPill();
      })
      .catch(function (err) {
        els.pill.textContent = "商品資料載入失敗";
        els.results.innerHTML = '<div class="error">無法載入 ../data/products.json，請稍後再試。<br>' + escapeHtml(err.message) + "</div>";
      });
  }

  boot();
})();
