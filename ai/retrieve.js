/* Natural-language candidate retrieval for the personal AI picker. */
(function (root, factory) {
  if (typeof module === "object" && module.exports) {
    module.exports = factory(require("../js/zh.js"), require("../js/synonyms.js"), require("../js/search.js"));
  } else {
    root.PscureAiRetrieve = factory(root.PscureZh, root.PscureSynonyms, root.PscureSearch);
  }
})(typeof self !== "undefined" ? self : this, function (Zh, Syn, Search) {
  var STOPWORDS = {
    "這兩天": 1, "這幾天": 1, "今天": 1, "昨天": 1, "最近": 1, "晚上": 1, "早上": 1,
    "白天": 1, "有點": 1, "有些": 1, "而且": 1, "以及": 1, "還有": 1, "因為": 1,
    "所以": 1, "如果": 1, "可以": 1, "請問": 1, "幫忙": 1, "看看": 1, "一下": 1,
    "患者": 1, "個案": 1, "主訴": 1, "感覺": 1, "覺得": 1, "一直": 1, "常常": 1,
    "經常": 1, "非常": 1, "比較": 1, "有點兒": 1, "然後": 1, "之後": 1, "目前": 1,
    "現在": 1, "自己": 1, "我們": 1, "他們": 1, "一個": 1, "沒有": 1, "不是": 1,
    "就是": 1, "還是": 1, "或是": 1, "或者": 1, "這個": 1, "那個": 1, "什麼": 1,
    "怎麼": 1, "怎樣": 1, "如何": 1, "需要": 1, "希望": 1, "想要": 1, "推薦": 1,
    "商品": 1, "產品": 1, "校正": 1, "使用": 1, "時候": 1, "問題": 1, "狀況": 1,
    "情形": 1, "情況": 1, "開始": 1, "出現": 1, "發生": 1, "已經": 1, "還會": 1
  };

  function unique(list) {
    var seen = Object.create(null);
    var out = [];
    for (var i = 0; i < list.length; i++) {
      var item = list[i];
      if (!item || seen[item]) continue;
      seen[item] = true;
      out.push(item);
    }
    return out;
  }

  function conciseDesc(desc, maxLen) {
    maxLen = maxLen || 180;
    var text = String(desc == null ? "" : desc).replace(/\s+/g, " ").trim();
    if (text.length <= maxLen) return text;
    return text.slice(0, maxLen - 1) + "…";
  }

  function dictionaryTerms() {
    var terms = [];
    var groups = (Syn && Syn.GROUPS) || [];
    for (var g = 0; g < groups.length; g++) {
      for (var i = 0; i < groups[g].length; i++) {
        var norm = Zh.normalize(groups[g][i]);
        if (norm && norm.length >= 2) terms.push(norm);
      }
    }
    var quick = (Syn && Syn.QUICK) || [];
    for (var q = 0; q < quick.length; q++) {
      var qn = Zh.normalize(quick[q]);
      if (qn && qn.length >= 2) terms.push(qn);
    }
    terms = unique(terms);
    terms.sort(function (a, b) { return b.length - a.length; });
    return terms;
  }

  var DICT_TERMS = null;
  function getDictTerms() {
    if (!DICT_TERMS) DICT_TERMS = dictionaryTerms();
    return DICT_TERMS;
  }

  function isStopword(term) {
    return !!STOPWORDS[term];
  }

  function extractKeywords(query) {
    var raw = String(query || "").trim();
    var norm = Zh.normalize(raw);
    var found = [];
    var seen = Object.create(null);

    function add(term, source) {
      var value = String(term || "").trim();
      if (!value) return;
      var key = /^\d+$/.test(value) ? value : Zh.normalize(value);
      if (!key || seen[key] || isStopword(key)) return;
      if (!/^\d+$/.test(key) && key.length < 2) return;
      seen[key] = true;
      found.push({ term: /^\d+$/.test(value) ? value : key, source: source || "term" });
    }

    var dict = getDictTerms();
    for (var d = 0; d < dict.length; d++) {
      if (norm && norm.indexOf(dict[d]) !== -1) add(dict[d], "synonym");
    }

    var clauses = raw.split(/[\s\u00a0，,。．\.、；;：:！!？?（）()【】\[\]「」『』《》<>\n\r\/|]+/);
    var prefixes = ["這兩天", "這幾天", "最近", "晚上", "早上", "今天", "昨天", "有點", "又"];
    for (var c = 0; c < clauses.length; c++) {
      var clause = Zh.normalize(clauses[c]);
      prefixes.forEach(function (prefix) {
        var p = Zh.normalize(prefix);
        if (clause.indexOf(p) === 0) clause = clause.slice(p.length);
      });
      if (clause.length >= 2 && clause.length <= 6) add(clause, "clause");
    }

    var ids = raw.match(/\d{1,6}/g) || [];
    for (var n = 0; n < ids.length; n++) add(ids[n], "id");

    if (norm && norm.length >= 2 && norm.length <= 8) add(norm, "query");

    if (norm && found.length < 2) {
      for (var i = 0; i < norm.length - 1; i++) {
        var gram2 = norm.slice(i, i + 2);
        var gram3 = i + 3 <= norm.length ? norm.slice(i, i + 3) : "";
        var gram4 = i + 4 <= norm.length ? norm.slice(i, i + 4) : "";
        [gram4, gram3, gram2].forEach(function (gram) {
          if (!gram || gram.length < 2) return;
          for (var t = 0; t < dict.length; t++) {
            if (dict[t] === gram) add(gram, "ngram");
          }
        });
      }
    }

    return {
      raw: raw,
      norm: norm,
      keywords: found
    };
  }

  function productName(product) {
    return product.title || product.name || "";
  }

  function toCandidate(product, extra) {
    extra = extra || {};
    var category = product.category || "";
    return {
      id: product.id,
      name: productName(product),
      title: productName(product),
      zone: product.zone || "",
      category: category,
      time: category,
      desc: conciseDesc(product.desc, extra.descLimit || 180),
      fullDesc: product.desc || "",
      url: product.url || Search.productUrl(product.id),
      score: extra.score || 0,
      reasons: extra.reasons || [],
      searchReasons: extra.searchReasons || [],
      nameHit: !!extra.nameHit,
      keywords: extra.keywords || [],
      matchReason: extra.matchReason || "",
      injected: !!extra.injected,
      injectKind: extra.injectKind || ""
    };
  }

  var SEARCH_REASON_LABELS = {
    "id-exact": "編號完全符合",
    "id-prefix": "編號開頭符合",
    "title-exact": "品名完全符合",
    "title-prefix": "品名開頭符合",
    "title-partial": "品名命中",
    "title-synonym": "品名同義詞命中",
    "desc-query": "說明命中",
    "desc-synonym": "說明同義詞命中",
    "category-query": "分類命中",
    "category-synonym": "分類同義詞命中",
    "name-hit": "品名直接命中"
  };
  var SEARCH_REASON_ORDER = [
    "id-exact", "id-prefix", "name-hit",
    "title-exact", "title-prefix", "title-partial", "title-synonym",
    "desc-query", "desc-synonym",
    "category-query", "category-synonym"
  ];
  var SPINE_SUPPLEMENT_REASON = "補充候選：脊骨／筋骨正位";
  var POJU_SUPPLEMENT_REASON = "補充候選：破局陣法";

  function uniqueList(list) {
    return unique(list || []);
  }

  function formatMatchReason(info) {
    info = info || {};
    var parts = [];
    var keywords = uniqueList(info.keywords);
    if (keywords.length) parts.push("關鍵字「" + keywords.join("、") + "」");

    var codes = uniqueList((info.searchReasons || []).concat(info.reasons || []));
    if (info.nameHit && codes.indexOf("name-hit") === -1 && codes.indexOf("id-exact") === -1) {
      codes.unshift("name-hit");
    }
    var labels = [];
    SEARCH_REASON_ORDER.forEach(function (code) {
      if (codes.indexOf(code) !== -1 && SEARCH_REASON_LABELS[code] && labels.indexOf(SEARCH_REASON_LABELS[code]) === -1) {
        labels.push(SEARCH_REASON_LABELS[code]);
      }
    });
    if (labels.length) parts.push(labels.join("、"));

    var text = parts.join("・");
    var supplements = uniqueList(info.supplements);
    if (supplements.length) {
      text = text ? (text + "；" + supplements.join("；")) : supplements.join("；");
    }
    return text;
  }

  function appendSupplement(reason, tag) {
    var current = String(reason || "");
    if (!tag) return current;
    if (current.indexOf(tag) !== -1) return current;
    return current ? (current + "；" + tag) : tag;
  }

  function zoneAllowed(product, excludeBaihua) {
    if (!excludeBaihua) return true;
    return product.zone !== "百花齊放區";
  }

  function findNameMatches(catalog, extracted, excludeBaihua) {
    var products = catalog.products || [];
    var hits = [];
    var qn = extracted.norm;
    var raw = extracted.raw;
    for (var i = 0; i < products.length; i++) {
      var p = products[i];
      if (!zoneAllowed(p, excludeBaihua)) continue;
      var titleNorm = p._title || Zh.normalize(productName(p));
      var idHit = extracted.keywords.some(function (kw) {
        return kw.source === "id" && String(p.id) === String(kw.term);
      }) || (/^\d+$/.test(raw) && String(p.id) === raw);
      var nameHit = false;
      if (qn && titleNorm && titleNorm.length >= 2) {
        if (qn === titleNorm) nameHit = true;
        else if (qn.indexOf(titleNorm) !== -1) nameHit = true;
        else if (qn.length >= 2 && qn.length <= 24 && titleNorm.indexOf(qn) !== -1) nameHit = true;
      }
      if (idHit || nameHit) {
        hits.push(toCandidate(p, {
          score: idHit ? 2000000 : (qn === titleNorm ? 1500000 : 800000 + titleNorm.length * 100),
          reasons: idHit ? ["id-exact"] : ["name-hit"],
          nameHit: true,
          keywords: idHit ? [String(p.id)] : [productName(p)]
        }));
      }
    }
    hits.sort(function (a, b) {
      if (b.score !== a.score) return b.score - a.score;
      return b.name.length - a.name.length;
    });
    return hits;
  }

  var SPINE_INJECT_LIMIT = 8;
  var POJU_INJECT_LIMIT = 8;
  var SPINE_MATCH_REASON = SPINE_SUPPLEMENT_REASON;
  var POJU_MATCH_REASON = POJU_SUPPLEMENT_REASON;
  var SPINE_TITLE_RE = /脊骨|脊椎|整脊|正骨|筋骨|頸椎|胸椎|腰椎|骨盆|骶骨|薦骨|荐骨|椎間盤|骨架|調正|正位|脊柱|骶髂|薦髂|腰骶|尾椎/;
  var SPINE_EXCLUDE_RE = /調正全口牙齒|正骨水|骨盆底肌|骨盆腔炎|慢性骨盆腔炎/;
  var POJU_TITLE_RE = /破局|陣法|局陣/;
  var POJU_GENERAL_RE = /大補元氣|大補元神|大補元精|上熱下寒/;
  var CERVICAL_QUERY_RE = /頭|頸|失眠|睡|眼|目|耳|鼻|喉|咽|暈|肩頸|落枕|視力|耳鳴|偏頭/;
  var THORACIC_QUERY_RE = /心|肺|胃|肝|膽|脾|胸|背|咳|喘|脹|消化|腹|嘔|吐酸|逆流/;
  var LUMBAR_QUERY_RE = /腎|腰|尿|頻尿|婦|經痛|月經|骨盆|腿|腳|足|下肢|坐骨|骶|薦|尾椎|髖/;
  var ORGAN_HINTS = [
    { query: /胃|脹|消化|脾|腹|腸|嘔|逆流|納呆/, title: /胃|消化|脾|腸|腹|脹|納呆|胃潰瘍|十二指腸|胃炎|便秘/ },
    { query: /頭痛|失眠|睡|暈|偏頭/, title: /頭痛|失眠|睡眠|偏頭|頭暈|眩暈/ },
    { query: /眼|目|視/, title: /眼|目|視|乾眼|近視/ },
    { query: /耳|鼻|喉|咽|鼻塞/, title: /耳|鼻|喉|咽|鼻竇|鼻炎/ },
    { query: /咳|喘|肺/, title: /咳|喘|肺|氣管/ },
    { query: /心|胸悶/, title: /心|胸/ },
    { query: /肝|膽/, title: /肝|膽/ },
    { query: /腰|腎|尿|頻尿/, title: /腰|腎|尿|頻尿|膀胱/ },
    { query: /經痛|月經|婦/, title: /經|月經|婦|宮/ }
  ];

  function isHuatuo(product) {
    return productName(product).indexOf("華佗") !== -1;
  }

  function baseTitle(product) {
    return productName(product).replace(/\s*華佗\s*$/, "").replace(/\(\d{8}\)/g, "").trim();
  }

  function isSpineAlignProduct(product) {
    var title = productName(product);
    if (!title || SPINE_EXCLUDE_RE.test(title)) return false;
    return SPINE_TITLE_RE.test(title);
  }

  function isPojuProduct(product) {
    var title = productName(product);
    var category = product.category || "";
    return POJU_TITLE_RE.test(title) || category.indexOf("破局陣法") !== -1;
  }

  function querySegments(norm) {
    var text = String(norm || "");
    var segs = [];
    if (CERVICAL_QUERY_RE.test(text)) segs.push("cervical");
    if (THORACIC_QUERY_RE.test(text)) segs.push("thoracic");
    if (LUMBAR_QUERY_RE.test(text)) segs.push("lumbar");
    if (!segs.length) segs.push("general");
    return segs;
  }

  function spineSegment(product) {
    var text = productName(product) + " " + (product.category || "");
    if (/全身|整條脊椎|整脊/.test(text)) return "general";
    if (/頸|頭|肩頸|落枕/.test(text)) return "cervical";
    if (/胸|膏肓/.test(text)) return "thoracic";
    if (/腰|骨盆|骶|薦|尾椎|坐骨/.test(text)) return "lumbar";
    if (/肩|肘|腕|手|膝|踝|足|髖|五十肩/.test(text)) return "limb";
    return "general";
  }

  function expandedTerms(extracted) {
    var terms = [];
    var seen = Object.create(null);
    function add(term) {
      var value = Zh.normalize(term);
      if (!value || seen[value]) return;
      seen[value] = true;
      terms.push(value);
    }
    ((extracted && extracted.keywords) || []).forEach(function (kw) { add(kw.term || kw); });
    if (extracted && extracted.raw && Search.expandQuery) {
      (Search.expandQuery(extracted.raw).terms || []).forEach(add);
    }
    if (extracted && extracted.norm) add(extracted.norm);
    return terms;
  }

  function organHintScore(product, extracted) {
    var query = String((extracted && extracted.norm) || "");
    var title = productName(product);
    var score = 0;
    for (var i = 0; i < ORGAN_HINTS.length; i++) {
      if (ORGAN_HINTS[i].query.test(query) && ORGAN_HINTS[i].title.test(title)) score += 110;
    }
    return score;
  }

  function keywordOverlap(product, extracted) {
    var title = Zh.normalize(productName(product));
    var desc = product._desc || Zh.normalize(product.desc || "");
    var score = 0;
    var terms = expandedTerms(extracted);
    for (var i = 0; i < terms.length; i++) {
      var term = terms[i];
      if (!term || term.length < 2) continue;
      if (title.indexOf(term) !== -1) score += term.length >= 3 ? 90 : 70;
      else if (desc.indexOf(term) !== -1) score += 16;
    }
    return score;
  }

  function preferGeneralVersion(products) {
    var byBase = Object.create(null);
    for (var i = 0; i < products.length; i++) {
      var product = products[i];
      var key = Zh.normalize(baseTitle(product)) || String(product.id);
      var current = byBase[key];
      if (!current) {
        byBase[key] = product;
        continue;
      }
      if (isHuatuo(current) && !isHuatuo(product)) byBase[key] = product;
      else if (isHuatuo(current) === isHuatuo(product) && product.id > current.id) byBase[key] = product;
    }
    return Object.keys(byBase).map(function (key) { return byBase[key]; });
  }

  function collectCatalogMatches(catalog, excludeBaihua, predicate) {
    var products = (catalog && catalog.products) || [];
    var matched = [];
    for (var i = 0; i < products.length; i++) {
      var product = products[i];
      if (!zoneAllowed(product, excludeBaihua)) continue;
      if (predicate(product)) matched.push(product);
    }
    return preferGeneralVersion(matched);
  }

  function scoreSpineProduct(product, extracted, segments) {
    var score = keywordOverlap(product, extracted);
    var segment = spineSegment(product);
    var title = productName(product);
    if (segments.indexOf(segment) !== -1) score += 140;
    if (segment === "general") score += 80;
    if (segment === "limb" && segments.indexOf("limb") === -1 && score < 70) score -= 140;
    if (segment !== "general" && segment !== "limb" && segments.indexOf(segment) === -1 && score < 70) score -= 50;
    if (/側彎|青少年|空洞|骨齡/.test(title) && keywordOverlap(product, extracted) === 0) score -= 90;
    if (/調正|整脊|正骨|正位|活化整條脊椎/.test(title)) score += 36;
    if ((product.category || "").indexOf("筋骨") !== -1) score += 12;
    if (product.zone === "屏山校正區") score += 20;
    if (!isHuatuo(product)) score += 24;
    score += Math.min(20, Math.floor(Number(product.id) / 800));
    return score;
  }

  function scorePojuProduct(product, extracted) {
    var score = keywordOverlap(product, extracted) + organHintScore(product, extracted);
    var title = productName(product);
    if (POJU_GENERAL_RE.test(title)) score += 36;
    if (/通用/.test(title) && score >= 70) score += 12;
    if ((product.category || "").indexOf("破局陣法") !== -1) score += 16;
    if (product.zone === "屏山校正區") score += 20;
    if (!isHuatuo(product)) score += 12;
    score += Math.min(24, Math.floor(Number(product.id) / 600));
    return score;
  }

  function pickInjected(products, pickedIds, limit, scorer, minScore) {
    var ranked = products.filter(function (product) {
      return !pickedIds[String(product.id)];
    }).map(function (product) {
      return { product: product, score: scorer(product) };
    }).filter(function (row) {
      return minScore == null || row.score >= minScore;
    });
    ranked.sort(function (a, b) {
      if (b.score !== a.score) return b.score - a.score;
      return b.product.id - a.product.id;
    });
    return ranked.slice(0, limit);
  }

  function injectThematicCandidates(catalog, extracted, picked, pickedIds, options) {
    var excludeBaihua = options.excludeBaihua !== false;
    var includeSpine = options.includeSpine !== false;
    var includePoju = options.includePoju !== false;
    var injected = [];

    function append(rows, reason, injectKind) {
      var byId = options.byId || {};
      for (var i = 0; i < rows.length; i++) {
        var product = rows[i].product;
        var id = String(product.id);
        if (pickedIds[id]) continue;
        pickedIds[id] = true;
        var existing = byId[id];
        var keywords = existing && existing.keywords ? existing.keywords.slice() : [];
        var searchReasons = existing && existing.searchReasons ? existing.searchReasons.slice() : [];
        var reasons = existing && existing.reasons ? existing.reasons.slice() : [];
        if (reasons.indexOf("injected") === -1) reasons.push("injected");
        var candidate = toCandidate(product, {
          score: rows[i].score,
          reasons: reasons,
          searchReasons: searchReasons,
          nameHit: !!(existing && existing.nameHit),
          keywords: keywords,
          matchReason: existing && existing.matchReason
            ? appendSupplement(existing.matchReason, reason)
            : reason,
          injected: true,
          injectKind: injectKind
        });
        picked.push(candidate);
        injected.push(candidate);
      }
    }

    if (includeSpine) {
      var segments = querySegments(extracted.norm);
      var spinePool = collectCatalogMatches(catalog, excludeBaihua, isSpineAlignProduct);
      append(pickInjected(spinePool, pickedIds, SPINE_INJECT_LIMIT, function (product) {
        return scoreSpineProduct(product, extracted, segments);
      }, 80), SPINE_MATCH_REASON, "spine");
    }

    if (includePoju) {
      var pojuPool = collectCatalogMatches(catalog, excludeBaihua, isPojuProduct);
      append(pickInjected(pojuPool, pickedIds, POJU_INJECT_LIMIT, function (product) {
        return scorePojuProduct(product, extracted);
      }, 90), POJU_MATCH_REASON, "poju");
    }

    return injected;
  }

  function retrieveCandidates(catalog, query, options) {
    options = options || {};
    var excludeBaihua = options.excludeBaihua !== false;
    var includeSpine = options.includeSpine !== false;
    var includePoju = options.includePoju !== false;
    var limit = Math.max(1, Number(options.limit) || 100);
    var extracted = extractKeywords(query);
    var zone = excludeBaihua ? "屏山校正區" : "全部";
    var nameMatches = findNameMatches(catalog, extracted, excludeBaihua);
    var scored = Object.create(null);

    function consider(product, score, reason, keyword, searchReasons) {
      if (!product || !zoneAllowed(product, excludeBaihua)) return;
      var id = String(product.id);
      var row = scored[id];
      if (!row) {
        row = {
          product: product,
          score: 0,
          reasons: [],
          searchReasons: [],
          keywords: [],
          nameHit: false
        };
        scored[id] = row;
      }
      row.score += score;
      if (reason && row.reasons.indexOf(reason) === -1) row.reasons.push(reason);
      if (keyword && row.keywords.indexOf(keyword) === -1) row.keywords.push(keyword);
      (searchReasons || []).forEach(function (code) {
        if (code && code !== "browse" && row.searchReasons.indexOf(code) === -1) row.searchReasons.push(code);
      });
    }

    for (var n = 0; n < nameMatches.length; n++) {
      var named = nameMatches[n];
      var product = null;
      for (var p = 0; p < catalog.products.length; p++) {
        if (String(catalog.products[p].id) === String(named.id)) {
          product = catalog.products[p];
          break;
        }
      }
      if (!product) continue;
      consider(product, named.score, named.reasons[0] || "name-hit", named.name, named.reasons);
      scored[String(product.id)].nameHit = true;
    }

    var searchTerms = extracted.keywords.map(function (kw) { return kw.term; });
    if (!searchTerms.length && extracted.raw) searchTerms.push(extracted.raw);
    var perKeyword = [];

    for (var t = 0; t < searchTerms.length; t++) {
      var term = searchTerms[t];
      var outcome = Search.searchProducts(catalog, term, { zone: zone, limit: 36 });
      var bucket = [];
      for (var r = 0; r < outcome.results.length; r++) {
        var item = outcome.results[r];
        var rankBonus = Math.max(0, 36 - r) * 40;
        var titleBonus = 0;
        var titleNorm = item.product._title || "";
        var termNorm = Zh.normalize(term);
        if (termNorm && titleNorm === termNorm) titleBonus = 120000;
        else if (termNorm && titleNorm.indexOf(termNorm) === 0) titleBonus = 50000;
        else if (termNorm && titleNorm.indexOf(termNorm) !== -1) titleBonus = 24000;
        consider(item.product, item.score + rankBonus + titleBonus, "keyword", term, item.reasons);
        bucket.push({
          product: item.product,
          titleHit: titleBonus > 0,
          score: item.score + titleBonus
        });
      }
      bucket.sort(function (a, b) {
        if (a.titleHit !== b.titleHit) return a.titleHit ? -1 : 1;
        return b.score - a.score;
      });
      perKeyword.push(bucket.map(function (row) { return row.product; }));
    }

    if (extracted.raw) {
      var full = Search.searchProducts(catalog, extracted.raw, { zone: zone, limit: 24 });
      for (var f = 0; f < full.results.length; f++) {
        consider(full.results[f].product, Math.round(full.results[f].score * 0.15), "full-query", extracted.raw, full.results[f].reasons);
      }
    }

    var merged = Object.keys(scored).map(function (id) {
      var row = scored[id];
      var coverage = row.keywords.length;
      var score = row.score + coverage * 8000;
      if (row.nameHit) score += 200000;
      if (String(productName(row.product)).indexOf("華佗") !== -1) score -= 1200;
      var extractedTerms = extracted.keywords.map(function (kw) { return kw.term; });
      var displayKeywords = row.keywords.filter(function (kw) {
        if (!kw) return false;
        if (extracted.raw && kw === extracted.raw && extracted.raw.length > 12) return false;
        return extractedTerms.indexOf(kw) !== -1 || /^\d+$/.test(kw);
      });
      if (!displayKeywords.length) {
        displayKeywords = row.keywords.filter(function (kw) {
          return !(extracted.raw && kw === extracted.raw && extracted.raw.length > 12);
        });
      }
      return toCandidate(row.product, {
        score: score,
        reasons: row.reasons.concat(row.searchReasons),
        searchReasons: row.searchReasons,
        nameHit: row.nameHit,
        keywords: row.keywords,
        matchReason: formatMatchReason({
          keywords: displayKeywords,
          searchReasons: row.searchReasons,
          reasons: row.reasons,
          nameHit: row.nameHit
        })
      });
    });

    merged.sort(function (a, b) {
      if (a.nameHit !== b.nameHit) return a.nameHit ? -1 : 1;
      if (b.score !== a.score) return b.score - a.score;
      return b.id - a.id;
    });

    var byId = Object.create(null);
    merged.forEach(function (item) { byId[String(item.id)] = item; });
    var picked = [];
    var pickedIds = Object.create(null);
    function take(item) {
      if (!item || pickedIds[String(item.id)] || picked.length >= limit) return;
      pickedIds[String(item.id)] = true;
      picked.push(item);
    }

    merged.filter(function (item) { return item.nameHit; }).forEach(take);

    var quota = Math.max(6, Math.ceil(limit / Math.max(searchTerms.length, 1)));
    for (var k = 0; k < perKeyword.length; k++) {
      var taken = 0;
      for (var b = 0; b < perKeyword[k].length && taken < quota; b++) {
        var before = picked.length;
        take(byId[String(perKeyword[k][b].id)]);
        if (picked.length > before) taken += 1;
      }
    }
    merged.forEach(take);

    var injected = injectThematicCandidates(catalog, extracted, picked, pickedIds, {
      excludeBaihua: excludeBaihua,
      includeSpine: includeSpine,
      includePoju: includePoju,
      byId: byId
    });

    picked.forEach(function (item) {
      var product = {
        id: item.id,
        title: item.title || item.name,
        name: item.name,
        category: item.category || item.time || ""
      };
      if (includeSpine && isSpineAlignProduct(product)) {
        item.matchReason = appendSupplement(item.matchReason, SPINE_SUPPLEMENT_REASON);
      }
      if (includePoju && isPojuProduct(product)) {
        item.matchReason = appendSupplement(item.matchReason, POJU_SUPPLEMENT_REASON);
      }
    });

    var candidates = picked;
    var nameOnly = candidates.filter(function (item) { return item.nameHit; });
    var symptomOnly = candidates.filter(function (item) { return !item.nameHit; });

    return {
      query: extracted,
      keywords: extracted.keywords,
      excludeBaihua: excludeBaihua,
      includeSpine: includeSpine,
      includePoju: includePoju,
      limit: limit,
      nameMatches: nameMatches.slice(0, limit),
      candidates: candidates,
      symptomCandidates: symptomOnly,
      injectedCandidates: injected,
      total: merged.length,
      candidateCount: candidates.length,
      nameMatchCount: nameOnly.length
    };
  }

  function candidatesForModel(candidates) {
    return (candidates || []).map(function (item) {
      return {
        id: item.id,
        name: item.name,
        zone: item.zone,
        time: item.time || item.category || "",
        desc: item.desc || ""
      };
    });
  }

  return {
    extractKeywords: extractKeywords,
    retrieveCandidates: retrieveCandidates,
    candidatesForModel: candidatesForModel,
    conciseDesc: conciseDesc,
    findNameMatches: findNameMatches,
    toCandidate: toCandidate,
    formatMatchReason: formatMatchReason,
    isSpineAlignProduct: isSpineAlignProduct,
    isPojuProduct: isPojuProduct
  };
});
