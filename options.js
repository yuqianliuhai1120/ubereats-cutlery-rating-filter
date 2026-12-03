const F = ["filterOn", "gKey", "minRating", "region", "monthlyCap"];
const D = { gKey: "", minRating: 0, region: "東京", monthlyCap: 0, filterOn: true };
chrome.storage.local.get(F).then(o => {
  const s = Object.assign({}, D, o);
  for (const k of F) { const el = document.getElementById(k); el.type === "checkbox" ? el.checked = s[k] : el.value = s[k]; }
});
chrome.runtime.sendMessage({ type: "USAGE" }).then(n => document.getElementById("used").textContent = n);

function formatResumeAt(ms) {
  const d = new Date(ms);
  const pad = n => String(n).padStart(2, "0");
  return `${d.getMonth() + 1}/${d.getDate()} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function showDailyQuota(until) {
  const el = document.getElementById("dailyQuota");
  if (!el) return;
  if (until && Date.now() < until) {
    el.style.display = "block";
    el.textContent = `谷歌今日查询额度已用完，${formatResumeAt(until)} 恢复`;
  } else {
    el.style.display = "none";
    el.textContent = "";
  }
}
chrome.storage.local.get("quotaPauseUntil").then(o => showDailyQuota(o.quotaPauseUntil));
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === "local" && changes.quotaPauseUntil) showDailyQuota(changes.quotaPauseUntil.newValue);
});
document.getElementById("save").onclick = async () => {
  const v = {};
  for (const k of F) { const el = document.getElementById(k); v[k] = el.type === "checkbox" ? el.checked : el.type === "number" ? Number(el.value) : el.value.trim(); }
  await chrome.storage.local.set(v);
  document.getElementById("msg").textContent = "已保存，刷新 Uber Eats 页面生效";
};

document.getElementById("ue").addEventListener("click",e=>{e.preventDefault();chrome.tabs.create({url:"https://www.ubereats.com/jp"});});

function absUrl(u) {
  if (!u) return "https://www.ubereats.com/jp";
  if (/^https?:\/\//i.test(u)) return u;
  return "https://www.ubereats.com" + (u.startsWith("/") ? u : "/" + u);
}

function renderBlocked(blocked) {
  const list = document.getElementById("blockedList");
  const empty = document.getElementById("blockedEmpty");
  const all = document.getElementById("unblockAll");
  list.textContent = "";
  const keys = Object.keys(blocked || {});
  empty.style.display = keys.length ? "none" : "block";
  all.disabled = !keys.length;
  for (const id of keys) {
    const info = blocked[id] || {};
    const row = document.createElement("div");
    row.className = "blocked-row";
    const a = document.createElement("a");
    a.textContent = info.name || id;
    a.href = absUrl(info.url);
    a.target = "_blank";
    a.rel = "noopener";
    a.title = info.name || id;
    const btn = document.createElement("button");
    btn.type = "button";
    btn.textContent = "取消隐藏";
    btn.addEventListener("click", async () => {
      const { blockedStores = {} } = await chrome.storage.sync.get("blockedStores");
      delete blockedStores[id];
      await chrome.storage.sync.set({ blockedStores });
    });
    row.append(a, btn);
    list.appendChild(row);
  }
}

async function loadBlocked() {
  const o = await chrome.storage.sync.get(["blockedStores", "showBlocked"]);
  document.getElementById("showBlocked").checked = !!o.showBlocked;
  renderBlocked(o.blockedStores || {});
}
loadBlocked();

document.getElementById("showBlocked").addEventListener("change", e => {
  chrome.storage.sync.set({ showBlocked: e.target.checked });
});
document.getElementById("unblockAll").addEventListener("click", () => {
  chrome.storage.sync.set({ blockedStores: {} });
});
chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== "sync") return;
  if (changes.showBlocked) document.getElementById("showBlocked").checked = !!changes.showBlocked.newValue;
  if (changes.blockedStores) renderBlocked(changes.blockedStores.newValue || {});
});
