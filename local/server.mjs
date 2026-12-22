// GAS 版をローカルで確かめるためのサーバー：node local/server.mjs [port]
// Code.gs と Data.gs を、PropertiesService などの代わりの道具といっしょに読みこんで動かす。
//   生徒：http://localhost:8766/?as=s01@school.example   教師：http://localhost:8766/teacher
// 実際の GAS とちがい、同時実行の制限や待ち時間は再現しない（処理の正しさの確認用）。
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url)), DIST = path.join(here, "..", "dist");
const PORT = +process.argv[2] || 8766, OWNER = "owner@school.example";

export function makeGas() {
  const props = new Map(), cache = new Map(), sheets = {};
  let who = "";
  const stats = { calls: 0, maxProps: 0 };
  const hooks = { onTryLock: null }; // ロックを待つ間に、ほかの処理が割りこんだ場面を作る（1回だけ呼ぶ）
  const Props = {
    getProperty: (k) => (props.has(k) ? props.get(k) : null),
    setProperty: (k, v) => { v = String(v); if (Buffer.byteLength(k) + Buffer.byteLength(v) > 9 * 1024) throw new Error("プロパティが 9KB をこえました：" + k); props.set(k, v); const t = [...props].reduce((s, [a, b]) => s + Buffer.byteLength(a) + Buffer.byteLength(b), 0); if (t > 500 * 1024) throw new Error("プロパティの合計が 500KB をこえました"); stats.maxProps = Math.max(stats.maxProps, t); return Props; },
    deleteProperty: (k) => { props.delete(k); return Props; },
    getProperties: () => Object.fromEntries(props),
  };
  const Cache = {
    get: (k) => (cache.has(k) ? cache.get(k) : null), put: (k, v) => { cache.set(k, String(v)); },
    remove: (k) => cache.delete(k), removeAll: (ks) => ks.forEach((k) => cache.delete(k)),
    getAll: (ks) => Object.fromEntries(ks.filter((k) => cache.has(k)).map((k) => [k, cache.get(k)])),
  };
  function sheetObj(name) {
    const rows = (sheets[name] ??= []);
    const sh = {
      setName: (n) => { sheets[n] = rows; delete sheets[name]; name = n; return sh; },
      getLastRow: () => rows.length, setFrozenRows: () => sh,
      deleteRow: (r) => { rows.splice(r - 1, 1); return sh; },
      getRange: (r, c, nr = 1, nc = 1) => ({
        setValues: (v) => { v.forEach((row, i) => { rows[r - 1 + i] ??= []; row.forEach((x, j) => (rows[r - 1 + i][c - 1 + j] = x)); }); },
        getValues: () => Array.from({ length: nr }, (_, i) => Array.from({ length: nc }, (_, j) => rows[r - 1 + i]?.[c - 1 + j] ?? "")),
      }),
    };
    return sh;
  }
  const book = { getId: () => "LOCAL", getUrl: () => "http://localhost/sheet", getSheetByName: (n) => (sheets[n] ? sheetObj(n) : null), insertSheet: (n) => sheetObj(n), getSheets: () => [sheetObj(Object.keys(sheets)[0] || "シート1")] };
  const ctx = vm.createContext({
    console, JSON, Date, Math,
    PropertiesService: { getScriptProperties: () => Props },
    CacheService: { getScriptCache: () => Cache },
    LockService: { getScriptLock: () => ({ waitLock() {}, tryLock: () => { const f = hooks.onTryLock; hooks.onTryLock = null; f?.(); return true; }, releaseLock() {} }) },
    Session: { getActiveUser: () => ({ getEmail: () => who }), getEffectiveUser: () => ({ getEmail: () => OWNER }) },
    SpreadsheetApp: { create: () => book, openById: () => book, flush() {} },
    Utilities: { formatDate: (d) => d.toTimeString().slice(0, 8) },
    Logger: { log: console.log },
  });
  vm.runInContext(fs.readFileSync(path.join(DIST, "Data.gs"), "utf8") + "\n" + fs.readFileSync(path.join(DIST, "Code.gs"), "utf8"), ctx);
  return {
    call(email, fn, args) {
      if (!/^(stu|tch)\w+$/.test(fn) || typeof ctx[fn] !== "function") throw new Error("no function " + fn);
      who = email; stats.calls++;
      return JSON.parse(JSON.stringify(ctx[fn](...args) ?? null));
    },
    props, cache, sheets, stats, hooks, ctx,
  };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const G = makeGas();
  http.createServer((req, res) => {
    const u = new URL(req.url, "http://x");
    if (req.method === "POST" && u.pathname.startsWith("/rpc/")) {
      let b = ""; req.on("data", (c) => (b += c)); req.on("end", () => {
        const fn = u.pathname.slice(5), as = String(req.headers["x-as"] || "") || (req.headers.referer?.includes("/teacher") ? OWNER : "s01@school.example");
        try { const out = G.call(as, fn, JSON.parse(b || "[]")); res.writeHead(200, { "Content-Type": "application/json" }); res.end(JSON.stringify(out)); }
        catch (e) { res.writeHead(500); res.end(String(e.message || e)); }
      });
      return;
    }
    const f = u.pathname.startsWith("/teacher") ? "Teacher.html" : "Student.html";
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" }); res.end(fs.readFileSync(path.join(DIST, f)));
  }).listen(PORT, () => console.log("http://localhost:" + PORT));
}
