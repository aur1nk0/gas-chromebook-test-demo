/* =========================================================
   教師の画面（GAS 版）
   実施（時間の指定・開始・延長・終了・返却・画面ロック）／生徒ごとの状況と不正操作の記録／成績／分析
   解答キーはサーバーから教師にだけ送られる。生徒への返却はサーバーが採点する（同じ規則）。
   ========================================================= */
import { FORMS, DOMAINS, PARTS, DOM_PTS, CONFIG } from "./bank.js";
import * as S from "./store.js";
import { grade, renderResult } from "./result.js";

const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const mi = (n) => `<span class="mi">${n}</span>`;
const hm = (t) => new Date(t).toLocaleTimeString("ja-JP", { hour: "2-digit", minute: "2-digit", second: "2-digit" });
const mean = (a) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : 0);
const sd = (a) => { if (a.length < 2) return 0; const m = mean(a); return Math.sqrt(a.reduce((x, y) => x + (y - m) ** 2, 0) / (a.length - 1)); };
const f1 = (x) => (Math.round(x * 10) / 10).toFixed(1);
const pct = (x) => Math.round(x * 100) + "%";
const VL = { fs_exit: "全画面を解除", hidden: "別のタブ・アプリへ切りかえ", blur: "試験画面の外を操作", copy: "コピー操作", cut: "切り取り操作", paste: "貼り付け操作", ctx: "右クリック", key: "禁止キー操作", print: "印刷・画面保存の操作", multi: "外部ディスプレイ接続", reload: "開き直し（別のタブ・端末をふくむ）", drag: "ドラッグ操作", split: "画面の分割表示" };
const CLASSES = CONFIG.classes;
const SLOTS = FORMS[1].items.map((i) => ({ slot: i.slot, part: i.part, dom: i.dom, pts: i.pts }));
const NQ = FORMS[1].items.length;

let KEY = null, cls = String(CONFIG.classes[0]), rooms = [], tab = "run", sessions = {}, attempts = [], allAtt = [], counts = {}, results = {}, openLog = null;

/* ---------- 起動 ---------- */
(async () => {
  try {
    const b = await S.rpc("tchBoot");
    KEY = b.key; $("#user").textContent = b.email; setSheet(b.sheetUrl);
  } catch (e) { $("#gateMsg").textContent = "教師用画面を開けませんでした（" + (e.message || e) + "）。"; return; }
  $("#form").innerHTML = Object.keys(FORMS).map((f) => `<option value="${f}">フォーム ${f}</option>`).join("");
  $("#scCls").innerHTML = `<option value="">全クラス</option>` + CLASSES.map((c) => `<option value="${c}">${CONFIG.grade}年${c}組</option>`).join("");
  gate(tab); poll(); setInterval(clock, 1000);
})();
function setSheet(u) { $("#sheet").classList.toggle("hide", !u); if (u) $("#sheet").href = u; }
function gate(id) { ["gate", "run", "scores", "stats"].forEach((x) => $("#" + x).classList.toggle("hide", x !== id)); $("#tabs").classList.toggle("hide", id === "gate"); }
$("#tabs").addEventListener("click", (e) => { const b = e.target.closest("[data-tab]"); if (!b) return; tab = b.dataset.tab; document.querySelectorAll("#tabs button").forEach((x) => x.classList.toggle("on", x === b)); gate(tab); if (tab !== "run") loadAll(); else draw(); });

/* ---------- 読みこみ（実施タブは4秒ごと、成績・分析タブは開いたときと30秒ごと） ---------- */
let pollT = 0, polling = false;
async function poll() {
  clearTimeout(pollT); if (polling) return; polling = true;
  try { const r = await S.rpc("tchPoll", cls); rooms = r.rooms; sessions = r.sessions; counts = r.counts; attempts = r.attempts; setSheet(r.sheetUrl); $("#netErr").classList.add("hide"); gradeList(attempts); if (tab === "run") draw(); }
  catch (e) { $("#netErr").classList.remove("hide"); }
  polling = false; pollT = setTimeout(poll, tab === "run" ? 4000 : 30000);
}
let allT = 0;
async function loadAll() {
  clearTimeout(allT);
  try { const r = await S.rpc("tchAll"); rooms = r.rooms; sessions = r.sessions; allAtt = r.attempts; gradeList(allAtt); draw(); } catch { /* 次の回に */ }
  if (tab !== "run") allT = setTimeout(loadAll, 30000);
}
function draw() { if (tab === "run") drawRun(); else if (tab === "scores") drawScores(); else drawStats(); }

/* ---------- 状態の判定と採点（表示用。生徒への返却はサーバーが同じ規則で採点する） ---------- */
const ended = (s) => s && (s.state === "closed" || (s.state === "open" && S.now() >= s.endAt));
function stateOf(a) {
  const s = sessions[a.room || a.cls];
  if (a.status === "submitted") return ["ok", a.how === "time" ? "提出（時間切れ）" : "提出ずみ"];
  if (a.locked) return ["bad", "ロック中"];
  if (a.status === "active") return ended(s) ? ["warn", "未提出で終了"] : S.now() - a.updatedAt > 60000 ? ["bad", "通信なし"] : ["pri", "受験中"];
  return S.now() - a.updatedAt > 60000 ? ["bad", "通信なし"] : ["", "待機中"];
}
function gradeList(list) {
  for (const a of list) {
    const s = sessions[a.room || a.cls], sig = `${a.status}:${a.updatedAt}:${!!s?.released}`;
    if (!a.form || !(a.status === "submitted" || (a.status === "active" && ended(s)))) { delete results[a.id]; continue; }
    if (results[a.id]?.sig === sig) continue;
    results[a.id] = { ...grade(a, FORMS[a.form], KEY), sig, released: !!s?.released };
  }
}

/* ---------- 実施タブ ---------- */
function clock() {
  const s = sessions[cls];
  if (s?.state === "open") {
    const left = Math.max(0, Math.round((s.endAt - S.now()) / 1000));
    $("#runTime").textContent = `${String(Math.floor(left / 60)).padStart(2, "0")}:${String(left % 60).padStart(2, "0")}`;
  } else $("#runTime").textContent = "";
}
/* 教室：1〜9組の教室と、先生が追加した教室（少人数授業など）。開始・終了・ロック・返却は教室ごと */
const roomOf = (id) => rooms.find((r) => r.id === id);
const roomName = (id) => roomOf(id)?.name || (/^\d+$/.test(id) ? `${CONFIG.grade}年${id}組` : "");
const NF = Object.keys(FORMS).length;
/* フォームの初期値：組の教室は組で決まるフォーム、追加した教室はまだどの教室でも使っていないフォーム */
function usedForms() { const u = {}; for (const r of rooms) { const x = sessions[r.id]; if (r.id !== cls && x?.form && x.state !== "idle") (u[x.form] ||= []).push(r.name); } return u; }
function defaultForm() {
  const r = roomOf(cls); if (r?.cls) return ((+r.cls - 1) % NF) + 1;
  const u = usedForms(); for (let f = 1; f <= NF; f++) if (!u[f]) return f; return 1;
}
function drawForms() { const u = usedForms(), v = $("#form").value; $("#form").innerHTML = Object.keys(FORMS).map((f) => `<option value="${f}">フォーム ${f}${u[f] ? `（${u[f].slice(0, 2).join("・")}${u[f].length > 2 ? " ほか" : ""}で使用）` : ""}</option>`).join(""); if (v) $("#form").value = v; }
function drawRun() {
  const s = sessions[cls] || { state: "idle" }, list = attempts.filter((a) => (a.room || a.cls) === cls).sort((a, b) => a.sid.localeCompare(b.sid) || a.updatedAt - b.updatedAt);
  const tag = (id) => { const x = sessions[id]; return x?.state === "open" ? "実施中" : x?.state === "closed" ? (x.released ? "返却ずみ" : "終了") : "未実施"; };
  $("#clsRow").innerHTML = rooms.filter((r) => !r.hidden).map((r) => `<button data-cls="${esc(r.id)}" class="${r.id === cls ? "on" : ""} ${r.cls ? "" : "extra"}"><b>${esc(r.name)}</b><small>${tag(r.id)}・${counts[r.id] || 0}人</small></button>`).join("") +
    `<button class="addroom" id="addRoomBtn" title="少人数授業などで、組とは別に実施する教室を追加します">${mi("add")}<b>教室を追加</b></button>`;
  $("#runTitle").textContent = roomName(cls);
  const extra = roomOf(cls) && !roomOf(cls).cls;
  $("#hideRoom").classList.toggle("hide", !extra || s.state === "open");
  drawForms();
  $("#runState").textContent = s.state === "open" ? `実施中（フォーム ${s.form}・${s.durationMin}分）。全員の画面に同じ残り時間が表示されています。` : s.state === "closed" ? `終了しました（フォーム ${s.form}）。${s.released ? "結果は返却ずみです。" : "「結果を返却する」を押すと、生徒の画面に点数と解説が表示されます。"}` : "生徒が全画面で待機したら「開始する」を押してください。全員の試験が同時に始まります。";
  const open = s.state === "open", closed = s.state === "closed";
  $("#start").classList.toggle("hide", open || closed); $("#plus").classList.toggle("hide", !open); $("#stop").classList.toggle("hide", !open);
  $("#release").classList.toggle("hide", !closed); $("#reset").classList.toggle("hide", !closed);
  $("#release").innerHTML = s.released ? `${mi("undo")}返却を取り消す` : `${mi("assignment_return")}結果を返却する`;
  $("#dur").disabled = $("#form").disabled = open || closed;
  if (!open && !closed && document.activeElement !== $("#form") && !$("#form").dataset.touched) $("#form").value = s.form || defaultForm(); else if (s.form && (open || closed)) $("#form").value = s.form;
  if (s.durationMin && document.activeElement !== $("#dur") && (open || closed)) $("#dur").value = s.durationMin;
  // 画面ロック
  const lk = s.lock === undefined ? CONFIG.lockDefault : !!s.lock; // まだ一度も切りかえていない組は、設定の初期値
  $("#lockSw").setAttribute("aria-pressed", lk); $("#lockSw").classList.toggle("on", lk);
  $("#lockSwTx").textContent = lk ? "画面ロック：オン" : "画面ロック：オフ";
  $("#lockNote").textContent = s.lock ? "試験画面からはなれた生徒は、先生が解除するまで問題を見られなくなります。オフにすると、ロック中の生徒も全員解除されます。" : "オンにすると、ほかのタブやアプリに切りかえた生徒の画面をロックします（解除は先生だけができます）。";
  const lockedList = list.filter((a) => a.locked);
  $("#unlockAll").classList.toggle("hide", lockedList.length < 2); $("#unlockAll").innerHTML = `${mi("lock_open")}ロック中の ${lockedList.length} 人をすべて解除`;
  const cnt = (f) => list.filter(f).length, sc = list.map((a) => results[a.id]?.score).filter((x) => x != null);
  $("#kpis").innerHTML = [["待機中", cnt((a) => a.status === "waiting")], ["受験中", cnt((a) => a.status === "active" && !ended(s))], ["提出ずみ", cnt((a) => a.status === "submitted")], ["ロック中", lockedList.length], ["記録された操作のある生徒", cnt((a) => a.vcount > 0)], ["平均点", sc.length ? f1(mean(sc)) : "—"]].map(([k, v]) => `<div class="kpi"><small>${k}</small><b>${v}</b></div>`).join("");
  const dup = {}; list.forEach((a) => (dup[a.sid] = (dup[a.sid] || 0) + 1));
  $("#runTable").innerHTML = `<tr><th>番号</th><th>氏名</th><th>状態</th><th>進み具合</th><th class="n">記録された操作</th><th>最後の通信</th><th class="n">得点</th><th></th></tr>` + (list.length ? list.map((a) => {
    const [c, t] = stateOf(a), r = results[a.id], top = [...new Set(a.violations.map((v) => VL[v.k] || v.k))].slice(0, 2).join("、");
    return `<tr class="click" data-log="${esc(a.id)}"><td class="en">${esc(a.sid)}${dup[a.sid] > 1 ? ` <span class="pill bad">番号が重複</span>` : ""}</td><td>${esc(a.name)}</td><td><span class="pill ${c}">${t}</span>${a.locked ? ` <button class="btn soft sm" data-unlock="${esc(a.id)}">${mi("lock_open")}解除</button>` : ""}</td>
      <td><span class="prog"><i style="width:${(a.answered / NQ) * 100}%"></i></span><span class="en">${a.answered} / ${NQ}</span></td>
      <td class="n">${a.vcount ? `<span class="pill ${a.vcount >= 3 ? "bad" : "warn"}">${a.vcount}回</span> <span class="note">${esc(top)}</span>` : "0"}</td>
      <td class="en">${hm(a.updatedAt)}</td><td class="n">${r ? `<b>${r.score}</b>` : "—"}</td><td>${r ? `<button class="linkbtn" data-view="${esc(a.id)}">結果</button>` : ""}</td></tr>` +
      (openLog === a.id ? `<tr class="log"><td colspan="8">${a.violations.length ? `<ul class="loglist">${a.violations.map((v) => `<li><time>${hm(v.t)}</time><span>${v.q ? esc(v.q) + (v.q === "開始前" ? "" : " の問題中") : ""}</span><span><b>${esc(VL[v.k] || v.k)}</b>${v.d ? "　" + esc(v.d) : ""}</span></li>`).join("")}</ul>` : `<span class="note">記録された操作はありません。</span>`}
        <div class="row" style="margin-top:12px">${a.status === "waiting" && rooms.filter((r) => !r.hidden).length > 1 ? `<label class="note">教室を移す <select class="t sm" data-movesel="${esc(a.id)}">${rooms.filter((r) => !r.hidden && r.id !== cls && sessions[r.id]?.state !== "closed").map((r) => `<option value="${esc(r.id)}">${esc(r.name)}</option>`).join("")}</select></label><button class="btn soft sm" data-move="${esc(a.id)}">${mi("move_down")}移す</button>` : ""}<span class="note">端末：${esc((a.ua || "").replace(/^Mozilla\/5\.0 \(([^)]+)\).*$/, "$1"))}　／　メール：${esc(a.email)}${a.lockN ? `　／　ロックされた回数：${a.lockN}` : ""}</span><button class="btn ghost sm" data-del="${esc(a.id)}">${mi("delete")}この受験記録を消す</button></div></td></tr>` : "");
  }).join("") : `<tr><td colspan="8" class="note">まだ生徒が入室していません。</td></tr>`);
}
const act = async (a, arg) => { try { await S.rpc("tchAct", cls, a, arg ?? null); } catch (e) { alert("操作できませんでした（" + (e.message || e) + "）"); } poll(); };
$("#clsRow").addEventListener("click", (e) => {
  if (e.target.closest("#addRoomBtn")) { $("#roomAdd").classList.remove("hide"); $("#roomNm").focus(); return; }
  const b = e.target.closest("[data-cls]"); if (b) { cls = b.dataset.cls; openLog = null; delete $("#form").dataset.touched; attempts = []; drawRun(); clock(); poll(); } });
$("#form").addEventListener("change", () => ($("#form").dataset.touched = "1"));
$("#start").addEventListener("click", () => act("start", { durationMin: +$("#dur").value || 25, form: +$("#form").value, lock: sessions[cls]?.lock === undefined ? CONFIG.lockDefault : !!sessions[cls].lock }));
$("#plus").addEventListener("click", () => act("plus"));
$("#stop").addEventListener("click", () => { if (confirm(`${roomName(cls)}の試験を終了します。受験中の生徒は自動で提出されます。`)) act("stop"); });
$("#release").addEventListener("click", () => act("release", !sessions[cls].released));
$("#reset").addEventListener("click", () => { if (confirm("この教室を「未実施」にもどします。提出ずみの記録は残ります。")) act("reset"); });
$("#lockSw").addEventListener("click", () => act("lock", !(sessions[cls]?.lock === undefined ? CONFIG.lockDefault : sessions[cls].lock)));
$("#unlockAll").addEventListener("click", async () => { const ids = attempts.filter((a) => (a.room || a.cls) === cls && a.locked).map((a) => a.id); if (!ids.length) return; await S.rpc("tchUnlock", ids).catch(() => {}); poll(); });
/* 教室の追加・片づけ */
$("#roomAdd").addEventListener("submit", async (e) => {
  e.preventDefault(); const name = $("#roomNm").value.trim(); if (!name) return;
  try { const r = await S.rpc("tchRoom", "add", { name }); rooms = r.rooms; cls = r.id; attempts = []; delete $("#form").dataset.touched; $("#roomNm").value = ""; $("#roomAdd").classList.add("hide"); drawRun(); poll(); }
  catch (err) { alert(String(err.message || err).includes("same name") ? "同じ名前の教室があります。" : "教室を追加できませんでした（" + (err.message || err) + "）"); }
});
$("#roomCancel").addEventListener("click", () => $("#roomAdd").classList.add("hide"));
$("#hideRoom").addEventListener("click", async () => {
  const n = counts[cls] || 0;
  if (!confirm(`「${roomName(cls)}」を片づけます。実施タブと生徒の選択肢から消えます。${n ? `この教室の ${n} 人の記録と成績は残ります。` : ""}`)) return;
  try { const r = await S.rpc("tchRoom", "hide", { id: cls }); rooms = r.rooms; cls = String(CONFIG.classes[0]); attempts = []; drawRun(); poll(); } catch (err) { alert("片づけられませんでした（" + (err.message || err) + "）"); }
});
document.addEventListener("click", async (e) => {
  const mv = e.target.closest("[data-move]");
  if (mv) { e.stopPropagation(); const to = document.querySelector(`[data-movesel="${CSS.escape(mv.dataset.move)}"]`)?.value; if (!to) return; mv.disabled = true; await S.rpc("tchMove", [mv.dataset.move], to).catch(() => alert("移せませんでした。")); openLog = null; poll(); return; }
  if (e.target.closest("[data-movesel]")) { e.stopPropagation(); return; }
  const v = e.target.closest("[data-view]"), d = e.target.closest("[data-del]"), u = e.target.closest("[data-unlock]"), l = e.target.closest("[data-log]");
  if (u) { e.stopPropagation(); u.disabled = true; await S.rpc("tchUnlock", [u.dataset.unlock]).catch(() => {}); poll(); }
  else if (v) { const r = results[v.dataset.view]; renderResult($("#viewBody"), r, FORMS[r.form]); $("#view").classList.remove("hide"); }
  else if (d) { if (confirm("この受験記録と採点結果を消します。元にもどせません。消すと、この生徒はもう一度受験できます。")) { await S.rpc("tchDelete", d.dataset.del).catch(() => {}); poll(); } }
  else if (l) { openLog = openLog === l.dataset.log ? null : l.dataset.log; drawRun(); }
});
$("#viewClose").addEventListener("click", () => $("#view").classList.add("hide"));

/* ---------- 成績タブ ---------- */
const graded = (c) => allAtt.filter((a) => results[a.id] && (!c || a.cls === c)).map((a) => ({ a, r: results[a.id] })).sort((x, y) => x.a.sid.localeCompare(y.a.sid));
function drawScores() {
  const rows = graded($("#scCls").value), D = Object.keys(DOMAINS);
  $("#scTable").innerHTML = `<tr><th>番号</th><th>氏名</th><th class="n">フォーム</th><th class="n">得点</th>${D.map((d) => `<th class="n" title="${esc(DOMAINS[d])}">${esc(DOMAINS[d].slice(0, 7))}</th>`).join("")}<th class="n">記録された操作</th><th>返却</th></tr>` +
    (rows.length ? rows.map(({ a, r }) => `<tr><td class="en">${esc(a.sid)}</td><td><button class="linkbtn" data-view="${esc(a.id)}">${esc(a.name)}</button></td><td class="n">${r.form}</td><td class="n"><b>${r.score}</b></td>${D.map((d) => `<td class="n">${pct(r.dom[d].got / r.dom[d].max)}</td>`).join("")}<td class="n">${r.vcount}</td><td>${r.released ? `<span class="pill ok">返却ずみ</span>` : `<span class="pill">未返却</span>`}</td></tr>`).join("") : `<tr><td colspan="${6 + D.length}" class="note">採点ずみのデータはまだありません。</td></tr>`);
}
$("#scCls").addEventListener("change", drawScores);
$("#csv").addEventListener("click", () => {
  const D = Object.keys(DOMAINS), rows = graded($("#scCls").value);
  const head = ["番号", "氏名", "組", "フォーム", "得点", ...D.map((d) => DOMAINS[d]), "記録された操作の回数", "操作の内容", "提出時刻", "メール", ...SLOTS.map((s) => s.slot)];
  const body = rows.map(({ a, r }) => [a.sid, a.name, a.cls, r.form, r.score, ...D.map((d) => r.dom[d].got), r.vcount, a.violations.map((v) => `${hm(v.t)} ${VL[v.k] || v.k}${v.d ? "(" + v.d + ")" : ""}`).join(" / "), a.submittedAt ? new Date(a.submittedAt).toLocaleString("ja-JP") : "", a.email || "", ...SLOTS.map((s) => r.items.find((i) => i.slot === s.slot)?.got ?? "")]);
  const csv = "﻿" + [head, ...body].map((r) => r.map((c) => `"${String(c).replace(/"/g, '""')}"`).join(",")).join("\r\n");
  const u = URL.createObjectURL(new Blob([csv], { type: "text/csv" })), l = document.createElement("a"); l.href = u; l.download = `${CONFIG.title}_成績${$("#scCls").value ? "_" + CONFIG.grade + "年" + $("#scCls").value + "組" : ""}.csv`; l.click(); URL.revokeObjectURL(u);
});

/* ---------- 分析タブ ---------- */
const heat = (x) => `<td class="heat" style="background:${x < 0.4 ? "var(--bad-weak)" : x < 0.7 ? "var(--warn-weak)" : "var(--ok-weak)"}">${pct(x)}</td>`;
function drawStats() {
  const all = graded(""), el = $("#stats");
  if (all.length < 1) { el.innerHTML = `<div class="card"><h2>分析</h2><p class="lead">採点ずみのデータがまだありません。試験を終了すると、ここに集計が表示されます。</p></div>`; return; }
  const sc = all.map((x) => x.r.score), sorted = [...sc].sort((a, b) => a - b), M = mean(sc), SD = sd(sc), D = Object.keys(DOMAINS);
  const mat = all.map((x) => SLOTS.map((s) => x.r.items.find((y) => y.slot === s.slot).got)), k = SLOTS.length;
  const vsum = SLOTS.reduce((t, _, j) => t + sd(mat.map((r) => r[j])) ** 2, 0), alpha = all.length > 2 && SD > 0 ? (k / (k - 1)) * (1 - vsum / SD ** 2) : null;
  const hist = Array.from({ length: 10 }, (_, i) => sc.filter((x) => Math.min(9, Math.floor(x / 10)) === i).length), hmax = Math.max(1, ...hist);
  const byCls = CLASSES.map((c) => ({ c, rows: all.filter((x) => x.a.cls === String(c)) })).filter((x) => x.rows.length);
  const byForm = Object.keys(FORMS).map((f) => ({ f, rows: all.filter((x) => String(x.r.form) === f) })).filter((x) => x.rows.length);
  const n27 = Math.max(1, Math.round(all.length * 0.27)), rank = [...all].sort((a, b) => b.r.score - a.r.score), hi = rank.slice(0, n27), lo = rank.slice(-n27);
  const rate = (rows, slot) => mean(rows.map((x) => { const i = x.r.items.find((y) => y.slot === slot); return i.got / i.pts; }));
  const itemRows = SLOTS.map((s) => { const p = rate(all, s.slot), d = all.length >= 6 ? rate(hi, s.slot) - rate(lo, s.slot) : null, fr = byForm.filter((x) => x.rows.length >= 10).map((x) => rate(x.rows, s.slot)), blank = mean(all.map((x) => (x.r.items.find((y) => y.slot === s.slot).ans ? 0 : 1))); return { ...s, p, d, fr, blank }; });
  const vk = {}; all.forEach((x) => x.a.violations.forEach((v) => (vk[v.k] = (vk[v.k] || 0) + 1)));
  const vtop = all.filter((x) => x.a.vcount > 0).sort((a, b) => b.a.vcount - a.a.vcount).slice(0, 10);
  el.innerHTML = `
  <div class="card"><h2>全体の結果</h2><div class="kpis">${[["受験者数", all.length + "人"], ["平均点", f1(M)], ["中央値", f1((sorted[Math.floor((sc.length - 1) / 2)] + sorted[Math.ceil((sc.length - 1) / 2)]) / 2)], ["標準偏差", f1(SD)], ["最高 ／ 最低", `${sorted[sorted.length - 1]} ／ ${sorted[0]}`], ["信頼性係数 α", alpha == null ? "—" : alpha.toFixed(2)]].map(([a, b]) => `<div class="kpi"><small>${a}</small><b>${b}</b></div>`).join("")}</div>
    <div class="hist">${hist.map((n, i) => `<div><i style="height:${(n / hmax) * 100}%"><span>${n || ""}</span></i>${i * 10}〜</div>`).join("")}</div>
    <p class="note" style="margin-top:14px">信頼性係数αは、テスト全体が同じ力を安定して測れているかの目安です（0.8以上が望ましい）。</p></div>
  <div class="card"><h2>クラス別・単元別の得点率</h2><div class="tscroll"><table class="tb"><tr><th>クラス</th><th class="n">人数</th><th class="n">平均点</th><th class="n">標準偏差</th>${D.map((d) => `<th class="n" title="${esc(DOMAINS[d])}">${esc(DOMAINS[d].slice(0, 8))}</th>`).join("")}</tr>
    ${[...byCls, { c: "全体", rows: all }].map((x) => `<tr><td><b>${x.c === "全体" ? "全体" : CONFIG.grade + "年" + x.c + "組"}</b></td><td class="n">${x.rows.length}</td><td class="n">${f1(mean(x.rows.map((y) => y.r.score)))}</td><td class="n">${f1(sd(x.rows.map((y) => y.r.score)))}</td>${D.map((d) => heat(mean(x.rows.map((y) => y.r.dom[d].got / y.r.dom[d].max)))).join("")}</tr>`).join("")}</table></div></div>
  <div class="card"><h2>フォーム（問題セット）の比較</h2><p class="lead">9つのフォームは同じ構造の類似問題です。平均点の差が大きいフォームは、問題の難しさに差があった可能性があります。</p><div class="tscroll"><table class="tb"><tr><th>フォーム</th><th class="n">人数</th><th class="n">平均点</th><th class="n">標準偏差</th><th class="n">全体平均との差</th><th>判定</th><th class="n">等化後の換算（参考）</th></tr>
    ${byForm.map((x) => { const s = x.rows.map((y) => y.r.score), m = mean(s), dv = m - M, flag = x.rows.length >= 10 && SD > 0 && Math.abs(dv) > SD * 0.5; return `<tr><td><b>フォーム ${x.f}</b></td><td class="n">${s.length}</td><td class="n">${f1(m)}</td><td class="n">${f1(sd(s))}</td><td class="n">${dv >= 0 ? "+" : ""}${f1(dv)}</td><td>${x.rows.length < 10 ? `<span class="pill">人数が少ない</span>` : flag ? `<span class="pill warn">差が大きい</span>` : `<span class="pill ok">差は小さい</span>`}</td><td class="n">${x.rows.length >= 10 && sd(s) > 0 ? `このフォームの60点 → ${f1(M + ((60 - m) * SD) / sd(s))}点` : "—"}</td></tr>`; }).join("")}</table></div>
    <p class="note" style="margin-top:12px">等化後の換算は、各フォームの平均と散らばりを全体にそろえた場合の参考値です（線形等化）。クラスの学力差もふくまれるため、成績には素点を使い、差が大きいときの確認用としてください。</p></div>
  <div class="card"><h2>設問ごとの分析</h2><p class="lead">正答率は得点率の平均。識別力は、合計点の上位27%と下位27%の正答率の差です（0.2未満は見直し候補）。</p><div class="tscroll"><table class="tb"><tr><th>設問</th><th>単元</th><th class="n">配点</th><th class="n">正答率</th><th class="n">識別力</th><th class="n">無解答</th><th class="n">フォーム間の正答率</th><th>メモ</th></tr>
    ${itemRows.map((r) => { const sp = r.fr.length > 1 ? Math.max(...r.fr) - Math.min(...r.fr) : null; const memo = [r.p < 0.3 ? "難しい" : r.p > 0.9 ? "やさしい" : "", r.d != null && r.d < 0.2 ? "識別力が低い" : "", sp != null && sp > 0.3 ? "フォーム差が大きい" : ""].filter(Boolean); return `<tr><td><b>${r.part}-${r.slot.slice(1)}</b></td><td>${esc(DOMAINS[r.dom])}</td><td class="n">${r.pts}</td>${heat(r.p)}<td class="n">${r.d == null ? "—" : r.d.toFixed(2)}</td><td class="n">${pct(r.blank)}</td><td class="n">${r.fr.length > 1 ? `${pct(Math.min(...r.fr))}〜${pct(Math.max(...r.fr))}` : "—"}</td><td>${memo.map((m) => `<span class="pill warn">${m}</span>`).join(" ")}</td></tr>`; }).join("")}</table></div></div>
  <div class="grid2"><div class="card"><h2>記録された操作の内訳</h2>${Object.keys(vk).length ? `<div class="bars">${Object.entries(vk).sort((a, b) => b[1] - a[1]).map(([k2, n]) => `<div class="barrow"><span>${esc(VL[k2] || k2)}</span><span class="track"><i style="width:${(n / Math.max(...Object.values(vk))) * 100}%"></i></span><span class="v">${n}件</span></div>`).join("")}</div>` : `<p class="lead">記録された操作はありません。</p>`}</div>
    <div class="card"><h2>操作の記録が多い生徒</h2>${vtop.length ? `<table class="tb"><tr><th>番号</th><th>氏名</th><th class="n">回数</th><th class="n">得点</th></tr>${vtop.map((x) => `<tr><td class="en">${esc(x.a.sid)}</td><td><button class="linkbtn" data-view="${esc(x.a.id)}">${esc(x.a.name)}</button></td><td class="n">${x.a.vcount}</td><td class="n">${x.r.score}</td></tr>`).join("")}</table>` : `<p class="lead">該当する生徒はいません。</p>`}</div></div>`;
}
