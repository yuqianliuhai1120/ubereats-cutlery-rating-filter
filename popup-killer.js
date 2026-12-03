(() => {
  const PROMO = /クーポン|割引|オフ|OFF|プロモ|特典|キャンペーン|Uber One|配達手数料.{0,6}(無料|0)|お得|promo|offer|deal|discount|coupon|save \$?\d|% off/i;
  const KEEP = /住所|お届け先|支払い|カード|サインイン|ログイン|パスワード|確認コード|カトラリー|カートに追加|注文に追加|商品を追加|数量|address|add to cart|add to order|quantity|payment|sign in|log in|verify/i;
  const CLOSE = /^(閉じる|close|dismiss|×|✕|後で|今はしない|スキップ|not now|no thanks|skip|いいえ)$/i;
  // 1.3.6：只关「自己冒出来」的广告窗。
  // - 最近 10 秒内用户点过 / 按过键 / 改过选项 → 不关（商品窗选完大小会整个重画，1.5 秒窗口罩不住）
  // - 最近 60 秒内用户在任何弹窗里操作过 → 什么弹窗都不关
  // - 店铺 / 结账 / 购物车页：只认明确的领优惠按钮
  // - 有「加入购物车 / 注文に 1 個追加する」、价格、数量、规格选项的窗，永远不关
  const QUIET_MS = 10000;
  const DIALOG_QUIET_MS = 60000;
  const DLG_SEL = '[role="dialog"], [role="alertdialog"], [aria-modal="true"], [data-baseweb="modal"], [data-baseweb="drawer"]';
  let lastInput = -Infinity;
  let lastDialogInput = -Infinity;
  const onInput = e => {
    if (!e.isTrusted) return;
    const now = performance.now();
    lastInput = now;
    const t = e.target;
    if (t && t.nodeType === 1 && t.closest && t.closest(DLG_SEL)) lastDialogInput = now;
  };
  for (const type of ["pointerdown", "keydown", "touchstart", "input", "change", "focusin"]) {
    window.addEventListener(type, onInput, { capture: true, passive: true });
  }
  const userRecentlyActed = () => performance.now() - lastInput < QUIET_MS;
  const userInDialogRecently = () => performance.now() - lastDialogInput < DIALOG_QUIET_MS;
  const PROTECTED_PATH = /^\/(?:[a-z]{2}(?:-[a-z]{2})?\/)?(store|checkout|cart|orders?|order-tracking|group-orders?|account|login|auth)(\/|$)/i;
  const onProtectedPage = () => PROTECTED_PATH.test(location.pathname);
  // 有选项控件的窗口（商品规格、筛选、排序）不是广告
  const hasChoices = el => !!el.querySelector('input[type="radio"], input[type="checkbox"], [role="radio"], [role="checkbox"], [role="option"], [role="menuitem"], [role="listbox"], [role="spinbutton"], [aria-checked], [aria-pressed], select, textarea, input[type="text"], input[type="number"]');
  const ADD_RE = /カートに(追加|入れる)|注文に.{0,12}追加|[点個品]を?追加|商品を追加|追加する|注文を更新|add to (cart|order|bag)|add \d+ to|update (cart|order)/i;
  const PRICE_RE = /[￥¥]\s?\d|\$\s?\d|\d[\d,]*\s?円/;
  const QTY_SEL = 'select, input[type="number"], [aria-label*="数量"], [aria-label*="quantity" i], [aria-label*="増や"], [aria-label*="減ら"], [aria-label*="increase" i], [aria-label*="decrease" i]';
  // 商品窗 / 购物车 / 结账这类「正在用」的窗
  function isItemLike(el) {
    const t = el.textContent || "";
    if (ADD_RE.test(t) || PRICE_RE.test(t) || KEEP.test(t)) return true;
    if (hasChoices(el) || el.querySelector(QTY_SEL)) return true;
    const ae = document.activeElement;
    if (ae && ae !== document.body && el.contains(ae)) return true;
    return false;
  }
  function hasPromoCta(el) {
    for (const b of el.querySelectorAll('button, [role="button"], a')) {
      const t = (b.textContent || "").trim();
      if (t && t.length <= 40 && CTA.test(t)) return true;
    }
    return false;
  }

  function closeBtn(dlg) {
    const btns = dlg.querySelectorAll('button, [role="button"], a');
    for (const b of btns) {
      const t = ((b.getAttribute("aria-label") || "") + " " + b.textContent).trim();
      if (CLOSE.test(b.getAttribute("aria-label") || "") || CLOSE.test(b.textContent.trim())) return b;
      if (/閉じる|close|dismiss/i.test(t) && t.length < 20) return b;
    }
    return null;
  }

  function scan() {
    const dlgs = document.querySelectorAll('[role="dialog"], [role="alertdialog"], [aria-modal="true"]');
    for (const d of dlgs) {
      if (d.dataset.khSeen) continue;
      const text = d.textContent || "";
      if (!text.trim()) continue;
      // 用户最近在操作 → 当成用户自己打开的，这个节点以后也不碰
      if (userRecentlyActed() || userInDialogRecently()) { d.dataset.khSeen = "user"; continue; }
      if (!PROMO.test(text) || KEEP.test(text)) { continue; }
      if (isItemLike(d)) { d.dataset.khSeen = "keep"; continue; }
      if (onProtectedPage() && !hasPromoCta(d)) { d.dataset.khSeen = "keep"; continue; }
      d.dataset.khSeen = "1";
      const b = closeBtn(d);
      if (b) { b.click(); console.log("[Uber Eats 小插件] 关掉了优惠弹窗"); continue; }
      // 没有关闭键：直接藏起来，恢复页面滚动
      const root = d.closest('[data-baseweb="modal"], [data-testid*="modal" i]') || d;
      root.style.setProperty("display", "none", "important");
      document.documentElement.style.overflow = "";
      document.body.style.overflow = "";
      console.log("[Uber Eats 小插件] 隐藏了优惠弹窗");
    }
  }

  // 没有 role=dialog 的底部弹窗：找「受け取る」这类优惠按钮，往上找固定定位的那层整个藏掉（不点按钮，不领优惠）
  const CTA = /プロモーションを受け取る|クーポンを受け取る|オファーを受け取る|特典を受け取る|割引を受け取る|今すぐ登録|Uber One.{0,10}(登録|試す|始める)|claim (promo|offer)|get uber one/i;
  function isOverlay(el) {
    if (el.matches('[role="dialog"], [aria-modal="true"], [data-baseweb="modal"], [data-baseweb="drawer"]')) return true;
    return getComputedStyle(el).position === "fixed";
  }
  function hideOverlay(el) {
    el.style.setProperty("display", "none", "important");
    el.dataset.khSeen = "1";
    // 同层的半透明遮罩一起藏
    if (el.parentElement) for (const sib of el.parentElement.children) {
      if (sib !== el && !sib.textContent.trim() && getComputedStyle(sib).position === "fixed") sib.style.setProperty("display", "none", "important");
    }
    document.documentElement.style.overflow = "";
    document.body.style.overflow = "";
  }
  function scanCta() {
    if (userRecentlyActed() || userInDialogRecently()) return;
    for (const b of document.querySelectorAll('button, [role="button"], a:not([href*="/store/"])')) {
      const t = (b.textContent || "").trim();
      if (!t || t.length > 40 || !CTA.test(t)) continue;
      let el = b, top = null;
      for (let i = 0; i < 15 && el && el !== document.body; i++, el = el.parentElement) {
        if (isOverlay(el)) top = el;
      }
      if (!top || top.dataset.khSeen) continue;
      const text = top.textContent || "";
      if (/住所|お届け先|支払い方法|サインイン|ログイン|パスワード|確認コード|小計|カート/.test(text) || isItemLike(top) || top.querySelector('[role="menu"], a[href*="/store/"]')) {
        top.dataset.khSeen = "keep";
        continue;
      }
      hideOverlay(top);
      console.log("[Uber Eats 小插件] 藏掉了优惠底部弹窗");
    }
  }

  // 1.3.7：只在店铺列表页（首页 feed、搜索、分类）工作；店铺页 / 商品窗 / 购物车 / 结账完全不观察、不扫描
  const LIST_PATH = /^\/(?:[a-z]{2}(?:-[a-z]{2})?\/)*(?:(?:feed|search|category|categories|near-me|cuisine|dishes|tags?|brand|city)(?:\/.*)?)?$/i;
  const isListPage = () => { const p = location.pathname.replace(/\/+$/, "") || "/"; return LIST_PATH.test(p) || LIST_PATH.test(p + "/"); };
  let queued = false;
  function schedule() {
    if (queued) return;
    queued = true;
    setTimeout(() => {
      const run = () => { queued = false; if (!isListPage()) return; scan(); scanCta(); };
      if (window.requestIdleCallback) requestIdleCallback(run, { timeout: 500 }); else run();
    }, 700);
  }
  const mo = new MutationObserver(() => { if (!isListPage()) { setActive(false); return; } schedule(); });
  let active = false;
  function setActive(on) {
    if (on && !active) { mo.observe(document.documentElement, { childList: true, subtree: true }); active = true; schedule(); }
    else if (!on && active) { mo.disconnect(); active = false; }
  }
  let lastPath = "";
  const checkPath = () => { if (location.pathname === lastPath) return; lastPath = location.pathname; setActive(isListPage()); };
  try { if (window.navigation) window.navigation.addEventListener("navigatesuccess", () => setTimeout(checkPath, 0)); } catch (e) {}
  window.addEventListener("popstate", () => setTimeout(checkPath, 0));
  setInterval(checkPath, 1000);
  checkPath();
})();
