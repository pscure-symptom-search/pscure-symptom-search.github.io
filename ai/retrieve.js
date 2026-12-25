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
      nameHit: !!extra.nameHit,
      keywords: extra.keywords || []
    };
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

  function retrieveCandidates(catalog, query, options) {
    options = options || {};
    var excludeBaihua = options.excludeBaihua !== false;
    var limit = Math.max(1, Number(options.limit) || 100);
    var extracted = extractKeywords(query);
    var zone = excludeBaihua ? "屏山校正區" : "全部";
    var nameMatches = findNameMatches(catalog, extracted, excludeBaihua);
    var scored = Object.create(null);

    function consider(product, score, reason, keyword) {
      if (!product || !zoneAllowed(product, excludeBaihua)) return;
      var id = String(product.id);
      var row = scored[id];
      if (!row) {
        row = {
          product: product,
          score: 0,
          reasons: [],
          keywords: [],
          nameHit: false
        };
        scored[id] = row;
      }
      row.score += score;
      if (reason && row.reasons.indexOf(reason) === -1) row.reasons.push(reason);
      if (keyword && row.keywords.indexOf(keyword) === -1) row.keywords.push(keyword);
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
      consider(product, named.score, named.reasons[0] || "name-hit", named.name);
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
        consider(item.product, item.score + rankBonus + titleBonus, "keyword", term);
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
        consider(full.results[f].product, Math.round(full.results[f].score * 0.15), "full-query", extracted.raw);
      }
    }

    var merged = Object.keys(scored).map(function (id) {
      var row = scored[id];
      var coverage = row.keywords.length;
      var score = row.score + coverage * 8000;
      if (row.nameHit) score += 200000;
      if (String(productName(row.product)).indexOf("華佗") !== -1) score -= 1200;
      return toCandidate(row.product, {
        score: score,
        reasons: row.reasons,
        nameHit: row.nameHit,
        keywords: row.keywords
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

    var candidates = picked;
    var nameOnly = candidates.filter(function (item) { return item.nameHit; });
    var symptomOnly = candidates.filter(function (item) { return !item.nameHit; });

    return {
      query: extracted,
      keywords: extracted.keywords,
      excludeBaihua: excludeBaihua,
      limit: limit,
      nameMatches: nameMatches.slice(0, limit),
      candidates: candidates,
      symptomCandidates: symptomOnly,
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
    findNameMatches: findNameMatches
  };
});
