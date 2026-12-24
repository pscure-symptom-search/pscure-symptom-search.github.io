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
    searchProducts: searchProducts
  };
});
