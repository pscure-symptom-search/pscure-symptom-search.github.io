/* Client-side symptom search: 繁簡互通, synonym expansion, ranked matching. */
(function (root, factory) {
  if (typeof module === "object" && module.exports) {
    module.exports = factory(require("./zh.js"), require("./synonyms.js"));
  } else {
    root.PscureSearch = factory(root.PscureZh, root.PscureSynonyms);
  }
})(typeof self !== "undefined" ? self : this, function (Zh, Syn) {
  var PRODUCT_URL = "https://www.pscure.co/index.php/shop/content/show/id/";

  function productUrl(id) {
    return PRODUCT_URL + id + ".html";
  }

  function unpack(row) {
    if (Array.isArray(row)) {
      return {
        id: row[0],
        title: row[1] || "",
        zone: row[2] || "",
        category: row[3] || "",
        desc: row[4] || "",
        url: productUrl(row[0])
      };
    }
    return {
      id: row.id,
      title: row.title || row["品名"] || "",
      zone: row.zone || row["分區"] || "",
      category: row.category || row["分類"] || "",
      desc: row.desc || row["說明"] || "",
      url: row.url || row["商品網址"] || productUrl(row.id)
    };
  }

  function prepareCatalog(payload) {
    var rows = (payload && payload.products) || [];
    var products = rows.map(function (row) {
      var p = unpack(row);
      p._id = String(p.id);
      p._title = Zh.normalize(p.title);
      p._category = Zh.normalize(p.category);
      p._desc = Zh.normalize(p.desc);
      p._zone = p.zone;
      return p;
    });
    return {
      updatedAt: payload.updatedAt || "",
      timezone: payload.timezone || "Asia/Taipei",
      count: payload.count || products.length,
      zones: payload.zones || {},
      products: products
    };
  }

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

  function expandQuery(query) {
    var raw = String(query || "").trim();
    var norm = Zh.normalize(raw);
    var terms = [];
    if (norm) terms.push(norm);

    var groups = Syn.GROUPS || [];
    for (var g = 0; g < groups.length; g++) {
      var group = groups[g].map(function (term) { return Zh.normalize(term); }).filter(Boolean);
      var hit = false;
      for (var i = 0; i < group.length; i++) {
        var term = group[i];
        if (!term) continue;
        if (norm === term || (norm.length >= 2 && (norm.indexOf(term) !== -1 || term.indexOf(norm) !== -1))) {
          hit = true;
          break;
        }
      }
      if (hit) {
        for (var j = 0; j < group.length; j++) terms.push(group[j]);
      }
    }
    return {
      raw: raw,
      norm: norm,
      isId: /^\d+$/.test(raw),
      terms: unique(terms)
    };
  }

  function includesAny(haystack, terms) {
    if (!haystack) return 0;
    var hits = 0;
    for (var i = 0; i < terms.length; i++) {
      if (terms[i] && haystack.indexOf(terms[i]) !== -1) hits += 1;
    }
    return hits;
  }

  function scoreProduct(product, expanded) {
    var score = 0;
    var reasons = [];
    var q = expanded.norm;
    var terms = expanded.terms;
    var synonyms = terms.filter(function (t) { return t !== q; });

    if (expanded.isId && product._id === expanded.raw) {
      score += 1000000;
      reasons.push("id-exact");
    } else if (expanded.isId && product._id.indexOf(expanded.raw) === 0) {
      score += 120000;
      reasons.push("id-prefix");
    }

    if (q) {
      if (product._title === q) {
        score += 200000;
        reasons.push("title-exact");
      } else if (product._title.indexOf(q) === 0) {
        score += 80000;
        reasons.push("title-prefix");
      } else if (product._title.indexOf(q) !== -1) {
        score += 40000;
        reasons.push("title-partial");
      }

      var synTitle = includesAny(product._title, synonyms);
      if (synTitle) {
        score += 12000 + synTitle * 400;
        reasons.push("title-synonym");
      }

      if (product._desc && product._desc.indexOf(q) !== -1) {
        score += 3000;
        reasons.push("desc-query");
      }
      var synDesc = includesAny(product._desc, synonyms);
      if (synDesc) {
        score += 900 + synDesc * 80;
        reasons.push("desc-synonym");
      }

      if (product._category && product._category.indexOf(q) !== -1) {
        score += 1500;
        reasons.push("category-query");
      } else if (includesAny(product._category, synonyms)) {
        score += 500;
        reasons.push("category-synonym");
      }
    }

    return { score: score, reasons: reasons };
  }

  function escapeHtml(str) {
    return String(str)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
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

  function labelMatches(text, expanded) {
    var info = Zh.normalizeWithMap(text);
    var labels = new Array(info.origChars.length);
    for (var i = 0; i < labels.length; i++) labels[i] = null;
    if (!expanded || !expanded.norm) {
      return { info: info, labels: labels };
    }

    var query = expanded.norm;
    var synonyms = (expanded.terms || []).filter(function (term) {
      return term && term !== query;
    });
    var synRanges = collectMappedRanges(info, synonyms);
    for (var s = 0; s < synRanges.length; s++) {
      paintRange(labels, synRanges[s], "syn", true);
    }
    var directRanges = collectMappedRanges(info, [query]);
    for (var d = 0; d < directRanges.length; d++) {
      paintRange(labels, directRanges[d], "direct", false);
    }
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

  function highlightHtml(text, expanded) {
    var labeled = labelMatches(String(text == null ? "" : text), expanded);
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

  function collapsedWindow(text, expanded) {
    var labeled = labelMatches(text, expanded);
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

  function buildDescView(desc, expanded) {
    var raw = String(desc == null ? "" : desc).trim();
    if (!raw) {
      var empty = "（此商品尚無公開說明）";
      return {
        fullHtml: escapeHtml(empty),
        collapsedHtml: escapeHtml(empty),
        canExpand: false
      };
    }
    var fullHtml = highlightHtml(raw, expanded);
    var canExpand = raw.length > 72 || raw.indexOf("\n") !== -1;
    var collapsedHtml = fullHtml;
    if (expanded && expanded.norm) {
      var snip = collapsedWindow(raw, expanded);
      if (snip.shifted) {
        var flat = snip.text.replace(/\s+/g, " ").trim();
        collapsedHtml =
          (snip.prefix ? "…" : "") +
          highlightHtml(flat, expanded) +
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

  function searchProducts(catalog, query, options) {
    options = options || {};
    var zone = options.zone || "全部";
    var limit = options.limit || 0;
    var products = catalog.products || [];
    var expanded = expandQuery(query);
    var results = [];

    for (var i = 0; i < products.length; i++) {
      var p = products[i];
      if (zone && zone !== "全部" && p.zone !== zone) continue;

      if (!expanded.norm && !expanded.isId) {
        results.push({ product: p, score: 0, reasons: ["browse"] });
        continue;
      }

      var ranked = scoreProduct(p, expanded);
      if (ranked.score > 0) {
        results.push({ product: p, score: ranked.score, reasons: ranked.reasons });
      }
    }

    results.sort(function (a, b) {
      if (b.score !== a.score) return b.score - a.score;
      return b.product.id - a.product.id;
    });

    if (limit > 0) results = results.slice(0, limit);
    return {
      query: expanded,
      total: results.length,
      results: results
    };
  }

  return {
    productUrl: productUrl,
    unpack: unpack,
    prepareCatalog: prepareCatalog,
    expandQuery: expandQuery,
    scoreProduct: scoreProduct,
    searchProducts: searchProducts,
    escapeHtml: escapeHtml,
    highlightHtml: highlightHtml,
    buildDescView: buildDescView
  };
});
