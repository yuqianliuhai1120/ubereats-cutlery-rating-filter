(() => {
  const KEYS = /カトラリー|食器|お箸|割り箸|スプーン|フォーク|utensil|cutlery|napkin/i;
  const ITEM_MODAL = /カートに(追加|入れる)|注文に.{0,12}追加|[点個品]を?追加|商品を追加|追加する|add to (cart|order|bag)|add \d+ to/i;
  const STORE_PATH = /^\/(?:[a-z]{2}(?:-[a-z]{2})?\/)?store(\/|$)/i;
  const done = new WeakSet();
  let userTouched = false;

  function labelText(el) {
    let t = (el.getAttribute("aria-label") || "") + " ";
    if (el.id) {
      const l = document.querySelector(`label[for="${CSS.escape(el.id)}"]`);
      if (l) t += l.textContent + " ";
    }
    const lb = el.getAttribute("aria-labelledby");
    if (lb) lb.split(/\s+/).forEach(id => { const n = document.getElementById(id); if (n) t += n.textContent + " "; });
    let p = el.closest("label") || el.parentElement;
    for (let i = 0; p && i < 4 && t.length < 400; i++, p = p.parentElement) {
      if (p.querySelectorAll('input[type="checkbox"], [role="checkbox"], [role="switch"]').length > 1) break;
      if (p.textContent.length < 300) t += p.textContent + " ";
    }
    return t;
  }

  function isOn(el) {
    if (el.matches('input[type="checkbox"]')) return el.checked;
    const a = el.getAttribute("aria-checked") ?? el.getAttribute("aria-pressed");
    return a === "true";
  }

  function scan() {
    if (userTouched) return;
    const els = document.querySelectorAll('input[type="checkbox"], [role="checkbox"], [role="switch"]');
    for (const el of els) {
      if (done.has(el)) continue;
      // 1.3.5/1.3.6：商品规格弹窗里的选项（比如「スプーン」「お箸」加购项）不是餐具开关，不碰；
      // 店铺页上的弹窗一律不碰（餐具开关在结账页）
      const dlg = el.closest('[role="dialog"], [aria-modal="true"], [data-baseweb="modal"], [data-baseweb="drawer"]');
      if (dlg && (STORE_PATH.test(location.pathname) || ITEM_MODAL.test(dlg.textContent || "") || dlg.querySelector('input[type="radio"], [role="radio"]'))) continue;
      if (!KEYS.test(labelText(el))) continue;
      done.add(el);
      if (!isOn(el)) {
        const target = el.matches("input") ? (el.closest("label") || el) : el;
        target.click();
        console.log("[Uber Eats 自动要餐具] 已勾选");
      }
      // 用户之后自己取消的话，不再改回去
      el.addEventListener("click", e => { if (e.isTrusted) userTouched = true; }, { capture: true });
    }
  }

  // 1.3.7：只在结账页工作（餐具开关在结账页）；其它页面完全不观察
  const CHECKOUT_PATH = /^\/(?:[a-z]{2}(?:-[a-z]{2})?\/)*checkout(\/|$)/i;
  const onCheckout = () => CHECKOUT_PATH.test(location.pathname);
  let queued = false;
  const mo = new MutationObserver(() => {
    if (!onCheckout()) { setActive(false); return; }
    if (queued || userTouched) return;
    queued = true;
    setTimeout(() => {
      const run = () => { queued = false; if (onCheckout()) scan(); };
      if (window.requestIdleCallback) requestIdleCallback(run, { timeout: 600 }); else run();
    }, 800);
  });
  let active = false;
  function setActive(on) {
    if (on && !active) { mo.observe(document.documentElement, { childList: true, subtree: true }); active = true; scan(); }
    else if (!on && active) { mo.disconnect(); active = false; }
  }
  let lastPath = "";
  const checkPath = () => { if (location.pathname === lastPath) return; lastPath = location.pathname; setActive(onCheckout()); };
  try { if (window.navigation) window.navigation.addEventListener("navigatesuccess", () => setTimeout(checkPath, 0)); } catch (e) {}
  window.addEventListener("popstate", () => setTimeout(checkPath, 0));
  setInterval(checkPath, 1000);
  checkPath();
})();
