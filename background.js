// Google Places API (New) Text Search，只取评分相关字段
const CACHE_DAYS = 30;
const DEFAULTS = { gKey: "", minRating: 0, region: "東京", monthlyCap: 0, filterOn: true };
// 串行查询，避免并发打满 Places、打乱次数统计，或把 service worker 的回复丢掉
const CONCURRENCY = 1;

async function getSettings() {
  return Object.assign({}, DEFAULTS, await chrome.storage.local.get(Object.keys(DEFAULTS)));
}

function monthKey() { const d = new Date(); return `usage-${d.getFullYear()}-${d.getMonth() + 1}`; }

// 下一个美国太平洋时间的 00:00（含夏令时）。Places 每日额度按这一时刻重置。
function nextPacificMidnight(now = Date.now()) {
  const tz = "America/Los_Angeles";
  const partsOf = (ms) => {
    const map = {};
    for (const p of new Intl.DateTimeFormat("en-US", {
      timeZone: tz,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hourCycle: "h23"
    }).formatToParts(new Date(ms))) {
      if (p.type !== "literal") map[p.type] = +p.value;
    }
    return map;
  };
  const cur = partsOf(now);
  const nxt = new Date(Date.UTC(cur.year, cur.month - 1, cur.day + 1));
  const wallAsUtc = Date.UTC(nxt.getUTCFullYear(), nxt.getUTCMonth(), nxt.getUTCDate(), 0, 0, 0);
  let t = wallAsUtc;
  for (let i = 0; i < 4; i++) {
    const p = partsOf(t);
    const asUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
    t = wallAsUtc - (asUtc - t);
  }
  return t;
}

function isDailyQuotaError(status, body) {
  return status === 429 || /RESOURCE_EXHAUSTED/i.test(body || "");
}

function norm(s) {
  return (s || "").normalize("NFKC").toLowerCase().replace(/[…⋯]+|\.{2,}/g, "").replace(/[\s・\-‐－_()（）\[\]【】「」'"&.,!！?？]/g, "");
}

function nameMatches(uberName, gName) {
  const a = norm(uberName), b = norm(gName);
  if (!a || !b) return false;
  if (a.includes(b) || b.includes(a)) return true;
  // 去掉「〇〇店」之类后缀再比
  const strip = s => s.replace(/(店|本店|支店)$/, "");
  const a2 = strip(a), b2 = strip(b);
  const short = a2.length < b2.length ? a2 : b2, long = a2.length < b2.length ? b2 : a2;
  return short.length >= 2 && long.includes(short.slice(0, Math.max(2, Math.ceil(short.length * 0.6))));
}

function cacheKeys(name, slug) {
  const keys = [];
  if (slug) keys.push("gs:" + slug);
  if (name) keys.push("g:" + norm(name));
  return keys;
}

async function readCache(name, slug) {
  const keys = cacheKeys(name, slug);
  if (!keys.length) return null;
  const bag = await chrome.storage.local.get(keys);
  const fresh = [];
  for (const k of keys) {
    const cached = bag[k];
    if (cached && Date.now() - cached.t < CACHE_DAYS * 864e5) fresh.push({ k, cached });
  }
  if (!fresh.length) return null;
  // 优先带评分的缓存；同质量时优先 slug
  fresh.sort((x, y) => {
    const xr = x.cached.rating != null ? 1 : 0, yr = y.cached.rating != null ? 1 : 0;
    if (xr !== yr) return yr - xr;
    return keys.indexOf(x.k) - keys.indexOf(y.k);
  });
  const hit = fresh[0].cached;
  // 以前用截断店名缓存的「未找到」，不能直接套到还没查过的 slug 上
  if (slug && hit.rating == null && !bag["gs:" + slug]) return null;
  const missing = keys.filter(k => !bag[k] || bag[k].t !== hit.t);
  if (missing.length) {
    const write = {};
    for (const k of missing) write[k] = hit;
    await chrome.storage.local.set(write);
  }
  return hit;
}

async function writeCache(name, slug, res) {
  const keys = cacheKeys(name, slug);
  if (!keys.length) return;
  const write = {};
  for (const k of keys) write[k] = res;
  await chrome.storage.local.set(write);
}

async function lookup(name, slug) {
  const cached = await readCache(name, slug);
  if (cached) return cached;

  const s = await getSettings();
  if (!s.gKey) return { error: "nokey" };

  const { quotaPauseUntil = 0 } = await chrome.storage.local.get("quotaPauseUntil");
  if (Date.now() < quotaPauseUntil) return { error: "daily", until: quotaPauseUntil };

  const mk = monthKey();
  const used = (await chrome.storage.local.get(mk))[mk] || 0;
  // 1.3.8：monthlyCap 0 = 不限制（默认）；填了正数才按月封顶
  if (s.monthlyCap > 0 && used >= s.monthlyCap) return { error: "cap" };

  const qName = (name || "").replace(/[…⋯]+|\.{2,}/g, " ").replace(/\s+/g, " ").trim();
  if (!qName) return { error: "noname" };

  try {
    const r = await fetch("https://places.googleapis.com/v1/places:searchText", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Goog-Api-Key": s.gKey,
        "X-Goog-FieldMask": "places.displayName,places.rating,places.userRatingCount,places.googleMapsUri"
      },
      body: JSON.stringify({ textQuery: `${qName} ${s.region}`.trim(), languageCode: "ja", regionCode: "JP", pageSize: 3 })
    });
    if (!r.ok) {
      const txt = await r.text();
      // 日额度用尽：记下下一个太平洋时间午夜，不再请求；不计入每月次数
      if (isDailyQuotaError(r.status, txt)) {
        const until = nextPacificMidnight();
        await chrome.storage.local.set({ quotaPauseUntil: until });
        return { error: "daily", until };
      }
      // 其他网络/配额类失败不计入次数，也不写缓存，方便稍后重试
      return { error: "http", status: r.status, msg: txt.slice(0, 200) };
    }
    // 只在 Google 真正返回结果时扣次数，避免失败浪费额度
    await chrome.storage.local.set({ [mk]: used + 1 });
    const j = await r.json();
    const hit = (j.places || []).find(p => nameMatches(qName, p.displayName?.text));
    const res = hit && hit.rating
      ? { t: Date.now(), rating: hit.rating, count: hit.userRatingCount || 0, gName: hit.displayName.text, url: hit.googleMapsUri }
      : { t: Date.now(), rating: null };
    await writeCache(name, slug, res);
    return res;
  } catch (e) {
    return { error: "net", msg: String(e) };
  }
}

const jobQueue = [];
let inflight = 0;

function pump() {
  while (inflight < CONCURRENCY && jobQueue.length) {
    const job = jobQueue.shift();
    inflight++;
    Promise.resolve()
      .then(() => lookup(job.name, job.slug))
      .then(job.reply, err => job.reply({ error: "net", msg: String(err) }))
      .finally(() => { inflight--; pump(); });
  }
}

chrome.runtime.onMessage.addListener((m, _s, reply) => {
  if (m.type === "G_RATING") {
    jobQueue.push({ name: m.name || "", slug: m.slug || "", reply });
    pump();
    return true;
  }
  if (m.type === "SETTINGS") { getSettings().then(reply); return true; }
  if (m.type === "USAGE") { chrome.storage.local.get(monthKey()).then(o => reply(o[monthKey()] || 0)); return true; }
});

chrome.action.onClicked.addListener(() => chrome.tabs.create({ url: "https://www.ubereats.com/jp" }));
// 1.3.8：已绑定结算账号，清掉旧的「今日额度用完」暂停；旧默认上限 900 改成不限制（自己填过别的数就保留）
async function migrate138() {
  try {
    const o = await chrome.storage.local.get(["monthlyCap", "migr138"]);
    const fix = { quotaPauseUntil: 0 };
    if (!o.migr138) { fix.migr138 = true; if (o.monthlyCap === 900) fix.monthlyCap = 0; }
    await chrome.storage.local.set(fix);
  } catch (e) {}
}
chrome.runtime.onInstalled.addListener(async () => {
  await migrate138();
  const { gKey } = await chrome.storage.local.get("gKey");
  if (!gKey) chrome.runtime.openOptionsPage();
});
