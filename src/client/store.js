/* =========================================================
   サーバー（GAS）とのやり取り
   - GAS の上では google.script.run を使う
   - ローカルの確認用サーバー（gas/local/server.mjs）では /rpc/関数名 に送る（?as=メール で生徒を切りかえる）
   ========================================================= */
const IN_GAS = typeof google !== "undefined" && google.script && google.script.run;
const AS = new URLSearchParams(location.search).get("as") || "";

function call(fn, args) {
  if (IN_GAS) return new Promise((res, rej) => google.script.run.withSuccessHandler(res).withFailureHandler(rej)[fn](...args));
  return fetch("/rpc/" + fn, { method: "POST", headers: { "Content-Type": "application/json", "X-As": AS }, body: JSON.stringify(args) })
    .then((r) => (r.ok ? r.json() : r.text().then((t) => { throw new Error(t); })));
}

/* サーバー時刻とのずれ。往復がいちばん短かったときの値を使う（端末の時計がずれていても、全員が同じ残り時間になる） */
let offset = 0, bestRtt = Infinity;
export const now = () => Date.now() + offset;
export async function rpc(fn, ...args) {
  const t0 = Date.now(), r = await call(fn, args), t1 = Date.now();
  if (r && r.now && t1 - t0 <= bestRtt) { bestRtt = t1 - t0; offset = r.now - (t0 + t1) / 2; }
  return r;
}
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
