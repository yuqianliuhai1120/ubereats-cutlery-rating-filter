(() => {
  const CACHE_DAYS = 30;
  const DEFAULTS = { gKey: "", minRating: 0, region: "東京", monthlyCap: 0, filterOn: true };
  const CARD_TIMEOUT_MS = 2500;
  const PRELOAD_FAILSAFE_MS = 4000;
  const MAX_INFLIGHT = 2;
  // 便利店不过滤，也不查 API（手动点「不喜欢」仍可隐藏）
  const KONBINI = /セブン.?イレブン|7.?eleven|seven.?eleven|ファミリーマート|ファミマ|family.?mart|ローソン|lawson|ミニストップ|ministop|デイリーヤマザキ|ヤマザキショップ|daily.?yamazaki|ニューデイズ|newdays|セイコーマート|seicomart|ポプラ|生活彩家|セーブオン|コミュニティ・?ストア/i;

  let S = null;
  let ratingOn = false;
  let settingsReady = false;
  let localReady = false;
  let localBag = Object.create(null);
  let usage = 0;
  let blocked = {};
  let showBlocked = false;
  let blockedReady = false;

  let observed = new WeakSet();
  let queued = new WeakSet();
  function observedReset() { observed = new WeakSet(); queued = new WeakSet(); }
  const pendingTimers = new WeakMap();
  const firstSeenAt = new WeakMap();
  const q = [];
  let inflight = 0;
  let preloadTimer = 0;
  let lastPath = location.pathname;
  let scanScheduled = false;
  // 1.3.4 性能：缓存店卡、跳过已定案的卡、只处理新增节点，避免每次 DOM 变化都全页重扫
  const STORE_SEL = 'a[href*="/store/"]';
  const DIALOG_SEL = '[role="dialog"], [aria-modal="true"], [data-baseweb="modal"], [data-baseweb="drawer"]';
  let gen = 1;                       // 设置 / 拉黑变化时 +1，所有卡重新判定
  const cardCache = new WeakMap();   // a -> card
  const sizeOk = new WeakSet();      // 已布局且尺寸合格的店卡，不再读 getBoundingClientRect
  const posChecked = new WeakSet();  // 已检查过 position 的店卡
  const doneState = new WeakMap();   // a -> { gen, card, cls }
  const inView = new WeakSet();      // IntersectionObserver 维护，替代逐张 getBoundingClientRect
  let scMemo = null;                 // 同一批处理内 safeCard 结果复用
  let fullScanTimer = 0;
  let lastFullScan = 0;
  let slugWaitTimer = 0;
  let blockedNamesFor = null, blockedNames = new Set();
  // 1.3.5：点击 / 输入时让路；大批量处理拆成小块放到空闲时间；预加载判断不再全页查询
  const pendingCards = new Set();    // 带 data-kh-pending 的店卡
  const workQ = [];                  // 待处理的店铺链接
  const workSet = new Set();
  let workScheduled = false;
  let interactUntil = 0;
  let sawStoreLink = false;
  let preloadCheckQueued = false;
  const SYNC_BUDGET_MS = 6;          // DOM 变动回调里同步处理的时间上限
  const IDLE_SLICE_MS = 8;
  const FULL_SCAN_EVERY_MS = 2000;
  const onUserInput = e => { if (e.isTrusted) interactUntil = performance.now() + 500; };
  window.addEventListener("pointerdown", onUserInput, { capture: true, passive: true });
  window.addEventListener("keydown", onUserInput, { capture: true, passive: true });
  window.addEventListener("wheel", onUserInput, { capture: true, passive: true });
  window.addEventListener("touchstart", onUserInput, { capture: true, passive: true });
  const busy = () => performance.now() < interactUntil;

  const style = document.createElement("style");
  style.setAttribute("data-kh", "rating-filter");
  style.textContent = `
    html.kh-preload [data-kh-pending],[data-kh-pending]{visibility:hidden!important}
    .kh-g-hidden{display:none!important}
    .kh-blocked{display:none!important}
    .kh-blocked-dim{opacity:.35;filter:grayscale(.4)}
    .kh-card{isolation:isolate}
    .kh-g-badge{position:absolute;top:8px;left:8px;z-index:2;background:#06c167;color:#fff;
      font:700 12px/1 "UberMove","UberMoveText",-apple-system,sans-serif;padding:6px 9px;border-radius:999px;
      box-shadow:0 2px 6px rgba(0,0,0,.25);text-decoration:none;letter-spacing:.2px}
    .kh-g-badge:hover{background:#05a357}
    .kh-g-badge b{color:#fff;opacity:.85;margin-right:2px}
    .kh-g-badge.kh-g-wait,.kh-g-badge.kh-g-fail,.kh-g-badge.kh-g-cap,.kh-g-badge.kh-g-daily{background:#5c5c5c}
    .kh-g-badge.kh-g-wait:hover,.kh-g-badge.kh-g-fail:hover,.kh-g-badge.kh-g-cap:hover,.kh-g-badge.kh-g-daily:hover{background:#4a4a4a}
    .kh-block-btn,.kh-unblock-btn{position:absolute;top:8px;right:8px;z-index:3;border:none;cursor:pointer;
      font:700 11px/1 "UberMove","UberMoveText",-apple-system,sans-serif;padding:6px 8px;border-radius:999px;
      box-shadow:0 2px 6px rgba(0,0,0,.25);color:#fff;letter-spacing:.2px}
    .kh-block-btn{background:rgba(0,0,0,.55)}
    .kh-block-btn:hover{background:#c0392b}
    .kh-unblock-btn{background:#06c167}
    .kh-unblock-btn:hover{background:#05a357}
    html.kh-ovl .kh-g-badge,html.kh-ovl .kh-block-btn,html.kh-ovl .kh-unblock-btn{visibility:hidden!important}`;
  document.documentElement.appendChild(style);

  // 1.3.9：店卡加 isolation，徽章/✕ 留在店卡自己的层里，Uber 的搜索下拉、弹窗自然盖在上面。
  // 兜底：搜索框（下拉）获得焦点时也先藏起来。只听 focusin/focusout，不扫 DOM。
  const OVL_INPUT = 'input[role="combobox"],input[type="search"],input[aria-autocomplete],input[aria-haspopup="listbox"]';
  const isOvlInput = t => !!(t && t.matches && t.matches(OVL_INPUT));
  document.addEventListener("focusin", e => { if (isOvlInput(e.target)) document.documentElement.classList.add("kh-ovl"); }, true);
  document.addEventListener("focusout", e => {
    if (!isOvlInput(e.target)) return;
    setTimeout(() => { if (!isOvlInput(document.activeElement)) document.documentElement.classList.remove("kh-ovl"); }, 150);
  }, true);

  // 1.3.7：只在店铺列表页（首页 feed、搜索、分类）工作；店铺页、商品窗、购物车、结账等一律不碰
  const LIST_PATH = /^\/(?:[a-z]{2}(?:-[a-z]{2})?\/)*(?:(?:feed|search|category|categories|near-me|cuisine|dishes|tags?|brand|city)(?:\/.*)?)?$/i;
  const isListPage = (path = location.pathname) => { const p = path.replace(/\/+$/, "") || "/"; return LIST_PATH.test(p) || LIST_PATH.test(p + "/"); };
  const onStorePage = (path = location.pathname) => !isListPage(path);

  function monthKey() {
    const d = new Date();
    return `usage-${d.getFullYear()}-${d.getMonth() + 1}`;
  }

  function norm(s) {
    return (s || "").normalize("NFKC").toLowerCase().replace(/[…⋯]+|\.{2,}/g, "").replace(/[\s・\-‐－_()（）\[\]【】「」'"&.,!！?？]/g, "");
  }

  function cacheKeys(name, slug) {
    const keys = [];
    if (slug) keys.push("gs:" + slug);
    if (name) keys.push("g:" + norm(name));
    return keys;
  }

  function firstLine(s) {
    return (s || "").replace(/\s+/g, " ").trim();
  }

  function formatResumeAt(ms) {
    const d = new Date(ms);
    const pad = n => String(n).padStart(2, "0");
    return `${d.getMonth() + 1}/${d.getDate()} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
  }

  function nameFromSlug(slug) {
    if (!slug) return "";
    const part = slug.split("/")[0] || "";
    try { return firstLine(decodeURIComponent(part).replace(/-/g, " ")); }
    catch { return firstLine(part.replace(/-/g, " ")); }
  }

  function storeKey(a) {
    try {
      const path = (a.pathname || new URL(a.getAttribute("href") || a.href, location.origin).pathname).replace(/\/+$/, "");
      const i = path.toLowerCase().indexOf("/store/");
      if (i >= 0) return decodeURIComponent(path.slice(i + 7));
    } catch {}
    return "";
  }

  function bestName(cands) {
    const raw = cands.map(firstLine).filter(Boolean);
    const complete = raw.filter(s => !/[…⋯]|\.{2,}/.test(s));
    const pool = complete.length ? complete : raw.map(s => s.replace(/[…⋯]+|\.{2,}/g, " ").replace(/\s+/g, " ").trim()).filter(Boolean);
    pool.sort((x, y) => y.length - x.length);
    return pool[0] || "";
  }

  // 优先用标题 / title / aria-label 的全名；不要用更长的英文 slug 盖过日文店名
  function visibleName(a) {
    const h = a.querySelector("h3, h2, h4");
    const heading = h ? [h.getAttribute("title"), h.getAttribute("aria-label"), h.textContent] : [];
    const extras = [a.getAttribute("title"), a.getAttribute("aria-label")];
    const img = a.querySelector("img[alt]");
    if (img) extras.push(img.getAttribute("alt"));
    const fromHeading = bestName(heading);
    const fromExtras = bestName(extras);
    if (fromHeading) {
      if (fromExtras && fromExtras.length > fromHeading.length && fromExtras.includes(fromHeading)) return fromExtras.slice(0, 200);
      return fromHeading.slice(0, 200);
    }
    return (fromExtras || "").slice(0, 200);
  }

  function lookupName(a) {
    const vis = visibleName(a);
    if (vis) return vis;
    const slugName = nameFromSlug(storeKey(a));
    if (!slugName) return "";
    // 店名还没渲染时先等一会儿，避免用英文 slug 去查 API
    const t0 = firstSeenAt.get(a);
    if (!t0) { firstSeenAt.set(a, Date.now()); scheduleSlugRetry(); return ""; }
    if (Date.now() - t0 < 1200) { scheduleSlugRetry(); return ""; }
    return slugName.slice(0, 200);
  }

  function storeName(a) {
    return visibleName(a) || nameFromSlug(storeKey(a));
  }

  function scheduleSlugRetry() {
    if (slugWaitTimer) return;
    slugWaitTimer = setTimeout(() => { slugWaitTimer = 0; scheduleFullScan(true); }, 1300);
  }

  function isBlocked(a) {
    const id = storeKey(a);
    if (id && blocked[id]) return true;
    const name = storeName(a);
    if (!name) return false;
    if (blockedNamesFor !== blocked) {
      blockedNamesFor = blocked;
      blockedNames = new Set(Object.values(blocked).map(v => v && v.name).filter(Boolean));
    }
    return blockedNames.has(name);
  }

  function isKonbiniName(name) {
    return !!(name && KONBINI.test(name.normalize("NFKC")));
  }

  // 店卡 = 只包含这一个店铺链接的最外层祖先
  // el 里的店铺链接是否都指向同一家（遇到第二家立刻停）
  // 用 live HTMLCollection 逐个看，遇到别家就停；querySelectorAll 会先把整个列表的链接全收集一遍
  function singleStore(el, path) {
    const list = el.getElementsByTagName("a");
    for (let i = 0, x; (x = list[i]); i++) {
      const h = x.getAttribute("href");
      if (!h || h.indexOf("/store/") < 0) continue;
      if (x.pathname !== path) return false;
    }
    return true;
  }

  // 店卡变了（比如原先只有一张卡的容器后来塞进了别的店），把旧元素上我们加的东西清掉
  function cleanStaleCard(el) {
    if (!el || !el.isConnected) return;
    el.classList.remove("kh-g-hidden", "kh-blocked", "kh-blocked-dim");
    el.removeAttribute("data-kh-pending");
    delete el.dataset.khGDone;
    delete el.dataset.khGName;
    for (const c of [...el.children]) if (isOurNode(c)) c.remove();
  }

  function cardOf(a) {
    const path = a.pathname;
    const cached = cardCache.get(a);
    if (cached && cached.isConnected && cached.contains(a) && (cached === a || singleStore(cached, path))) return cached;
    let el = a, best = a;
    for (let i = 0; i < 6 && el.parentElement; i++) {
      el = el.parentElement;
      if (!singleStore(el, path)) break;
      best = el;
    }
    if (cached && cached !== best) cleanStaleCard(cached);
    cardCache.set(a, best);
    return best;
  }

  function safeCardRaw(a) {
    if (onStorePage()) return null;
    if (a.closest(DIALOG_SEL)) return null;
    const card = cardOf(a);
    if (!sizeOk.has(card)) {
      const rect = card.getBoundingClientRect();
      // 尚未布局时宽高为 0，仍当作店卡先藏起来，避免首屏闪原卡片
      if ((rect.height > 700) || (rect.width > 900)) return null;
      if (rect.height > 0) sizeOk.add(card);
    }
    if (card.querySelector("form, input, button[type=submit]")) return null;
    return card;
  }

  function safeCard(a) {
    if (scMemo && scMemo.has(a)) return scMemo.get(a);
    const r = safeCardRaw(a);
    if (scMemo) scMemo.set(a, r);
    return r;
  }

  function withMemo(fn) {
    const outer = scMemo;
    if (!outer) scMemo = new Map();
    try { return fn(); } finally { if (!outer) scMemo = null; }
  }

  function ensurePos(card) {
    if (posChecked.has(card)) return;
    posChecked.add(card);
    if (getComputedStyle(card).position === "static") card.style.position = "relative";
    if (!card.classList.contains("kh-card")) card.classList.add("kh-card");
  }

  function setBadge(card, kind, r) {
    let b = card.querySelector(".kh-g-badge");
    if (!b) {
      b = document.createElement("a");
      b.className = "kh-g-badge";
      b.addEventListener("click", e => {
        if (!b.getAttribute("href") || b.getAttribute("href") === "#") e.preventDefault();
        e.stopPropagation();
      }, true);
      ensurePos(card);
      card.appendChild(b);
    }
    b.classList.remove("kh-g-wait", "kh-g-fail", "kh-g-cap", "kh-g-daily");
    if (kind === "ok") {
      const html = `<b>G</b> ${Number(r.rating).toFixed(1)} (${r.count})`;
      const title = `Google: ${r.gName}`;
      if (b.innerHTML === html && b.title === title && b.className === "kh-g-badge") return;
      b.href = r.url || "#";
      b.target = "_blank";
      b.rel = "noopener";
      b.innerHTML = html;
      b.title = title;
    } else {
      b.href = "#";
      b.removeAttribute("target");
      b.removeAttribute("rel");
      if (kind === "wait") {
        b.classList.add("kh-g-wait");
        b.innerHTML = `<b>G</b> …`;
        b.title = "正在查询 Google 评分";
      } else if (kind === "cap") {
        b.classList.add("kh-g-cap");
        b.innerHTML = `<b>G</b> 上限`;
        b.title = "本月查询次数已达上限";
      } else if (kind === "daily") {
        b.classList.add("kh-g-daily");
        b.innerHTML = `<b>G</b> 今日上限`;
        b.title = r && r.until
          ? `谷歌今日查询额度已用完，${formatResumeAt(r.until)} 恢复`
          : "谷歌今日查询额度已用完";
      } else {
        b.classList.add("kh-g-fail");
        b.innerHTML = `<b>G</b> ?`;
        b.title = "Google 评分查询失败";
      }
    }
  }

  function stopNav(e) {
    e.preventDefault();
    e.stopPropagation();
    if (e.stopImmediatePropagation) e.stopImmediatePropagation();
  }

  function addBlockBtn(card, a) {
    if (card.querySelector(".kh-block-btn, .kh-unblock-btn")) return;
    const b = document.createElement("button");
    b.type = "button";
    b.className = "kh-block-btn";
    b.textContent = "✕";
    b.title = "不喜欢，以后不再显示";
    b.setAttribute("aria-label", "不喜欢，以后不再显示");
    b.addEventListener("click", e => {
      stopNav(e);
      const id = storeKey(a) || (storeName(a) ? "name:" + storeName(a) : "");
      if (!id) return;
      blocked = Object.assign({}, blocked, { [id]: { name: storeName(a), url: a.href || a.getAttribute("href") || "", addedAt: Date.now() } });
      gen++;
      chrome.storage.sync.set({ blockedStores: blocked });
      applyBlock(a);
    }, true);
    ensurePos(card);
    card.appendChild(b);
  }

  function addUnblockBtn(card, a) {
    if (card.querySelector(".kh-unblock-btn")) return;
    const old = card.querySelector(".kh-block-btn");
    if (old) old.remove();
    const b = document.createElement("button");
    b.type = "button";
    b.className = "kh-unblock-btn";
    b.textContent = "取消隐藏";
    b.title = "取消隐藏这家店";
    b.addEventListener("click", e => {
      stopNav(e);
      const id = storeKey(a);
      const name = storeName(a);
      const next = Object.assign({}, blocked);
      if (id && next[id]) delete next[id];
      if (name) for (const k of Object.keys(next)) {
        if (next[k] && next[k].name === name) delete next[k];
      }
      if (next["name:" + name]) delete next["name:" + name];
      blocked = next;
      gen++;
      chrome.storage.sync.set({ blockedStores: blocked });
      applyBlock(a);
    }, true);
    ensurePos(card);
    card.appendChild(b);
  }

  function reveal(card) {
    if (!card) return;
    const t = pendingTimers.get(card);
    if (t) { clearTimeout(t); pendingTimers.delete(card); }
    if (card.hasAttribute("data-kh-pending")) card.removeAttribute("data-kh-pending");
    if (pendingCards.delete(card)) schedulePreloadCheck();
  }

  const shownOnce = new WeakSet();   // 已经因超时露出过的卡，不再藏回去（避免闪烁）
  function markPending(card) {
    if (!card || shownOnce.has(card) || card.dataset.khGDone || card.classList.contains("kh-g-hidden") || card.classList.contains("kh-blocked")) return;
    if (!card.hasAttribute("data-kh-pending")) card.setAttribute("data-kh-pending", "1");
    pendingCards.add(card);
    if (!pendingTimers.has(card)) {
      pendingTimers.set(card, setTimeout(() => {
        pendingTimers.delete(card);
        pendingCards.delete(card);
        shownOnce.add(card);
        schedulePreloadCheck();
        if (!card.hasAttribute("data-kh-pending")) return;
        // 超时仍未出结果：露出「G …」，避免页面一直空白；不标 done，查询还能补上
        if (!card.querySelector(".kh-g-badge")) setBadge(card, "wait");
        card.removeAttribute("data-kh-pending");
      }, CARD_TIMEOUT_MS));
    }
  }

  function applyBlock(a) {
    const card = safeCard(a);
    if (!card) return;
    if (isBlocked(a)) {
      const hideBtn = card.querySelector(".kh-block-btn");
      if (hideBtn) hideBtn.remove();
      if (showBlocked) {
        card.classList.remove("kh-blocked");
        card.classList.add("kh-blocked-dim");
        addUnblockBtn(card, a);
        reveal(card);
      } else {
        const ub = card.querySelector(".kh-unblock-btn");
        if (ub) ub.remove();
        card.classList.remove("kh-blocked-dim");
        card.classList.add("kh-blocked");
        reveal(card);
      }
    } else {
      card.classList.remove("kh-blocked", "kh-blocked-dim");
      const ub = card.querySelector(".kh-unblock-btn");
      if (ub) ub.remove();
      addBlockBtn(card, a);
    }
  }

  function nearView(el) {
    return inView.has(el);
  }

  function shouldSkip(a, card) {
    if (!card) return true;
    if (card.classList.contains("kh-g-hidden") || card.dataset.khGDone) return true;
    const b = card.querySelector(".kh-g-badge");
    if (!b) return false;
    if (b.classList.contains("kh-g-wait")) return queued.has(a);
    if (b.classList.contains("kh-g-cap") || b.classList.contains("kh-g-daily")) return true;
    if (b.classList.contains("kh-g-fail")) {
      const used = card.dataset.khGName || "";
      const now = lookupName(a);
      // 同一店名已失败就不再打；店名后来补全了则再查一次
      return !now || now === used;
    }
    return true;
  }

  // 与 background.js readCache 相同的格式和 30 天有效期，同步读已拉取的本地缓存
  function readCacheFromBag(name, slug) {
    const keys = cacheKeys(name, slug);
    if (!keys.length) return { ready: localReady, hit: null };
    if (!localReady) return { ready: false, hit: null };
    const bag = localBag;
    const fresh = [];
    for (const k of keys) {
      const cached = bag[k];
      if (cached && Date.now() - cached.t < CACHE_DAYS * 864e5) fresh.push({ k, cached });
    }
    if (!fresh.length) return { ready: true, hit: null };
    fresh.sort((x, y) => {
      const xr = x.cached.rating != null ? 1 : 0, yr = y.cached.rating != null ? 1 : 0;
      if (xr !== yr) return yr - xr;
      return keys.indexOf(x.k) - keys.indexOf(y.k);
    });
    const hit = fresh[0].cached;
    // 以前用截断店名缓存的「未找到」，不能直接套到还没查过的 slug 上
    if (slug && hit.rating == null && !bag["gs:" + slug]) return { ready: true, hit: null };
    return { ready: true, hit };
  }

  function applyRatingResult(card, a, r) {
    if (!card) return;
    if (isBlocked(a)) { applyBlock(a); return; }
    if (!r || r.error) {
      if (r) console.warn("[Uber Eats 小插件] Google 评分查询失败", storeName(a), r);
      if (r && r.error === "daily") {
        setBadge(card, "daily", r);
        card.dataset.khGDone = "1";
        reveal(card);
        return;
      }
      setBadge(card, r && r.error === "cap" ? "cap" : "fail");
      if (r && r.error === "cap") card.dataset.khGDone = "1";
      else queued.delete(a);
      reveal(card);
      return;
    }
    card.dataset.khGDone = "1";
    if (r.rating == null || r.rating < (S && S.minRating || 0)) {
      const b = card.querySelector(".kh-g-badge");
      if (b) b.remove();
      card.classList.add("kh-g-hidden");
      reveal(card);
    } else {
      setBadge(card, "ok", r);
      reveal(card);
    }
  }

  function dailyUntil() {
    return (S && S.quotaPauseUntil) || localBag.quotaPauseUntil || 0;
  }

  // 用本地缓存 / 拉黑 / 便利店 / 额度状态立刻定案；只有未缓存的才走后台查询
  // 返回 true 表示已经定案（可见或已隐藏）
  function tryResolveLocal(a) {
    const card = safeCard(a);
    if (!card) return true;
    if (!blockedReady || !settingsReady) {
      markPending(card);
      return false;
    }
    if (isBlocked(a)) {
      applyBlock(a);
      return true;
    }
    applyBlock(a);
    if (!ratingOn) {
      reveal(card);
      return true;
    }
    const vis = visibleName(a);
    const slug = storeKey(a);
    if (isKonbiniName(vis) || isKonbiniName(storeName(a))) {
      card.dataset.khGDone = "1";
      const b = card.querySelector(".kh-g-badge");
      if (b) b.remove();
      reveal(card);
      return true;
    }
    if (!localReady) {
      markPending(card);
      return false;
    }
    const { ready, hit } = readCacheFromBag(vis || "", slug);
    if (!ready) {
      markPending(card);
      return false;
    }
    if (hit) {
      applyRatingResult(card, a, hit);
      return true;
    }
    const until = dailyUntil();
    if (until && Date.now() < until) {
      applyRatingResult(card, a, { error: "daily", until });
      return true;
    }
    if (S && S.monthlyCap > 0 && usage >= S.monthlyCap) {
      applyRatingResult(card, a, { error: "cap" });
      return true;
    }
    markPending(card);
    return false;
  }

  async function lookupOne(a) {
    const card = safeCard(a);
    if (!card) { queued.delete(a); return; }
    const name = lookupName(a);
    if (!name) { queued.delete(a); return; }
    if (isKonbiniName(name)) {
      card.dataset.khGDone = "1";
      const b = card.querySelector(".kh-g-badge");
      if (b) b.remove();
      reveal(card);
      return;
    }
    if (isBlocked(a)) { applyBlock(a); return; }
    // 查询前再读一次缓存，避免重复打后台
    const { ready, hit } = readCacheFromBag(name, storeKey(a));
    if (ready && hit) {
      applyRatingResult(card, a, hit);
      return;
    }
    card.dataset.khGName = name;
    let r;
    try {
      r = await chrome.runtime.sendMessage({ type: "G_RATING", name, slug: storeKey(a) });
    } catch (e) {
      r = { error: "net", msg: String(e) };
    }
    if (r && !r.error && r.rating !== undefined) {
      const stored = r.t ? r : Object.assign({ t: Date.now() }, r);
      for (const k of cacheKeys(name, storeKey(a))) localBag[k] = stored;
    }
    if (r && r.error === "daily" && r.until) {
      localBag.quotaPauseUntil = r.until;
      if (S) S.quotaPauseUntil = r.until;
    }
    if (!safeCard(a) || isBlocked(a)) return;
    applyRatingResult(card, a, r);
  }

  function pump() {
    while (inflight < MAX_INFLIGHT && q.length) {
      const a = q.shift();
      inflight++;
      lookupOne(a).finally(() => { inflight--; pump(); });
    }
  }

  function enqueue(a) {
    if (queued.has(a)) return;
    const card = safeCard(a);
    if (!card || shouldSkip(a, card)) return;
    const name = lookupName(a);
    if (!name) return;
    if (isKonbiniName(name)) {
      card.dataset.khGDone = "1";
      const b = card.querySelector(".kh-g-badge");
      if (b) b.remove();
      reveal(card);
      return;
    }
    queued.add(a);
    q.push(a);
    pump();
  }

  const io = new IntersectionObserver(entries => {
    withMemo(() => {
      for (const e of entries) {
        const a = e.target;
        if (!e.isIntersecting) { inView.delete(a); continue; }
        inView.add(a);
        if (!lookupName(a)) continue; // 店名还没渲染，继续观察，等 scan 再试
        enqueue(a);
      }
    });
  }, { rootMargin: "400px" });

  // 不再全页查询：直接断开 IntersectionObserver，清空队列
  function resetListState() {
    try { io.disconnect(); } catch {}
    observedReset();
    q.length = 0;
    workQ.length = 0;
    workSet.clear();
  }

  // 离开列表页：立刻撤掉预加载隐藏；其余残留（多半已随列表一起被网页删掉）放到空闲时再清
  function unhideAllForStorePage() {
    document.documentElement.classList.remove("kh-preload");
    clearTimeout(preloadTimer);
    for (const el of pendingCards) {
      const t = pendingTimers.get(el);
      if (t) { clearTimeout(t); pendingTimers.delete(el); }
      if (el.isConnected) el.removeAttribute("data-kh-pending");
    }
    pendingCards.clear();
    workQ.length = 0;
    workSet.clear();
    const sweep = () => {
      if (isListPage()) return;
      for (const el of document.querySelectorAll("[data-kh-pending], .kh-g-hidden, .kh-blocked, .kh-blocked-dim")) {
        el.removeAttribute("data-kh-pending");
        el.classList.remove("kh-g-hidden", "kh-blocked", "kh-blocked-dim");
      }
      for (const el of document.querySelectorAll(".kh-block-btn, .kh-unblock-btn, .kh-g-badge")) el.remove();
    };
    if (window.requestIdleCallback) requestIdleCallback(sweep, { timeout: 3000 }); else setTimeout(sweep, 500);
  }


  // 以前每次都 document.querySelector 两遍（大页面上每次几毫秒，还会被几百张卡的计时器反复调用）
  function maybeClearPreloadEarly() {
    if (!document.documentElement.classList.contains("kh-preload")) return;
    if (onStorePage()) return;
    if (!settingsReady || !blockedReady) return;
    if (!sawStoreLink || workQ.length) return;
    for (const c of pendingCards) if (!c.isConnected) pendingCards.delete(c);
    if (pendingCards.size) return;
    document.documentElement.classList.remove("kh-preload");
  }

  function schedulePreloadCheck() {
    if (preloadCheckQueued || !document.documentElement.classList.contains("kh-preload")) return;
    preloadCheckQueued = true;
    queueMicrotask(() => { preloadCheckQueued = false; maybeClearPreloadEarly(); });
  }

  function startPreload() {
    if (onStorePage()) {
      document.documentElement.classList.remove("kh-preload");
      return;
    }
    document.documentElement.classList.add("kh-preload");
    clearTimeout(preloadTimer);
    preloadTimer = setTimeout(() => {
      document.documentElement.classList.remove("kh-preload");
      document.querySelectorAll("[data-kh-pending]").forEach(el => {
        if (!el.querySelector(".kh-g-badge") && !el.classList.contains("kh-g-hidden") && !el.classList.contains("kh-blocked")) {
          setBadge(el, "wait");
        }
        const t = pendingTimers.get(el);
        if (t) { clearTimeout(t); pendingTimers.delete(el); }
        el.removeAttribute("data-kh-pending");
        shownOnce.add(el);
      });
      pendingCards.clear();
    }, PRELOAD_FAILSAFE_MS);
  }

  function onRoute() {
    const path = location.pathname;
    if (path === lastPath) return;
    const wasList = isListPage(lastPath);
    lastPath = path;
    if (!isListPage()) {
      setActive(false);
      if (wasList) { resetListState(); unhideAllForStorePage(); }
    } else {
      if (!wasList) resetListState();
      setActive(true);
      startPreload();
      scan();
    }
  }

  function hookHistory() {
    const wrap = orig => function () {
      const ret = orig.apply(this, arguments);
      onRoute();
      return ret;
    };
    try {
      history.pushState = wrap(history.pushState);
      history.replaceState = wrap(history.replaceState);
    } catch (e) {}
    window.addEventListener("popstate", onRoute);
  }

  function isOurNode(n) {
    return n && n.nodeType === 1 && (
      n.classList.contains("kh-g-badge") ||
      n.classList.contains("kh-block-btn") ||
      n.classList.contains("kh-unblock-btn") ||
      n.getAttribute("data-kh") === "rating-filter"
    );
  }

  function scheduleScan() {
    if (location.pathname !== lastPath) onRoute();
    if (scanScheduled) return;
    scanScheduled = true;
    queueMicrotask(() => {
      scanScheduled = false;
      if (location.pathname !== lastPath) onRoute();
      else scan();
    });
  }

  // 已定案且页面没把我们的标记冲掉 → 这轮直接跳过
  function stillDone(a) {
    const st = doneState.get(a);
    if (!st || st.gen !== gen) return false;
    const card = st.card;
    if (!card.isConnected || !card.contains(a) || cardCache.get(a) !== card) return false;
    if (st.cls && !card.classList.contains(st.cls)) return false;
    if (st.btn && !card.querySelector(".kh-block-btn, .kh-unblock-btn")) return false;
    return true;
  }

  function markDone(a, card) {
    const cls = card.classList.contains("kh-g-hidden") ? "kh-g-hidden"
      : card.classList.contains("kh-blocked") ? "kh-blocked"
      : card.classList.contains("kh-blocked-dim") ? "kh-blocked-dim" : "";
    doneState.set(a, { gen, card, cls, btn: !cls || cls === "kh-blocked-dim" });
    if (observed.has(a)) { try { io.unobserve(a); } catch {} observed.delete(a); }
  }

  function processOne(a) {
    if (stillDone(a)) return;
    const card = safeCard(a);
    if (!card) return;
    const resolved = tryResolveLocal(a);
    if (resolved && card.isConnected && !card.hasAttribute("data-kh-pending")) markDone(a, card);
    if (!ratingOn) return;
    if (isBlocked(a)) return;
    if (resolved) return;
    if (!observed.has(a)) {
      observed.add(a);
      io.observe(a);
    }
    // 店名后出现、或已在视口内时，IntersectionObserver 不会再触发，这里补一次
    if (lookupName(a) && nearView(a)) enqueue(a);
  }

  // 先统一读布局（店卡尺寸、position），再统一写，避免逐张读写交替导致反复重排
  function processChunk(list) {
    const arr = [];
    for (const a of list) {
      if (!a.isConnected || stillDone(a)) continue;
      const card = safeCard(a);
      if (!card) {
        // 排队时为了不闪先藏了，结果不是店卡：放出来
        const c = cardCache.get(a);
        if (c && pendingCards.has(c)) reveal(c);
        continue;
      }
      arr.push(a);
      if (!posChecked.has(card)) {
        posChecked.add(card);
        if (getComputedStyle(card).position === "static") card.dataset.khNeedPos = "1";
      }
    }
    for (const a of arr) {
      const card = safeCard(a);
      if (card && card.dataset.khNeedPos) { delete card.dataset.khNeedPos; card.style.position = "relative"; }
      if (card && !card.classList.contains("kh-card")) card.classList.add("kh-card");
      processOne(a);
    }
  }

  function runWork(timeLeft) {
    withMemo(() => {
      while (workQ.length && timeLeft() > 0) {
        const chunk = workQ.splice(0, 25);
        for (const a of chunk) { workSet.delete(a); queuedHidden.delete(a); }
        processChunk(chunk);
      }
    });
    if (workQ.length) scheduleWork();
    maybeClearPreloadEarly();
  }

  // 空闲时继续处理；用户正在点 / 滚 / 打字时先让路
  function scheduleWork() {
    if (workScheduled) return;
    workScheduled = true;
    const go = () => {
      if (busy()) { setTimeout(go, Math.max(30, interactUntil - performance.now() + 30)); return; }
      const slice = dl => {
        workScheduled = false;
        if (busy()) { scheduleWork(); return; }
        const end = performance.now() + IDLE_SLICE_MS;
        runWork(dl && !dl.didTimeout ? () => Math.min(dl.timeRemaining(), end - performance.now()) : () => end - performance.now());
      };
      if (window.requestIdleCallback) requestIdleCallback(slice, { timeout: 250 });
      else setTimeout(slice, 16);
    };
    go();
  }

  // 还没轮到的卡先标成「待定」，免得先露出原样再跳成评分样子
  const queuedHidden = new WeakSet();
  function hideQueued() {
    if (onStorePage()) return;
    for (const a of workQ) {
      if (queuedHidden.has(a)) continue;
      queuedHidden.add(a);
      if (stillDone(a) || a.closest(DIALOG_SEL)) continue;
      markPending(cardOf(a));
    }
  }

  // front=true：新出现的卡优先处理
  function processAnchors(list, front) {
    let added = false;
    const fresh = [];
    for (const a of list) {
      if (workSet.has(a)) continue;
      workSet.add(a);
      fresh.push(a);
      added = true;
    }
    if (added) {
      sawStoreLink = true;
      if (front) workQ.unshift(...fresh); else workQ.push(...fresh);
    }
    const end = performance.now() + (busy() ? 2 : SYNC_BUDGET_MS);
    runWork(() => end - performance.now());
    if (workQ.length) hideQueued();
  }

  function scan() {
    if (onStorePage()) return;
    if (!stateLoaded) { loadState(); return; }
    lastFullScan = Date.now();
    processAnchors(document.querySelectorAll(STORE_SEL), false);
  }

  // 兜底全量扫描：最多每 2 秒一次，放到空闲时间；有弹窗开着时不扫
  function scheduleFullScan(soon) {
    if (fullScanTimer) return;
    const wait = soon ? 0 : Math.max(0, FULL_SCAN_EVERY_MS - (Date.now() - lastFullScan));
    fullScanTimer = setTimeout(() => {
      const run = () => {
        fullScanTimer = 0;
        if (onStorePage()) return;
        if (document.querySelector('[aria-modal="true"]')) { lastFullScan = Date.now(); scheduleFullScan(); return; }
        lastFullScan = Date.now();
        const all = document.querySelectorAll(STORE_SEL);
        for (const a of all) if (!workSet.has(a) && !stillDone(a)) { workSet.add(a); workQ.push(a); }
        if (all.length) sawStoreLink = true;
        if (workQ.length) scheduleWork();
      };
      if (window.requestIdleCallback) requestIdleCallback(run, { timeout: 1000 }); else run();
    }, wait);
  }

  function applyLocalBag(all) {
    localBag = Object.assign(Object.create(null), all || {});
    localReady = true;
    S = Object.assign({}, DEFAULTS, {
      gKey: localBag.gKey != null ? localBag.gKey : DEFAULTS.gKey,
      minRating: localBag.minRating != null ? localBag.minRating : DEFAULTS.minRating,
      region: localBag.region != null ? localBag.region : DEFAULTS.region,
      monthlyCap: localBag.monthlyCap != null ? localBag.monthlyCap : DEFAULTS.monthlyCap,
      filterOn: localBag.filterOn != null ? localBag.filterOn : DEFAULTS.filterOn,
      quotaPauseUntil: localBag.quotaPauseUntil || 0
    });
    usage = localBag[monthKey()] || 0;
    ratingOn = !!(S.filterOn && S.gKey);
    settingsReady = true;
  }

  // 列表页在 DOM 出现前先给 html 加上预加载标记
  hookHistory();
  if (!onStorePage()) startPreload();

  function isOurMutation(m) {
    const t = m.target;
    if (t && t.nodeType === 1 && (
      t.classList.contains("kh-g-badge") ||
      t.classList.contains("kh-block-btn") ||
      t.classList.contains("kh-unblock-btn") ||
      t.getAttribute("data-kh") === "rating-filter"
    )) return true;
    if (t && t.closest && t.closest(".kh-g-badge, .kh-block-btn, .kh-unblock-btn, style[data-kh]")) return true;
    const nodes = [...m.addedNodes, ...m.removedNodes];
    return nodes.length > 0 && nodes.every(isOurNode);
  }

  // 只处理这次新增 / 变动的店铺链接；其余交给每秒最多一次的兜底扫描
  const mo = new MutationObserver(muts => {
    if (location.pathname !== lastPath) onRoute();
    if (onStorePage()) return;
    let dirty = null;
    let relevant = false;
    for (const m of muts) {
      if (isOurMutation(m)) continue;
      relevant = true;
      for (const n of m.addedNodes) {
        if (n.nodeType !== 1) continue;
        if (n.matches(STORE_SEL)) (dirty || (dirty = new Set())).add(n);
        else if (n.firstElementChild) {
          const found = n.querySelectorAll(STORE_SEL);
          if (found.length) { dirty = dirty || new Set(); for (const a of found) dirty.add(a); }
        }
      }
      const t = m.target && m.target.nodeType === 1 ? m.target : m.target && m.target.parentElement;
      const inA = t && t.closest ? t.closest(STORE_SEL) : null;
      if (inA) (dirty || (dirty = new Set())).add(inA);
    }
    if (!relevant) return;
    if (dirty) {
      // 链接内部变了（比如店名刚渲染出来）：重新判定这几张
      for (const a of dirty) doneState.delete(a);
      processAnchors(dirty, true);
    }
    scheduleFullScan();
  });

  // 只在列表页挂 DOM 观察；其它页面完全不观察，只靠导航事件 / 每秒一次的路径比较发现换页
  let moActive = false;
  function setActive(on) {
    if (on && !moActive) { mo.observe(document.documentElement, { childList: true, subtree: true }); moActive = true; }
    else if (!on && moActive) { mo.disconnect(); moActive = false; }
  }
  const checkPath = () => { if (location.pathname !== lastPath) onRoute(); };
  try { if (window.navigation) window.navigation.addEventListener("navigatesuccess", () => setTimeout(checkPath, 0)); } catch (e) {}
  window.addEventListener("popstate", () => setTimeout(checkPath, 0));
  setInterval(checkPath, 1000);

  // 设置 / 拉黑 / 评分缓存只在第一次进列表页时读
  let stateLoaded = false, stateLoading = false;
  function loadState() {
    if (stateLoaded || stateLoading) return;
    stateLoading = true;
    let n = 0;
    const done = () => { if (++n === 2) { stateLoaded = true; scan(); } };
  chrome.storage.sync.get(["blockedStores", "showBlocked"]).then(o => {
    blocked = o.blockedStores || {};
    showBlocked = !!o.showBlocked;
    blockedReady = true;
    done();
  }).catch(() => {
    blockedReady = true;
    done();
  });

  // 一次拉齐设置、额度与评分缓存，之后命中缓存不再逐张问后台
  chrome.storage.local.get(null).then(all => {
    applyLocalBag(all);
    done();
  }).catch(() => {
    applyLocalBag({});
    done();
  });
  }

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === "sync") {
      if (changes.blockedStores) blocked = changes.blockedStores.newValue || {};
      if (changes.showBlocked) showBlocked = !!changes.showBlocked.newValue;
      if (changes.blockedStores || changes.showBlocked) { gen++; scan(); }
      return;
    }
    if (area !== "local") return;
    for (const [k, ch] of Object.entries(changes)) {
      if (ch.newValue === undefined) delete localBag[k];
      else localBag[k] = ch.newValue;
    }
    let settingsChanged = false;
    if (changes.gKey || changes.filterOn || changes.minRating || changes.monthlyCap || changes.region || changes.quotaPauseUntil) {
      if (S) {
        if (changes.gKey) S.gKey = changes.gKey.newValue || "";
        if (changes.filterOn) S.filterOn = changes.filterOn.newValue;
        if (changes.minRating) S.minRating = changes.minRating.newValue;
        if (changes.monthlyCap) S.monthlyCap = changes.monthlyCap.newValue;
        if (changes.region) S.region = changes.region.newValue;
        if (changes.quotaPauseUntil) S.quotaPauseUntil = changes.quotaPauseUntil.newValue || 0;
        ratingOn = !!(S.filterOn && S.gKey);
      }
      settingsChanged = true;
    }
    if (changes[monthKey()]) usage = (changes[monthKey()].newValue) || 0;
    if (settingsChanged && isListPage() && stateLoaded) {
      // 设置变了：清掉已定案状态，按新规则再扫一次
      gen++;
      document.querySelectorAll(STORE_SEL).forEach(a => {
        const card = cardOf(a);
        if (card) {
          delete card.dataset.khGDone;
          delete card.dataset.khGName;
          card.classList.remove("kh-g-hidden");
        }
        queued.delete(a);
        observed.delete(a);
      });
      scan();
    }
  });

  if (isListPage()) { setActive(true); scan(); }
})();
