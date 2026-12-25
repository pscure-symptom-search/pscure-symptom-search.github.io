(function () {
  var STORAGE = {
    apiKey: "pscure-ai.apiKey",
    model: "pscure-ai.model",
    customModel: "pscure-ai.customModel",
    thinkingLevel: "pscure-ai.thinkingLevel",
    excludeBaihua: "pscure-ai.excludeBaihua",
    includeSpine: "pscure-ai.includeSpine",
    includePoju: "pscure-ai.includePoju",
    poolSize: "pscure-ai.poolSize",
    prompts: "pscure-ai.prompts",
    lastQuery: "pscure-ai.lastQuery",
    history: "pscure_ai_history_v1"
  };

  var DEFAULT_PROMPT_NAME = "預設提示詞";
  var DEFAULT_PROMPT = [
    "你是「屏山 AI 選品（個人版）」的選品助理。使用者會提供症狀描述、個案筆記或關鍵字，以及一份從公開商品目錄快速篩選出的候選清單。",
    "",
    "請嚴格遵守：",
    "1. 先分析使用者的症狀、病程、部位、伴隨表現與可能需求，再從候選清單挑選最適合的商品。",
    "2. 只能從候選清單中挑選，必須使用清單裡的原始 id 與品名；嚴禁發明、改寫、合併或臆造任何商品名稱。",
    "3. 挑選 12 到 15 項，讓使用者有較多選擇；若真正相關的不足 12 項，就少選，不要用無關商品湊數。",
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
    products: null,
    retrieval: null,
    highlightQuery: null,
    aiResult: null,
    tab: "ai",
    busy: false,
    promptStore: null,
    abortController: null,
    abortReason: null,
    abortTimer: null,
    requestSeq: 0,
    activeRequestId: 0,
    activeRequestKind: null
  };

  var PHOTO_MAX_DIMENSION = 1024;
  var PHOTO_JPEG_QUALITY = 0.8;
  var PHOTO_SLOTS = {
    tongue: { label: "舌象照片", emptyText: "選擇／拍攝舌象" },
    face: { label: "臉部／氣色照片", emptyText: "選擇／拍攝臉部" }
  };
  var ephemeralPhotos = { tongue: null, face: null };
  var photoEpoch = 0;

  var els = {
    pill: document.getElementById("status-pill"),
    query: document.getElementById("query"),
    clueBar: document.getElementById("clue-bar"),
    photoTongue: document.getElementById("photo-tongue"),
    photoFace: document.getElementById("photo-face"),
    photoEmptyTongue: document.getElementById("photo-empty-tongue"),
    photoEmptyFace: document.getElementById("photo-empty-face"),
    photoFilledTongue: document.getElementById("photo-filled-tongue"),
    photoFilledFace: document.getElementById("photo-filled-face"),
    photoPreviewTongue: document.getElementById("photo-preview-tongue"),
    photoPreviewFace: document.getElementById("photo-preview-face"),
    photoMetaTongue: document.getElementById("photo-meta-tongue"),
    photoMetaFace: document.getElementById("photo-meta-face"),
    photoRemoveTongue: document.getElementById("photo-remove-tongue"),
    photoRemoveFace: document.getElementById("photo-remove-face"),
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
    testConnection: document.getElementById("test-connection"),
    testFeedback: document.getElementById("test-feedback"),
    settingsDrawer: document.getElementById("settings-drawer"),
    statusLine: document.getElementById("status-line"),
    resultTools: document.getElementById("result-tools"),
    copyAll: document.getElementById("copy-all"),
    resultTabs: document.getElementById("result-tabs"),
    results: document.getElementById("results"),
    historyPanel: document.getElementById("history-panel"),
    historyCount: document.getElementById("history-count"),
    historyEmpty: document.getElementById("history-empty"),
    historyList: document.getElementById("history-list"),
    exportHistory: document.getElementById("export-history"),
    clearHistoryBtn: document.getElementById("clear-history"),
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
    if (!els.presetSelect) return;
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

  function uniqueTerms(list) {
    var seen = Object.create(null);
    var out = [];
    for (var i = 0; i < (list || []).length; i++) {
      var item = list[i];
      if (!item || seen[item]) continue;
      seen[item] = true;
      out.push(item);
    }
    return out;
  }

  function buildLocalHighlightQuery(retrieval) {
    var Search = window.PscureSearch;
    var keywords = ((retrieval && retrieval.keywords) || []).map(function (kw) {
      return typeof kw === "string" ? kw : (kw && kw.term);
    }).filter(Boolean);
    var raw = (retrieval && retrieval.query && retrieval.query.raw) || "";
    var direct = [];
    var terms = [];

    function addExpanded(term) {
      if (!term) return;
      var expanded = Search && Search.expandQuery ? Search.expandQuery(term) : { norm: term, terms: [term] };
      if (expanded.norm) direct.push(expanded.norm);
      (expanded.terms || []).forEach(function (item) { terms.push(item); });
    }

    keywords.forEach(addExpanded);
    if (!direct.length && raw) addExpanded(raw);

    direct = uniqueTerms(direct);
    return {
      raw: raw,
      norm: direct[0] || "",
      directTerms: direct,
      terms: uniqueTerms(terms.concat(direct)),
      isId: false
    };
  }

  function findNormMatches(norm, term) {
    var hits = [];
    if (!norm || !term) return hits;
    var from = 0;
    while (from <= norm.length - term.length) {
      var idx = norm.indexOf(term, from);
      if (idx === -1) break;
      hits.push({ start: idx, end: idx + term.length, len: term.length });
      from = idx + 1;
    }
    return hits;
  }

  function mapNormRange(info, start, end) {
    if (!info.map.length || start < 0 || end <= start || end > info.map.length) return null;
    return {
      start: info.map[start],
      end: info.map[end - 1] + 1
    };
  }

  function paintRange(labels, range, kind, emptyOnly) {
    if (!range) return;
    for (var i = range.start; i < range.end && i < labels.length; i++) {
      if (i < 0) continue;
      if (emptyOnly && labels[i]) continue;
      labels[i] = kind;
    }
  }

  function collectMappedRanges(info, terms) {
    var ranges = [];
    for (var t = 0; t < terms.length; t++) {
      var matches = findNormMatches(info.norm, terms[t]);
      for (var i = 0; i < matches.length; i++) {
        var mapped = mapNormRange(info, matches[i].start, matches[i].end);
        if (!mapped) continue;
        mapped.len = mapped.end - mapped.start;
        ranges.push(mapped);
      }
    }
    ranges.sort(function (a, b) {
      if (b.len !== a.len) return b.len - a.len;
      return a.start - b.start;
    });
    return ranges;
  }

  function labelLocalMatches(text, expanded) {
    var Zh = window.PscureZh;
    var raw = String(text == null ? "" : text);
    if (!Zh || !Zh.normalizeWithMap) {
      return { info: { origChars: Array.from(raw), norm: raw, map: [] }, labels: [] };
    }
    var info = Zh.normalizeWithMap(raw);
    var labels = new Array(info.origChars.length);
    for (var i = 0; i < labels.length; i++) labels[i] = null;
    if (!expanded) return { info: info, labels: labels };

    var directTerms = uniqueTerms(expanded.directTerms && expanded.directTerms.length ? expanded.directTerms : (expanded.norm ? [expanded.norm] : []));
    var synonyms = (expanded.terms || []).filter(function (term) {
      return term && directTerms.indexOf(term) === -1;
    });
    var synRanges = collectMappedRanges(info, synonyms);
    for (var s = 0; s < synRanges.length; s++) paintRange(labels, synRanges[s], "syn", true);
    var directRanges = collectMappedRanges(info, directTerms);
    for (var d = 0; d < directRanges.length; d++) paintRange(labels, directRanges[d], "direct", false);
    return { info: info, labels: labels };
  }

  function renderLabeledHtml(info, labels) {
    var html = "";
    var i = 0;
    while (i < info.origChars.length) {
      var kind = labels[i];
      var j = i + 1;
      while (j < info.origChars.length && labels[j] === kind) j += 1;
      var chunk = escapeHtml(info.origChars.slice(i, j).join(""));
      if (kind === "direct") html += "<mark>" + chunk + "</mark>";
      else if (kind === "syn") html += '<mark class="syn">' + chunk + "</mark>";
      else html += chunk;
      i = j;
    }
    return html;
  }

  function highlightLocalHtml(text, expanded) {
    var raw = String(text == null ? "" : text);
    if (!expanded || (!(expanded.directTerms && expanded.directTerms.length) && !expanded.norm)) {
      return escapeHtml(raw);
    }
    var labeled = labelLocalMatches(raw, expanded);
    if (!labeled.info.origChars) return escapeHtml(raw);
    return renderLabeledHtml(labeled.info, labeled.labels);
  }

  function firstMatchIndex(labels) {
    for (var i = 0; i < labels.length; i++) {
      if (labels[i]) return i;
    }
    return -1;
  }

  function lastMatchEnd(labels, from) {
    var end = from + 1;
    while (end < labels.length && labels[end]) end += 1;
    return end;
  }

  function collapsedLocalWindow(text, expanded) {
    var labeled = labelLocalMatches(text, expanded);
    var chars = labeled.info.origChars;
    var first = firstMatchIndex(labeled.labels);
    var lateThreshold = 36;
    var lead = 18;
    var windowSize = 96;
    if (first < 0 || first <= lateThreshold) {
      return { text: text, prefix: false, suffix: false, shifted: false };
    }
    var start = Math.max(0, first - lead);
    var matchEnd = lastMatchEnd(labeled.labels, first);
    var end = Math.min(chars.length, Math.max(start + windowSize, matchEnd));
    return {
      text: chars.slice(start, end).join(""),
      prefix: start > 0,
      suffix: end < chars.length,
      shifted: start > 0
    };
  }

  function buildLocalDescView(desc, expanded) {
    var raw = String(desc == null ? "" : desc).trim();
    if (!raw) {
      var empty = "（此商品尚無公開說明）";
      return {
        fullHtml: escapeHtml(empty),
        collapsedHtml: escapeHtml(empty),
        canExpand: false
      };
    }
    var fullHtml = highlightLocalHtml(raw, expanded);
    var canExpand = raw.length > 72 || raw.indexOf("\n") !== -1;
    var collapsedHtml = fullHtml;
    if (expanded && ((expanded.directTerms && expanded.directTerms.length) || expanded.norm)) {
      var snip = collapsedLocalWindow(raw, expanded);
      if (snip.shifted) {
        var flat = snip.text.replace(/\s+/g, " ").trim();
        collapsedHtml =
          (snip.prefix ? "…" : "") +
          highlightLocalHtml(flat, expanded) +
          (snip.suffix ? "…" : "");
        canExpand = true;
      }
    }
    return {
      fullHtml: fullHtml,
      collapsedHtml: collapsedHtml,
      canExpand: canExpand
    };
  }

  function localMatchReasonText(item) {
    if (!item) return "";
    if (item.matchReason) return item.matchReason;
    if (window.PscureAiRetrieve && window.PscureAiRetrieve.formatMatchReason) {
      return window.PscureAiRetrieve.formatMatchReason(item);
    }
    return "";
  }

  function showToast(message) {
    if (!els.toast) return;
    els.toast.textContent = message;
    els.toast.classList.add("show");
    clearTimeout(showToast._t);
    showToast._t = setTimeout(function () {
      if (els.toast) els.toast.classList.remove("show");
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
    var Gemini = geminiApi() || {};
    return Gemini.DEFAULT_MODEL || "gemini-3.5-flash-lite";
  }

  function defaultThinkingLevel() {
    var Gemini = geminiApi() || {};
    return Gemini.DEFAULT_THINKING_LEVEL || "low";
  }

  function currentThinkingLevel() {
    var Gemini = geminiApi() || {};
    if (Gemini.normalizeThinkingLevel) return Gemini.normalizeThinkingLevel(els.thinkingLevel && els.thinkingLevel.value);
    var value = String((els.thinkingLevel && els.thinkingLevel.value) || "").trim().toLowerCase();
    return value === "medium" || value === "high" ? value : defaultThinkingLevel();
  }

  function currentModel() {
    if (!els.modelSelect) return defaultModel();
    var selected = els.modelSelect.value;
    if (selected === "custom") return ((els.customModel && els.customModel.value) || "").trim();
    return selected;
  }

  function syncGenerationControlsUi() {
    var Gemini = geminiApi();
    var useThinking = !!(Gemini && Gemini.usesThinkingLevel && Gemini.usesThinkingLevel(currentModel()));
    if (els.thinkingControls) {
      if (useThinking) els.thinkingControls.classList.remove("hidden");
      else els.thinkingControls.classList.add("hidden");
    }
  }

  function restoreModelSelection(savedModel, savedCustom) {
    var Gemini = geminiApi() || {};
    var model = Gemini.resolveSavedPickerModel
      ? Gemini.resolveSavedPickerModel(savedModel || defaultModel())
      : ((Gemini.migrateSavedModel && Gemini.migrateSavedModel(savedModel || defaultModel())) || defaultModel());
    if (model === "gemini-3.6-flash") model = "gemini-3.8-flash";
    var custom = Gemini.migrateSavedModel ? Gemini.migrateSavedModel(savedCustom || "") : (savedCustom || "");
    if (els.customModel) els.customModel.value = custom;
    if (!els.modelSelect) {
      syncGenerationControlsUi();
      return;
    }
    if (model === "custom") {
      els.modelSelect.value = "custom";
    } else if (Gemini.isCuratedModel ? Gemini.isCuratedModel(model) : (model === "gemini-3.5-flash-lite" || model === "gemini-3.8-flash")) {
      els.modelSelect.value = model;
    } else {
      model = defaultModel();
      els.modelSelect.value = model;
    }
    if (els.customModel) els.customModel.classList.toggle("hidden", els.modelSelect.value !== "custom");
    if (savedModel && els.modelSelect.value !== savedModel) localStorage.setItem(STORAGE.model, els.modelSelect.value);
    if (savedCustom && custom !== savedCustom) localStorage.setItem(STORAGE.customModel, custom);
    syncGenerationControlsUi();
  }

  function updateStatusPill() {
    if (!els.pill) return;
    var keyReady = !!(els.apiKey && (els.apiKey.value || "").trim());
    var count = state.catalog ? state.catalog.count : 0;
    els.pill.classList.toggle("ready", keyReady && !!state.catalog);
    els.pill.classList.toggle("missing", !keyReady);
    els.pill.innerHTML = (keyReady ? "API Key 已設定" : "API Key 未設定") +
      "<br>" + (state.catalog ? ("已載入 " + count + " 項商品") : "商品載入中…");
  }

  var AI_TIMEOUT_MS = 90000;
  var TEST_TIMEOUT_MS = 30000;

  function setBusy(busy) {
    state.busy = busy;
    if (els.runAi) els.runAi.disabled = busy;
    if (els.runLocal) els.runLocal.disabled = busy;
    if (els.testConnection) els.testConnection.disabled = busy;
  }

  function clearAbortTimer() {
    if (state.abortTimer) {
      clearTimeout(state.abortTimer);
      state.abortTimer = null;
    }
  }

  // 中止目前進行中的請求；reason 為 "timeout"、"user" 或 "superseded"。
  function abortActiveRequest(reason) {
    var controller = state.abortController;
    if (!controller) return false;
    state.abortReason = reason;
    clearAbortTimer();
    try {
      controller.abort();
    } catch (err) {}
    return true;
  }

  // 開始一個新請求：先中止舊請求，建立 AbortController 並設定逾時計時器。
  function beginRequest(kind, timeoutMs) {
    abortActiveRequest("superseded");
    clearAbortTimer();
    var id = ++state.requestSeq;
    state.activeRequestId = id;
    state.activeRequestKind = kind;
    state.abortReason = null;
    var controller = typeof AbortController === "function" ? new AbortController() : null;
    state.abortController = controller;
    if (controller) {
      state.abortTimer = setTimeout(function () {
        if (state.activeRequestId !== id || state.abortController !== controller) return;
        state.abortReason = "timeout";
        state.abortTimer = null;
        try {
          controller.abort();
        } catch (err) {}
      }, timeoutMs);
    }
    return { id: id, kind: kind, controller: controller, signal: controller ? controller.signal : undefined };
  }

  function isCurrentRequest(req) {
    return !!req && state.activeRequestId === req.id;
  }

  function finishRequest(req) {
    if (!isCurrentRequest(req)) return false;
    clearAbortTimer();
    state.abortController = null;
    state.activeRequestKind = null;
    return true;
  }

  function abortReasonFor(req, err) {
    if (state.abortReason) return state.abortReason;
    if (req && req.signal && req.signal.aborted) return "timeout";
    if (err && err.name === "AbortError") return "timeout";
    return null;
  }

  function wasAborted(req, err) {
    return !!((req && req.signal && req.signal.aborted) || (err && err.name === "AbortError"));
  }

  function currentOptions() {
    return {
      excludeBaihua: !!(els.excludeBaihua && els.excludeBaihua.checked),
      includeSpine: !!(els.includeSpine && els.includeSpine.checked),
      includePoju: !!(els.includePoju && els.includePoju.checked),
      limit: Number(els.poolSize && els.poolSize.value) || 80
    };
  }

  function clueChips() {
    if (!els.clueBar) return [];
    return Array.prototype.slice.call(els.clueBar.querySelectorAll(".clue-chip"));
  }

  function queryHasClue(text, clue) {
    return !!clue && String(text || "").indexOf(clue) !== -1;
  }

  function tidyQueryText(text) {
    return String(text || "")
      .replace(/[、]{2,}/g, "、")
      .replace(/[ \t]{2,}/g, " ")
      .replace(/\s*、\s*/g, "、")
      .replace(/^[、\s]+|[、\s]+$/g, "")
      .trim();
  }

  function appendClueToQuery(text, clue) {
    var current = tidyQueryText(text);
    if (!clue) return current;
    if (queryHasClue(current, clue)) return current;
    return current ? current + "、" + clue : clue;
  }

  function removeClueFromQuery(text, clue) {
    var current = String(text || "");
    if (!clue || !queryHasClue(current, clue)) return tidyQueryText(current);
    var parts = current.split("、");
    var kept = [];
    var removedToken = false;
    for (var i = 0; i < parts.length; i++) {
      var trimmed = parts[i].replace(/^\s+|\s+$/g, "");
      if (trimmed === clue) {
        removedToken = true;
        continue;
      }
      kept.push(parts[i]);
    }
    if (removedToken) return tidyQueryText(kept.join("、"));
    var escaped = clue.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    return tidyQueryText(current.replace(new RegExp(escaped, "g"), ""));
  }

  function setClueChipActive(chip, active) {
    if (!chip) return;
    chip.classList.toggle("is-active", !!active);
    chip.setAttribute("aria-pressed", active ? "true" : "false");
  }

  function syncClueChips() {
    var text = (els.query && els.query.value) || "";
    clueChips().forEach(function (chip) {
      setClueChipActive(chip, queryHasClue(text, chip.getAttribute("data-clue")));
    });
  }

  function photoSlotEls(slot) {
    if (slot === "tongue") {
      return {
        input: els.photoTongue,
        empty: els.photoEmptyTongue,
        filled: els.photoFilledTongue,
        preview: els.photoPreviewTongue,
        meta: els.photoMetaTongue,
        remove: els.photoRemoveTongue
      };
    }
    return {
      input: els.photoFace,
      empty: els.photoEmptyFace,
      filled: els.photoFilledFace,
      preview: els.photoPreviewFace,
      meta: els.photoMetaFace,
      remove: els.photoRemoveFace
    };
  }

  function formatPhotoSize(photo) {
    if (!photo) return "";
    if (photo.sizeKb) return photo.sizeKb + " KB";
    return photo.fileName || "";
  }

  function renderPhotoSlot(slot) {
    var ui = photoSlotEls(slot);
    var photo = ephemeralPhotos[slot];
    if (ui.empty) ui.empty.classList.toggle("hidden", !!photo);
    if (ui.filled) ui.filled.classList.toggle("hidden", !photo);
    if (ui.remove) ui.remove.classList.toggle("hidden", !photo);
    if (ui.preview) ui.preview.src = photo && photo.previewUrl ? photo.previewUrl : "";
    if (ui.meta) ui.meta.textContent = photo ? formatPhotoSize(photo) : "";
  }

  function clearPhotoSlot(slot) {
    ephemeralPhotos[slot] = null;
    var ui = photoSlotEls(slot);
    if (ui.input) ui.input.value = "";
    if (ui.preview) ui.preview.src = "";
    renderPhotoSlot(slot);
  }

  function clearEphemeralPhotos() {
    photoEpoch += 1;
    ephemeralPhotos.tongue = null;
    ephemeralPhotos.face = null;
    clearPhotoSlot("tongue");
    clearPhotoSlot("face");
  }

  function snapshotEphemeralPhotos() {
    var images = [];
    ["tongue", "face"].forEach(function (slot) {
      var photo = ephemeralPhotos[slot];
      if (!photo || !photo.data) return;
      images.push({
        label: photo.label,
        mimeType: photo.mimeType || "image/jpeg",
        data: photo.data
      });
    });
    return images;
  }

  function isImageFile(file) {
    if (!file) return false;
    var type = String(file.type || "").toLowerCase();
    if (type.indexOf("image/") === 0) return true;
    var name = String(file.name || "").toLowerCase();
    return /\.(jpe?g|png|gif|webp|bmp|heic|heif)$/.test(name);
  }

  function readFileAsDataUrl(file) {
    return new Promise(function (resolve, reject) {
      var reader = new FileReader();
      reader.onload = function () { resolve(String(reader.result || "")); };
      reader.onerror = function () { reject(new Error("無法讀取這張照片")); };
      reader.readAsDataURL(file);
    });
  }

  function loadImageFromUrl(url) {
    return new Promise(function (resolve, reject) {
      var img = new Image();
      img.onload = function () { resolve(img); };
      img.onerror = function () { reject(new Error("無法讀取這張照片")); };
      img.src = url;
    });
  }

  function canvasToJpegBlob(canvas) {
    return new Promise(function (resolve, reject) {
      if (!canvas.toBlob) {
        try {
          var dataUrl = canvas.toDataURL("image/jpeg", PHOTO_JPEG_QUALITY);
          resolve({ dataUrl: dataUrl, size: Math.round((dataUrl.length - dataUrl.indexOf(",") - 1) * 3 / 4) });
        } catch (err) {
          reject(new Error("無法壓縮這張照片"));
        }
        return;
      }
      canvas.toBlob(function (blob) {
        if (!blob) {
          reject(new Error("無法壓縮這張照片"));
          return;
        }
        resolve({ blob: blob, size: blob.size });
      }, "image/jpeg", PHOTO_JPEG_QUALITY);
    });
  }

  function compressImageFile(file) {
    return readFileAsDataUrl(file).then(function (sourceUrl) {
      return loadImageFromUrl(sourceUrl);
    }).then(function (img) {
      var width = img.naturalWidth || img.width || 0;
      var height = img.naturalHeight || img.height || 0;
      if (!width || !height) throw new Error("無法讀取這張照片");
      var scale = Math.min(1, PHOTO_MAX_DIMENSION / Math.max(width, height));
      var canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round(width * scale));
      canvas.height = Math.max(1, Math.round(height * scale));
      var ctx = canvas.getContext("2d");
      if (!ctx) throw new Error("無法壓縮這張照片");
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      return canvasToJpegBlob(canvas);
    }).then(function (encoded) {
      if (encoded.dataUrl) {
        var comma = encoded.dataUrl.indexOf(",");
        return {
          mimeType: "image/jpeg",
          data: comma >= 0 ? encoded.dataUrl.slice(comma + 1) : "",
          previewUrl: encoded.dataUrl,
          sizeKb: Math.max(1, Math.round((encoded.size || 0) / 1024))
        };
      }
      return readFileAsDataUrl(encoded.blob).then(function (previewUrl) {
        var comma = previewUrl.indexOf(",");
        return {
          mimeType: "image/jpeg",
          data: comma >= 0 ? previewUrl.slice(comma + 1) : "",
          previewUrl: previewUrl,
          sizeKb: Math.max(1, Math.round((encoded.size || 0) / 1024))
        };
      });
    });
  }

  function handlePhotoSelection(slot, file) {
    var input = photoSlotEls(slot).input;
    if (!file) {
      clearPhotoSlot(slot);
      return;
    }
    if (!isImageFile(file)) {
      if (input) input.value = "";
      showToast("請選擇圖片檔");
      return;
    }
    var epoch = photoEpoch;
    compressImageFile(file).then(function (compressed) {
      if (epoch !== photoEpoch) return;
      ephemeralPhotos[slot] = {
        label: PHOTO_SLOTS[slot].label,
        mimeType: "image/jpeg",
        data: compressed.data,
        previewUrl: compressed.previewUrl,
        sizeKb: compressed.sizeKb,
        fileName: file.name || ""
      };
      renderPhotoSlot(slot);
    }).catch(function () {
      clearPhotoSlot(slot);
      showToast("無法讀取這張照片，請改選其他圖片");
    });
  }

  function persistSettings() {
    if (els.apiKey) localStorage.setItem(STORAGE.apiKey, els.apiKey.value || "");
    if (els.modelSelect) {
      var Gemini = geminiApi() || {};
      localStorage.setItem(
        STORAGE.model,
        (Gemini.migrateSavedModel && Gemini.migrateSavedModel(els.modelSelect.value)) || defaultModel()
      );
    }
    if (els.customModel) {
      var gemini = geminiApi() || {};
      localStorage.setItem(
        STORAGE.customModel,
        (gemini.migrateSavedModel && gemini.migrateSavedModel(els.customModel.value || "")) || (els.customModel.value || "")
      );
    }
    localStorage.setItem(STORAGE.thinkingLevel, currentThinkingLevel());
    if (els.excludeBaihua) localStorage.setItem(STORAGE.excludeBaihua, els.excludeBaihua.checked ? "1" : "0");
    if (els.includeSpine) localStorage.setItem(STORAGE.includeSpine, els.includeSpine.checked ? "1" : "0");
    if (els.includePoju) localStorage.setItem(STORAGE.includePoju, els.includePoju.checked ? "1" : "0");
    if (els.poolSize) localStorage.setItem(STORAGE.poolSize, els.poolSize.value);
    if (els.query) localStorage.setItem(STORAGE.lastQuery, els.query.value || "");
  }

  function restoredPoolSize() {
    var saved = localStorage.getItem(STORAGE.poolSize);
    if (saved === "60") saved = "80";
    if (saved !== "80" && saved !== "100" && saved !== "150") saved = "80";
    if (localStorage.getItem(STORAGE.poolSize) !== saved) {
      localStorage.setItem(STORAGE.poolSize, saved);
    }
    return saved;
  }

  function restoreSettings() {
    localStorage.removeItem("pscure-ai.detectedModels");
    if (els.apiKey) els.apiKey.value = localStorage.getItem(STORAGE.apiKey) || "";
    restoreModelSelection(localStorage.getItem(STORAGE.model), localStorage.getItem(STORAGE.customModel));
    var thinking = localStorage.getItem(STORAGE.thinkingLevel);
    if (els.thinkingLevel) {
      var Gemini = geminiApi() || {};
      els.thinkingLevel.value = Gemini.normalizeThinkingLevel
        ? Gemini.normalizeThinkingLevel(thinking || defaultThinkingLevel())
        : (thinking || defaultThinkingLevel());
    }
    var exclude = localStorage.getItem(STORAGE.excludeBaihua);
    if (els.excludeBaihua) els.excludeBaihua.checked = exclude == null ? true : exclude === "1";
    var includeSpine = localStorage.getItem(STORAGE.includeSpine);
    if (els.includeSpine) els.includeSpine.checked = includeSpine == null ? true : includeSpine === "1";
    var includePoju = localStorage.getItem(STORAGE.includePoju);
    if (els.includePoju) els.includePoju.checked = includePoju == null ? true : includePoju === "1";
    if (els.poolSize) els.poolSize.value = restoredPoolSize();
    if (els.query) els.query.value = localStorage.getItem(STORAGE.lastQuery) || "";
    syncClueChips();
    syncGenerationControlsUi();
  }

  var HISTORY_LIMIT = 30;

  function historyUid() {
    return String(Date.now()) + "-" + Math.random().toString(36).slice(2, 6);
  }

  function looksLikeImagePayload(value) {
    var text = String(value == null ? "" : value);
    if (!text) return false;
    if (/data:image\//i.test(text)) return true;
    if (/^data:[^,]{0,80};base64,/i.test(text)) return true;
    if (text.length > 180 && /^[A-Za-z0-9+/=\s]+$/.test(text) && /[+/=]/.test(text)) return true;
    return false;
  }

  function plainHistoryText(value) {
    var text = String(value == null ? "" : value);
    if (looksLikeImagePayload(text)) return "";
    return text.replace(/data:image\/[a-zA-Z0-9.+-]+;base64,[A-Za-z0-9+/=\s]+/gi, "").trim();
  }

  function sanitizePhotoLabels(labels) {
    if (!Array.isArray(labels)) return [];
    var out = [];
    var seen = Object.create(null);
    for (var i = 0; i < labels.length; i++) {
      var item = labels[i];
      var label = "";
      if (item && typeof item === "object") {
        label = plainHistoryText(item.label || item.name || "");
      } else {
        label = plainHistoryText(item);
      }
      if (!label || looksLikeImagePayload(label) || label.length > 40) continue;
      if (seen[label]) continue;
      seen[label] = true;
      out.push(label);
    }
    return out;
  }

  function sanitizeHistoryRecommendation(rec) {
    rec = rec || {};
    var product = rec.product && typeof rec.product === "object" ? rec.product : {};
    return {
      id: rec.id != null ? rec.id : (product.id != null ? product.id : ""),
      name: plainHistoryText(rec.name || product.title || product.name || ""),
      category: plainHistoryText(rec.category || product.category || product.time || rec.time || ""),
      reason: plainHistoryText(rec.reason || rec.rationale || ""),
      priority: Number(rec.priority) || 0,
      url: (function () {
        var url = String(rec.url || product.url || "").trim();
        return looksLikeImagePayload(url) ? "" : url;
      })()
    };
  }

  function sanitizeHistoryEntry(raw) {
    raw = raw && typeof raw === "object" ? raw : {};
    var recs = Array.isArray(raw.recommendations) ? raw.recommendations : [];
    return {
      id: String(raw.id || historyUid()),
      createdAt: String(raw.createdAt || new Date().toISOString()),
      query: plainHistoryText(raw.query || ""),
      photoLabels: sanitizePhotoLabels(raw.photoLabels),
      model: plainHistoryText(raw.model || ""),
      summary: plainHistoryText(raw.summary || ""),
      recommendations: recs.map(sanitizeHistoryRecommendation)
    };
  }

  function loadHistory() {
    var raw = loadJson(STORAGE.history, []);
    if (!Array.isArray(raw)) return [];
    return raw.map(sanitizeHistoryEntry).slice(0, HISTORY_LIMIT);
  }

  function saveHistory(list) {
    var clean = (Array.isArray(list) ? list : []).map(sanitizeHistoryEntry).slice(0, HISTORY_LIMIT);
    saveJson(STORAGE.history, clean);
    return clean;
  }

  function addHistoryEntry(entry) {
    var next = [sanitizeHistoryEntry(entry)].concat(loadHistory());
    return saveHistory(next);
  }

  function deleteHistoryEntry(id) {
    var target = String(id || "");
    return saveHistory(loadHistory().filter(function (item) { return item.id !== target; }));
  }

  function clearHistoryEntries() {
    return saveHistory([]);
  }

  function pad2(value) {
    return value < 10 ? "0" + value : String(value);
  }

  function formatHistoryTimestamp(iso) {
    var date = new Date(iso);
    if (isNaN(date.getTime())) return String(iso || "");
    return date.getFullYear() + "/" + pad2(date.getMonth() + 1) + "/" + pad2(date.getDate()) +
      " " + pad2(date.getHours()) + ":" + pad2(date.getMinutes());
  }

  function historyExportStamp(date) {
    date = date || new Date();
    return String(date.getFullYear()) + pad2(date.getMonth() + 1) + pad2(date.getDate());
  }

  function historyExportFilename(date) {
    return "pscure-ai-history-" + historyExportStamp(date) + ".txt";
  }

  function photoNoteText(labels) {
    var clean = sanitizePhotoLabels(labels);
    return clean.length ? ("含望診照（" + clean.join("、") + "）") : "";
  }

  function formatHistoryEntryText(entry) {
    entry = sanitizeHistoryEntry(entry);
    var lines = [];
    lines.push("時間：" + formatHistoryTimestamp(entry.createdAt));
    lines.push("查詢：" + (entry.query || "（無）"));
    var photoNote = photoNoteText(entry.photoLabels);
    if (photoNote) lines.push(photoNote);
    lines.push("AI 總結：" + (entry.summary || "（無）"));
    lines.push("推薦商品：");
    if (!entry.recommendations.length) {
      lines.push("（無）");
    } else {
      entry.recommendations.forEach(function (rec, idx) {
        lines.push((idx + 1) + ". " + (rec.name || "未命名商品"));
        if (rec.reason) lines.push("   理由：" + rec.reason);
      });
    }
    return lines.join("\n");
  }

  function formatHistoryExport(list) {
    var entries = (Array.isArray(list) ? list : []).map(sanitizeHistoryEntry);
    var lines = [
      "屏山 AI 選品・本機查詢紀錄",
      "僅存文字與推薦結果，不含照片。",
      "共 " + entries.length + " 筆",
      ""
    ];
    if (!entries.length) {
      lines.push("目前沒有查詢紀錄。");
      return lines.join("\n");
    }
    entries.forEach(function (entry, idx) {
      lines.push("========== 第 " + (idx + 1) + " 筆 ==========");
      lines.push(formatHistoryEntryText(entry));
      lines.push("");
    });
    return lines.join("\n").replace(/\n+$/, "\n");
  }

  function catalogProducts() {
    if (state.products && state.products.length) return state.products;
    if (state.catalog && state.catalog.products) return state.catalog.products;
    return [];
  }

  function findCatalogProduct(id) {
    var products = catalogProducts();
    var key = String(id == null ? "" : id);
    if (!key) return null;
    for (var i = 0; i < products.length; i++) {
      if (String(products[i].id) === key) return products[i];
    }
    return null;
  }

  function hydrateHistoryRecommendations(recommendations) {
    return (Array.isArray(recommendations) ? recommendations : []).map(function (rec) {
      var clean = sanitizeHistoryRecommendation(rec);
      var product = findCatalogProduct(clean.id);
      if (!product) {
        product = {
          id: clean.id,
          title: clean.name,
          name: clean.name,
          category: clean.category,
          url: clean.url,
          desc: ""
        };
      }
      return {
        id: product.id != null ? product.id : clean.id,
        name: product.title || product.name || clean.name,
        category: product.category || clean.category,
        reason: clean.reason,
        priority: clean.priority,
        url: product.url || clean.url,
        product: product
      };
    });
  }

  function currentPhotoLabels(images) {
    if (Array.isArray(images) && images.length) {
      return sanitizePhotoLabels(images.map(function (item) { return item && item.label; }));
    }
    var labels = [];
    ["tongue", "face"].forEach(function (slot) {
      var photo = ephemeralPhotos[slot];
      if (photo && photo.label) labels.push(photo.label);
    });
    return sanitizePhotoLabels(labels);
  }

  function saveSuccessfulAiHistory(parsed, meta) {
    if (!parsed || parsed.ok === false) return loadHistory();
    meta = meta || {};
    return addHistoryEntry({
      id: historyUid(),
      createdAt: new Date().toISOString(),
      query: meta.query || "",
      photoLabels: meta.photoLabels || [],
      model: meta.model || "",
      summary: parsed.summary || "",
      recommendations: parsed.recommendations || []
    });
  }

  function truncateHistoryQuery(text) {
    var value = String(text || "").replace(/\s+/g, " ").trim();
    if (value.length <= 72) return value || "（無查詢文字）";
    return value.slice(0, 72) + "…";
  }

  function renderHistoryPanel() {
    var entries = loadHistory();
    if (els.historyCount) els.historyCount.textContent = String(entries.length);
    if (els.historyEmpty) els.historyEmpty.classList.toggle("hidden", entries.length > 0);
    if (!els.historyList) return;
    if (!entries.length) {
      els.historyList.innerHTML = "";
      return;
    }
    els.historyList.innerHTML = entries.map(function (entry) {
      var photoNote = photoNoteText(entry.photoLabels);
      var recCount = (entry.recommendations || []).length;
      return (
        '<article class="history-entry" data-history-id="' + escapeHtml(entry.id) + '">' +
          '<div class="history-meta">' +
            '<span class="history-time">' + escapeHtml(formatHistoryTimestamp(entry.createdAt)) + "</span>" +
            (photoNote ? '<span class="badge">' + escapeHtml(photoNote) + "</span>" : "") +
          "</div>" +
          '<p class="history-query">' + escapeHtml(truncateHistoryQuery(entry.query)) + "</p>" +
          '<p class="history-count-line">推薦 ' + recCount + " 項</p>" +
          '<div class="history-entry-actions">' +
            '<button class="ghost-btn compact" type="button" data-history-action="view">檢視</button>' +
            '<button class="ghost-btn compact" type="button" data-history-action="copy">複製</button>' +
            '<button class="tiny-btn" type="button" data-history-action="delete">刪除</button>' +
          "</div>" +
        "</article>"
      );
    }).join("");
  }

  function findHistoryEntry(id) {
    var target = String(id || "");
    var entries = loadHistory();
    for (var i = 0; i < entries.length; i++) {
      if (entries[i].id === target) return entries[i];
    }
    return null;
  }

  function viewHistoryEntry(id) {
    var entry = findHistoryEntry(id);
    if (!entry) {
      showToast("找不到這筆查詢紀錄");
      return;
    }
    state.aiResult = {
      ok: true,
      summary: entry.summary,
      recommendations: hydrateHistoryRecommendations(entry.recommendations),
      discarded: []
    };
    state.tab = "ai";
    if (els.statusLine) {
      els.statusLine.textContent = "檢視歷史紀錄（" + formatHistoryTimestamp(entry.createdAt) + "）";
    }
    renderResults();
    var target = els.results || document.getElementById("results");
    if (target && target.scrollIntoView) {
      target.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  }

  function copyHistoryEntry(id) {
    var entry = findHistoryEntry(id);
    if (!entry) {
      showToast("找不到這筆查詢紀錄");
      return;
    }
    copyText(formatHistoryEntryText(entry)).then(function () {
      showToast("已複製這筆查詢紀錄");
    }).catch(function () {
      showToast("複製失敗，請長按文字手動複製");
    });
  }

  function downloadHistoryExport() {
    var entries = loadHistory();
    var text = formatHistoryExport(entries);
    var blob = new Blob([text], { type: "text/plain;charset=utf-8" });
    var url = URL.createObjectURL(blob);
    var link = document.createElement("a");
    link.href = url;
    link.download = historyExportFilename(new Date());
    link.rel = "noopener";
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
    showToast(entries.length ? "已匯出查詢紀錄" : "目前沒有查詢紀錄可匯出");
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
    var injectKind = item.injectKind || "";
    var matchReasonText = options.local ? localMatchReasonText(item) : "";
    var showSpine = injectKind === "spine" || (matchReasonText && matchReasonText.indexOf("脊骨／筋骨正位") !== -1);
    var showPoju = injectKind === "poju" || (matchReasonText && matchReasonText.indexOf("破局陣法") !== -1);
    var injectBadge = "";
    if (options.local && showSpine) injectBadge += '<span class="badge inject-spine">補充候選：脊骨／筋骨正位</span>';
    if (options.local && showPoju) injectBadge += '<span class="badge inject-poju">補充候選：破局陣法</span>';
    if (!options.local && item.matchReason) {
      var injectClass = item.matchReason.indexOf("破局") !== -1 ? "badge inject-poju" : "badge inject-spine";
      injectBadge = '<span class="' + injectClass + '">' + escapeHtml(item.matchReason) + "</span>";
    }
    var highlightQuery = options.local ? (options.highlightQuery || state.highlightQuery) : null;
    var titleHtml = options.local ? highlightLocalHtml(name, highlightQuery) : escapeHtml(name);
    var descSource = options.local ? (item.fullDesc || desc) : desc;
    var view = options.local ? buildLocalDescView(descSource, highlightQuery) : null;
    var canExpand = options.local ? view.canExpand : (desc.length > 72 || desc.indexOf("\n") !== -1);
    var descHtml = options.local
      ? (view.canExpand ? view.collapsedHtml : view.fullHtml)
      : escapeHtml(desc || "（此商品尚無公開說明）");
    var matchReason = matchReasonText
      ? '<p class="match-reason">篩選原因：' + escapeHtml(matchReasonText) + "</p>"
      : "";
    var productUrl = (product && product.url) || (item && item.url) || "";
    var productLink = isHttpUrl(productUrl)
      ? '<a class="link-btn" href="' + escapeHtml(productUrl) + '" target="_blank" rel="noopener noreferrer">開啟商品頁</a>'
      : "";
    return (
      '<article class="card" data-id="' + escapeHtml(product.id || item.id) + '"' + (options.local ? ' data-local-card="1"' : "") + ">" +
        '<div class="pid">編號 ' + escapeHtml(product.id || item.id) + "</div>" +
        "<h2>" + rank + "<span>" + titleHtml + "</span></h2>" +
        '<div class="badges">' +
          '<span class="' + zoneClass + '">' + escapeHtml(zone) + "</span>" +
          (category ? '<span class="badge">' + escapeHtml(category) + "</span>" : "") +
          nameHit +
          injectBadge +
        "</div>" +
        matchReason +
        reason +
        '<p class="desc' + (canExpand ? " collapsed" : "") + '">' + descHtml + "</p>" +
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
    var highlightQuery = buildLocalHighlightQuery(retrieval);
    state.highlightQuery = highlightQuery;
    var html = '<p class="status-line">抽出關鍵字：' + escapeHtml(keywordText || "（無）") +
      "　候選 " + retrieval.candidates.length + " 筆" +
      (retrieval.nameMatchCount ? "　品名直接命中 " + retrieval.nameMatchCount + " 筆" : "") +
      "</p>";
    html += retrieval.candidates.map(function (item, idx) {
      return productCard(item, idx, { local: true, highlightQuery: highlightQuery });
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
    if (els.resultTabs) els.resultTabs.classList.toggle("hidden", !hasRetrieval);
    var showCopy = !!(state.aiResult && state.aiResult.recommendations && state.aiResult.recommendations.length);
    if (els.resultTools) els.resultTools.classList.toggle("hidden", !showCopy);
    if (els.resultTabs) {
      Array.prototype.forEach.call(els.resultTabs.querySelectorAll(".tab"), function (btn) {
        btn.classList.toggle("active", btn.getAttribute("data-tab") === state.tab);
      });
    }
    if (!els.results) return;
    if (!hasRetrieval) {
      if (state.aiResult) {
        renderAiResults();
        return;
      }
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

  function geminiFetch(model, apiKey, body, signal) {
    var Gemini = geminiApi();
    var init = {
      method: "POST",
      headers: Gemini.apiHeaders(apiKey, { "Content-Type": "application/json" }),
      body: JSON.stringify(body)
    };
    if (signal) init.signal = signal;
    return fetch(Gemini.endpointUrl(model), init).then(function (res) {
      return res.json().catch(function () { return {}; }).then(function (payload) {
        return { ok: res.ok, status: res.status, payload: payload };
      });
    });
  }

  function runAiSearch() {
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

    var images = snapshotEphemeralPhotos();
    var photoLabels = currentPhotoLabels(images);
    var queryText = (els.query && els.query.value) || "";
    setBusy(true);
    if (els.statusLine) {
      els.statusLine.textContent = "已完成快速篩選，正在請 Gemini 從 " + retrieval.candidates.length + " 筆候選中選品…（最多等待 90 秒）";
    }
    var Gemini = window.PscureAiGemini;
    var userPrompt = Gemini.buildUserPrompt(els.query.value, retrieval);
    var generateOptions = {
      model: model,
      systemPrompt: els.systemPrompt.value || DEFAULT_PROMPT,
      userPrompt: userPrompt,
      userText: userPrompt,
      images: images,
      temperature: 1.0,
      thinkingLevel: currentThinkingLevel()
    };
    var body = Gemini.askGemini ? Gemini.askGemini(generateOptions) : Gemini.buildGenerateBody(generateOptions);

    var req = beginRequest("ai", AI_TIMEOUT_MS);
    geminiFetch(model, apiKey, body, req.signal).then(function (res) {
      if (!isCurrentRequest(req)) return;
      if (req.signal && req.signal.aborted) { var abortErr = new Error("aborted"); abortErr.name = "AbortError"; throw abortErr; }
      if (!res.ok) {
        throw new Error(window.PscureAiGemini.explainApiError(res.payload, res.status));
      }
      var parsed = window.PscureAiGemini.parseAndValidate(res.payload, state.catalog, retrieval.candidates);
      if (!parsed.ok) throw new Error(parsed.parseError || "無法解析模型回覆");
      state.aiResult = parsed;
      state.tab = "ai";
      if (els.statusLine) els.statusLine.textContent = "AI 選品完成，共推薦 " + parsed.recommendations.length + " 項。";
      saveSuccessfulAiHistory(parsed, { query: queryText, photoLabels: photoLabels, model: model });
      renderHistoryPanel();
      renderResults();
    }).catch(function (err) {
      if (!isCurrentRequest(req)) return;
      state.tab = "local";
      if (wasAborted(req, err)) {
        var reason = abortReasonFor(req, err);
        if (els.statusLine) {
          els.statusLine.textContent = reason === "user"
            ? "已取消本次 AI 查詢。"
            : "連線逾時（超過 90 秒無回應），已自動解鎖按鈕。可再試一次或切換模型。";
        }
      } else if (els.statusLine) {
        els.statusLine.textContent = (err && err.message) || "AI 選品失敗，已保留快速篩選候選清單。";
      }
      renderResults();
    }).then(function () {
      if (!finishRequest(req)) return;
      setBusy(false);
    }).finally(function () {
      clearEphemeralPhotos();
    });
  }

  function runAi() {
    return runAiSearch();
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
    var req = beginRequest("test", TEST_TIMEOUT_MS);
    geminiFetch(model, apiKey, body, req.signal).then(function (res) {
      if (!isCurrentRequest(req) || !els.testFeedback) return;
      if (req.signal && req.signal.aborted) { var abortErr = new Error("aborted"); abortErr.name = "AbortError"; throw abortErr; }
      if (!res.ok) {
        var message = window.PscureAiGemini.explainApiError(res.payload, res.status);
        els.testFeedback.className = "feedback show err";
        els.testFeedback.textContent = message;
        return;
      }
      var text = window.PscureAiGemini.extractTextFromApiResponse(res.payload) || "OK";
      els.testFeedback.className = "feedback show ok";
      els.testFeedback.textContent = "連線成功。模型「" + model + "」已回應：" + text.slice(0, 40);
    }).catch(function (err) {
      if (!isCurrentRequest(req) || !els.testFeedback) return;
      els.testFeedback.className = "feedback show err";
      if (wasAborted(req, err)) {
        els.testFeedback.textContent = abortReasonFor(req, err) === "user"
          ? "已取消本次連線測試。"
          : "連線逾時（超過 30 秒無回應），請再試一次或切換模型。";
      } else {
        els.testFeedback.textContent = "連線失敗，請檢查網路後再試。";
      }
    }).then(function () {
      if (!finishRequest(req)) return;
      setBusy(false);
    });
  }

  function bindEvents() {
    if (els.clearQuery) {
      els.clearQuery.addEventListener("click", function () {
        if (els.query) els.query.value = "";
        syncClueChips();
        persistSettings();
        state.retrieval = null;
        state.aiResult = null;
        state.tab = "ai";
        if (els.statusLine) els.statusLine.textContent = "請輸入症狀描述後，先用快速篩選查看候選，或直接請 AI 選品。";
        renderResults();
        if (els.query) els.query.focus();
      });
    }
    if (els.query) {
      els.query.addEventListener("input", function () {
        syncClueChips();
        persistSettings();
      });
    }
    if (els.clueBar) {
      els.clueBar.addEventListener("click", function (ev) {
        var chip = ev.target.closest(".clue-chip");
        if (!chip || !els.query) return;
        var clue = chip.getAttribute("data-clue") || "";
        if (!clue) return;
        var active = chip.classList.contains("is-active") || chip.getAttribute("aria-pressed") === "true";
        els.query.value = active ? removeClueFromQuery(els.query.value, clue) : appendClueToQuery(els.query.value, clue);
        syncClueChips();
        persistSettings();
      });
    }
    if (els.excludeBaihua) els.excludeBaihua.addEventListener("change", persistSettings);
    if (els.includeSpine) els.includeSpine.addEventListener("change", persistSettings);
    if (els.includePoju) els.includePoju.addEventListener("change", persistSettings);
    if (els.poolSize) els.poolSize.addEventListener("change", persistSettings);
    if (els.runLocal) els.runLocal.addEventListener("click", runLocal);
    if (els.runAi) els.runAi.addEventListener("click", runAiSearch);
    if (els.photoTongue) {
      els.photoTongue.addEventListener("change", function () {
        handlePhotoSelection("tongue", els.photoTongue.files && els.photoTongue.files[0]);
      });
    }
    if (els.photoFace) {
      els.photoFace.addEventListener("change", function () {
        handlePhotoSelection("face", els.photoFace.files && els.photoFace.files[0]);
      });
    }
    if (els.photoRemoveTongue) {
      els.photoRemoveTongue.addEventListener("click", function (ev) {
        ev.preventDefault();
        ev.stopPropagation();
        clearPhotoSlot("tongue");
      });
    }
    if (els.photoRemoveFace) {
      els.photoRemoveFace.addEventListener("click", function (ev) {
        ev.preventDefault();
        ev.stopPropagation();
        clearPhotoSlot("face");
      });
    }
    window.addEventListener("pagehide", clearEphemeralPhotos);
    window.addEventListener("beforeunload", clearEphemeralPhotos);

    if (els.presetSelect) {
      els.presetSelect.addEventListener("change", function () {
        if (state.promptStore.activeId !== "default" && els.systemPrompt) {
          activePreset().text = els.systemPrompt.value;
        }
        state.promptStore.activeId = els.presetSelect.value;
        persistPrompts();
        if (els.systemPrompt) els.systemPrompt.value = activePreset().text || DEFAULT_PROMPT;
      });
    }
    if (els.systemPrompt) {
      els.systemPrompt.addEventListener("input", function () {
        forkDefaultIfNeeded();
        activePreset().text = els.systemPrompt.value;
        persistPrompts();
      });
    }
    if (els.savePreset) {
      els.savePreset.addEventListener("click", function () {
        if (els.presetNameRow) els.presetNameRow.classList.remove("hidden");
        if (els.presetName) {
          els.presetName.value = "";
          els.presetName.focus();
        }
      });
    }
    if (els.confirmPreset) {
      els.confirmPreset.addEventListener("click", function () {
        var name = ((els.presetName && els.presetName.value) || "").trim() || ("範本 " + (state.promptStore.presets.length + 1));
        var preset = { id: uid(), name: name, text: (els.systemPrompt && els.systemPrompt.value) || DEFAULT_PROMPT };
        state.promptStore.presets.push(preset);
        state.promptStore.activeId = preset.id;
        persistPrompts();
        renderPresetSelect();
        if (els.presetNameRow) els.presetNameRow.classList.add("hidden");
        showToast("已另存範本：" + name);
      });
    }
    if (els.deletePreset) {
      els.deletePreset.addEventListener("click", function () {
        if (state.promptStore.presets.length <= 1) {
          activePreset().text = DEFAULT_PROMPT;
          activePreset().name = DEFAULT_PROMPT_NAME;
          if (els.systemPrompt) els.systemPrompt.value = DEFAULT_PROMPT;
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
        if (els.systemPrompt) els.systemPrompt.value = activePreset().text;
        showToast("已刪除範本");
      });
    }
    if (els.resetPrompt) {
      els.resetPrompt.addEventListener("click", function () {
        state.promptStore.activeId = "default";
        var preset = activePreset();
        preset.text = DEFAULT_PROMPT;
        preset.name = DEFAULT_PROMPT_NAME;
        if (els.systemPrompt) els.systemPrompt.value = DEFAULT_PROMPT;
        persistPrompts();
        renderPresetSelect();
        showToast("已重設為預設提示詞");
      });
    }

    if (els.toggleKey) {
      els.toggleKey.addEventListener("click", function () {
        if (!els.apiKey) return;
        var hidden = els.apiKey.type === "password";
        els.apiKey.type = hidden ? "text" : "password";
        els.toggleKey.textContent = hidden ? "隱藏" : "顯示";
      });
    }
    if (els.apiKey) {
      els.apiKey.addEventListener("input", function () {
        persistSettings();
        updateStatusPill();
      });
    }
    if (els.modelSelect) {
      els.modelSelect.addEventListener("change", function () {
        if (els.customModel) els.customModel.classList.toggle("hidden", els.modelSelect.value !== "custom");
        persistSettings();
        syncGenerationControlsUi();
      });
    }
    if (els.customModel) {
      els.customModel.addEventListener("input", function () {
        persistSettings();
        syncGenerationControlsUi();
      });
    }
    if (els.thinkingLevel) els.thinkingLevel.addEventListener("change", persistSettings);
    if (els.testConnection) els.testConnection.addEventListener("click", testConnection);

    if (els.resultTabs) {
      els.resultTabs.addEventListener("click", function (ev) {
        var btn = ev.target.closest("[data-tab]");
        if (!btn) return;
        state.tab = btn.getAttribute("data-tab");
        renderResults();
      });
    }
    if (els.copyAll) {
      els.copyAll.addEventListener("click", function () {
        var names = ((state.aiResult && state.aiResult.recommendations) || []).map(function (rec) { return rec.name; });
        if (!names.length) return;
        copyText(names.join("\n")).then(function () {
          showToast("已複製全部推薦品名");
        }).catch(function () {
          showToast("複製失敗，請長按文字手動複製");
        });
      });
    }
    if (els.exportHistory) {
      els.exportHistory.addEventListener("click", downloadHistoryExport);
    }
    if (els.clearHistoryBtn) {
      els.clearHistoryBtn.addEventListener("click", function () {
        if (!window.confirm("確定要清空所有本機查詢紀錄嗎？")) return;
        clearHistoryEntries();
        renderHistoryPanel();
        showToast("已清空本機查詢紀錄");
      });
    }
    if (els.historyList) {
      els.historyList.addEventListener("click", function (ev) {
        var btn = ev.target.closest("[data-history-action]");
        if (!btn) return;
        var card = btn.closest("[data-history-id]");
        var id = card && card.getAttribute("data-history-id");
        if (!id) return;
        var action = btn.getAttribute("data-history-action");
        if (action === "view") viewHistoryEntry(id);
        else if (action === "copy") copyHistoryEntry(id);
        else if (action === "delete") {
          deleteHistoryEntry(id);
          renderHistoryPanel();
          showToast("已刪除這筆查詢紀錄");
        }
      });
    }
    if (els.results) {
      els.results.addEventListener("click", function (ev) {
        var toggle = ev.target.closest(".toggle-desc");
        if (toggle) {
          var card = toggle.closest(".card");
          var desc = card && card.querySelector(".desc");
          if (!desc) return;
          var collapsed = desc.classList.toggle("collapsed");
          if (card.getAttribute("data-local-card") === "1" && state.retrieval) {
            var localItem = null;
            var localId = card.getAttribute("data-id");
            (state.retrieval.candidates || []).forEach(function (row) {
              if (String(row.id) === String(localId)) localItem = row;
            });
            if (localItem) {
              var localView = buildLocalDescView(localItem.fullDesc || localItem.desc || "", state.highlightQuery);
              desc.innerHTML = collapsed ? localView.collapsedHtml : localView.fullHtml;
            }
          }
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
  }

  function boot() {
    state.promptStore = loadPromptStore();
    persistPrompts();
    restoreSettings();
    renderPresetSelect();
    if (els.systemPrompt) els.systemPrompt.value = activePreset().text || DEFAULT_PROMPT;
    bindEvents();
    syncGenerationControlsUi();
    updateStatusPill();
    renderPhotoSlot("tongue");
    renderPhotoSlot("face");
    saveHistory(loadHistory());
    renderHistoryPanel();

    fetch("../data/products.json", { cache: "no-cache" })
      .then(function (res) {
        if (!res.ok) throw new Error("HTTP " + res.status);
        return res.json();
      })
      .then(function (payload) {
        if (!window.PscureSearch || !window.PscureSearch.prepareCatalog) {
          throw new Error("搜尋模組尚未載入完成");
        }
        state.catalog = window.PscureSearch.prepareCatalog(payload);
        state.products = state.catalog.products || [];
        if (els.footerUpdated) {
          els.footerUpdated.textContent = "資料更新時間：" + (payload.updatedAt || "未知") + "（台北時間）";
        }
        updateStatusPill();
      })
      .catch(function (err) {
        if (els.pill) els.pill.textContent = "商品資料載入失敗";
        if (els.results) {
          els.results.innerHTML = '<div class="error">無法載入 ../data/products.json，請稍後再試。<br>' + escapeHtml(err.message) + "</div>";
        }
      });
  }

  boot();
})();
