(function () {
  var PAGE_SIZE = 30;
  var state = {
    catalog: null,
    zone: "全部",
    query: "",
    shown: PAGE_SIZE,
    results: [],
    expanded: null
  };

  var els = {
    form: document.getElementById("search-form"),
    input: document.getElementById("q"),
    zoneChips: document.getElementById("zone-chips"),
    symptomChips: document.getElementById("symptom-chips"),
    status: document.getElementById("status"),
    results: document.getElementById("results"),
    moreWrap: document.getElementById("more-wrap"),
    moreBtn: document.getElementById("more-btn"),
    catalogMeta: document.getElementById("catalog-meta"),
    resultMeta: document.getElementById("result-meta"),
    footerUpdated: document.getElementById("footer-updated"),
    toast: document.getElementById("toast")
  };

  function formatUpdated(value) {
    if (!value) return "資料更新時間：未知";
    return "資料更新時間：" + value + "（台北時間）";
  }

  function showToast(message) {
    els.toast.textContent = message;
    els.toast.classList.add("show");
    clearTimeout(showToast._t);
    showToast._t = setTimeout(function () {
      els.toast.classList.remove("show");
    }, 1600);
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

  function escapeHtml(str) {
    return String(str)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function renderSymptomChips() {
    var quick = (window.PscureSynonyms && window.PscureSynonyms.QUICK) || [];
    els.symptomChips.innerHTML = quick.map(function (label) {
      return '<button class="chip" type="button" data-symptom="' + escapeHtml(label) + '">' + escapeHtml(label) + "</button>";
    }).join("");
  }

  function setActiveZone(zone) {
    state.zone = zone;
    Array.prototype.forEach.call(els.zoneChips.querySelectorAll(".chip"), function (btn) {
      btn.classList.toggle("active", btn.getAttribute("data-zone") === zone);
    });
  }

  function setActiveSymptom(label) {
    Array.prototype.forEach.call(els.symptomChips.querySelectorAll(".chip"), function (btn) {
      btn.classList.toggle("active", btn.getAttribute("data-symptom") === label);
    });
  }

  function productById(id) {
    var products = (state.catalog && state.catalog.products) || [];
    for (var i = 0; i < products.length; i++) {
      if (String(products[i].id) === String(id)) return products[i];
    }
    return null;
  }

  function cardHtml(item) {
    var p = item.product;
    var expanded = state.expanded;
    var titleHtml = expanded && expanded.norm
      ? window.PscureSearch.highlightHtml(p.title, expanded)
      : escapeHtml(p.title);
    var view = window.PscureSearch.buildDescView(p.desc, expanded);
    var zoneClass = p.zone === "百花齊放區" ? "badge zone-b" : "badge";
    return (
      '<article class="card" data-id="' + p.id + '">' +
        '<div class="card-top"><div>' +
          '<div class="pid">編號 ' + p.id + "</div>" +
          "<h2>" + titleHtml + "</h2>" +
          '<div class="badges">' +
            '<span class="' + zoneClass + '">' + escapeHtml(p.zone) + "</span>" +
            (p.category ? '<span class="badge">' + escapeHtml(p.category) + "</span>" : "") +
          "</div>" +
        "</div></div>" +
        '<p class="desc' + (view.canExpand ? " collapsed" : "") + '">' +
          (view.canExpand ? view.collapsedHtml : view.fullHtml) +
        "</p>" +
        '<div class="card-actions">' +
          (view.canExpand ? '<button class="ghost-btn toggle-desc" type="button">展開說明</button>' : "") +
          '<button class="copy-btn" type="button" data-copy="' + escapeHtml(p.id + " " + p.title) + '">複製編號與品名</button>' +
          '<a class="link-btn" href="' + escapeHtml(p.url) + '" target="_blank" rel="noopener noreferrer">開啟商品頁</a>' +
        "</div>" +
      "</article>"
    );
  }

  function render() {
    if (!state.catalog) return;
    var query = state.query.trim();
    var browsing = !query;
    var outcome = window.PscureSearch.searchProducts(state.catalog, query, { zone: state.zone });
    state.results = outcome.results;
    state.expanded = outcome.query;

    if (browsing && state.zone === "全部") {
      els.status.textContent = "請輸入症狀、穴位、證型或商品編號，或點選常見症狀。";
      els.resultMeta.textContent = "";
      els.results.innerHTML = '<div class="empty">可先試試「流鼻水」、「失眠」、「頭痛」，或直接輸入商品編號。</div>';
      els.moreWrap.hidden = true;
      return;
    }

    var visible = state.results.slice(0, state.shown);
    if (!state.results.length) {
      els.status.textContent = "找不到符合的商品，可改用較短的關鍵字或切換分區。";
      els.resultMeta.textContent = "0 筆";
      els.results.innerHTML = '<div class="empty">沒有符合「' + escapeHtml(query || state.zone) + '」的結果。</div>';
      els.moreWrap.hidden = true;
      return;
    }

    els.status.textContent = browsing
      ? ("目前顯示「" + state.zone + "」商品，可再輸入症狀縮小範圍。")
      : ("「" + query + "」的查詢結果");
    els.resultMeta.textContent = state.results.length + " 筆";
    els.results.innerHTML = visible.map(cardHtml).join("");
    els.moreWrap.hidden = visible.length >= state.results.length;
  }

  function runSearch(query) {
    state.query = query;
    state.shown = PAGE_SIZE;
    setActiveSymptom(query);
    render();
  }

  function bindEvents() {
    els.form.addEventListener("submit", function (ev) {
      ev.preventDefault();
      runSearch(els.input.value);
    });
    els.input.addEventListener("input", function () {
      runSearch(els.input.value);
    });
    els.zoneChips.addEventListener("click", function (ev) {
      var btn = ev.target.closest("[data-zone]");
      if (!btn) return;
      setActiveZone(btn.getAttribute("data-zone"));
      state.shown = PAGE_SIZE;
      render();
    });
    els.symptomChips.addEventListener("click", function (ev) {
      var btn = ev.target.closest("[data-symptom]");
      if (!btn) return;
      var label = btn.getAttribute("data-symptom");
      els.input.value = label;
      runSearch(label);
    });
    els.moreBtn.addEventListener("click", function () {
      state.shown += PAGE_SIZE;
      render();
    });
    els.results.addEventListener("click", function (ev) {
      var toggle = ev.target.closest(".toggle-desc");
      if (toggle) {
        var card = toggle.closest(".card");
        var desc = card.querySelector(".desc");
        var collapsed = desc.classList.toggle("collapsed");
        var product = productById(card.getAttribute("data-id"));
        if (product) {
          var view = window.PscureSearch.buildDescView(product.desc, state.expanded);
          desc.innerHTML = collapsed ? view.collapsedHtml : view.fullHtml;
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

  function boot() {
    renderSymptomChips();
    bindEvents();
    fetch("data/products.json", { cache: "no-cache" })
      .then(function (res) {
        if (!res.ok) throw new Error("HTTP " + res.status);
        return res.json();
      })
      .then(function (payload) {
        state.catalog = window.PscureSearch.prepareCatalog(payload);
        var updated = formatUpdated(payload.updatedAt);
        els.catalogMeta.textContent = "共 " + state.catalog.count + " 項商品";
        els.footerUpdated.textContent = updated;
        var params = new URLSearchParams(location.search);
        var initial = params.get("q") || "";
        if (initial) {
          els.input.value = initial;
          runSearch(initial);
        } else {
          render();
        }
      })
      .catch(function (err) {
        els.catalogMeta.textContent = "商品資料載入失敗";
        els.results.innerHTML = '<div class="error">無法載入 data/products.json，請稍後再試。<br>' + escapeHtml(err.message) + "</div>";
      });
  }

  boot();
})();
