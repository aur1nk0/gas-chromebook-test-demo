/* =========================================================
   生徒の画面（GAS 版）
   流れ：番号・氏名 → 全画面で待機 → 先生の開始で一斉に開始 → 提出 → 先生の返却で結果を表示
   受験記録は学校の Google アカウントごとに1つ（読みこみ直しても続きから）。
   先生が「画面ロック」をオンにしていると、試験画面からはなれた時点で画面がロックされ、
   先生が解除するまで問題を見られない（残り時間は進む）。
   問題は先生が開始したときにサーバーから受け取る（それまで端末には問題文がない）。
   答えは端末にも保存し、送れなかった分は開き直したときに送る。受験できるのは最後に開いたタブ1つだけ。
   ========================================================= */
import { PARTS, CONFIG } from "./bank.js";
import * as S from "./store.js";
import { renderResult } from "./result.js";

const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const show = (id) => ["boot", "login", "ready", "test", "done"].forEach((x) => $("#" + x).classList.toggle("hide", x !== id));
const jitter = (ms) => ms * (0.75 + Math.random() * 0.5);

let me = null;       // { email, sid, name, cls, room, roomName }
let rooms = [];      // 選べる教室 [{ id, name, cls, state }]
let att = null;      // 受験データ（answers / violations など）
let sess = null;     // 教室の実施設定 { state, endAt, form, released, lock }
let items = [], form = null, cur = 0, flags = new Set();
let phase = "boot";  // boot / login / ready / wait / test / done
let awaySince = 0, lastV = 0, blurT = 0;
let locked = false, lockOk = false, resumed = false; // locked：ロック画面を出している／lockOk：先生が解除した
let helloF = null;   // 読みこみ直したときにサーバーから受け取った問題
const TID = Array.from(crypto.getRandomValues(new Uint8Array(9)), (b) => b.toString(16).padStart(2, "0")).join(""); // このタブの番号

/* ---------- 端末への保存（通信できないまま画面を閉じても、答えが消えないように） ---------- */
const BK = () => "wt-gas/" + (me?.email || "");
const bkGet = () => { try { return JSON.parse(localStorage.getItem(BK()) || "null"); } catch { return null; } };
const bkPut = (x) => { try { localStorage.setItem(BK(), JSON.stringify(x)); } catch { /* 保存できない端末 */ } };
const bkDel = () => { try { localStorage.removeItem(BK()); } catch { /* そのまま */ } };

/* ---------- 乱数（番号ごとに決まる並び順。となりの人と順番がちがう） ---------- */
function rng(seed) { let a = 0; for (const c of String(seed)) a = (Math.imul(a, 31) + c.charCodeAt(0)) | 0; return () => { a |= 0; a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
function shuffle(arr, r) { const a = [...arr]; for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; }
function buildItems(F, formNo, sid) {
  const r = rng(sid + "-" + formNo), out = [];
  for (const p of PARTS) {
    let list = F.items.filter((i) => i.part === p.id);
    if (p.id !== "E") list = shuffle(list, r);
    for (const it of list) out.push({ ...it, choices: it.choices && shuffle(it.choices, r), tokens: it.tokens && shuffle(it.tokens.map((t, i) => ({ t, i })), r) });
  }
  form = F; return out;
}

/* ---------- サーバーとの同期 ----------
   送るもの：答え（変わったとき）、記録された操作、ロックの依頼、開始・提出。失敗したら次の回にもう一度送る */
const pend = { vio: [], lock: false, back: "", start: false, claim: false, wantF: false };
let busy = false, again = false, dirty = false, syncT = 0, lastSync = 0;
function soon(ms = 0) { clearTimeout(syncT); syncT = setTimeout(sync, ms); }
async function sync() {
  clearTimeout(syncT);
  if (!att || phase !== "wait" && phase !== "test") return;
  if (busy) { again = true; return; }
  busy = true; again = false;
  const p = { tid: TID, vio: pend.vio.splice(0), lock: pend.lock, back: pend.back, start: pend.start, claim: pend.claim, wantF: pend.wantF };
  pend.lock = false; pend.back = ""; pend.start = false; pend.claim = false; pend.wantF = false;
  const sentAns = phase === "test" && dirty;
  if (sentAns) { p.answers = att.answers; p.cur = items[cur]?.id || ""; p.answered = items.filter(answeredOf).length; dirty = false; }
  try {
    const r = await S.rpc("stuSync", p); lastSync = Date.now();
    onState(r, p);
  } catch (e) {
    pend.vio.unshift(...p.vio); pend.lock ||= p.lock; pend.back ||= p.back; pend.start ||= p.start; pend.claim ||= p.claim; pend.wantF ||= p.wantF; if (sentAns) dirty = true;
    if (String(e.message || e).includes("noatt")) { location.reload(); return; }
  }
  busy = false;
  if (phase !== "wait" && phase !== "test") return;
  if (again || pend.vio.length || pend.lock || pend.start || pend.claim) return soon(800 + Math.random() * 1200);
  soon(jitter(phase === "wait" || locked ? 5000 : 20000)); // 待機中・ロック中は5秒ごと、試験中は20秒ごと
}
function onState(r, p) {
  sess = r.sess;
  if (r.room && me && r.room !== me.room) { // 先生が教室を移した：新しい教室の名前を受け取って表示する
    me.room = r.room; S.rpc("stuHello").then((h) => { me.roomName = h.roomName || ""; $("#waitRoom").textContent = me.roomName; }).catch(() => {});
  }
  if (r.other) return gone();
  if (r.status === "submitted" && phase !== "done") return toDone();
  if (phase === "test" && r.form) att.form = r.form;
  // ロック：依頼が届いたあとの答えだけを信じる（届く前の「ロックなし」で解除しない）
  if (r.locked) { lockOk = false; if (!locked) showLock(); else drawLock(); }
  else if (locked && !pend.lock && !p.lock) { lockOk = true; drawLock(); }
  if (phase === "wait" && sess?.state === "open" && S.now() < sess.endAt) { if (r.F) startTest(r.F); else { pend.start = true; pend.wantF = true; } }
  else if (phase === "wait" && sess?.state === "closed") $("#wait h2").textContent = "この教室の試験は終了しています";
  else if (phase === "test" && (sess?.state === "closed" || (sess?.endAt && S.now() >= sess.endAt))) submit("time");
}

/* ---------- 起動：アカウントを確かめ、前回の続きがあれば復帰する ---------- */
(async () => {
  let r = null;
  for (let n = 0; n < 4 && !r; n++) { try { r = await S.rpc("stuHello"); } catch (e) { await S.sleep(1500 + n * 1500); } }
  if (!r) { $("#bootMsg").textContent = "サーバーにつながりません。ページを読みこみ直してください。"; return; }
  me = { email: r.email };
  $("#acct").textContent = r.email;
  rooms = r.rooms || [];
  if (!r.att) { toLogin(); return; }
  att = r.att; sess = r.sess; helloF = r.F; Object.assign(me, { sid: att.sid, name: att.name, cls: att.cls, room: att.room || att.cls, roomName: r.roomName });
  if (att.status === "submitted") return toDone();
  const bk = bkGet();
  if (att.status === "active" && bk?.final && bk.form === att.form) return sendFinal(bk.final); // 提出が届いていなかった：そのまま送り直す
  if (att.status === "active" && bk && bk.form === att.form && bk.t > (att.updatedAt || 0)) att.answers = bk.answers; // 送れなかった答えを使う
  toReady();
  if (att.status === "active") { // 試験中に読みこみ直した場合：記録して、全画面にもどってから続ける
    $("#readyMsg").textContent = "試験のとちゅうでページが読みこみ直されました（記録されます）。「全画面にして待つ」を押すと続きから再開します。";
    $("#backBtn").classList.add("hide");
    resumed = true;
  } else if (att.status === "waiting") $("#backBtn").classList.add("hide");
})();

/* ---------- ① 番号と氏名（と教室） ----------
   教室の選択肢は、自分の組の教室と、先生が追加した教室（終了していないもの）。追加した教室がなければ、選ばずに自分の組で受ける */
const clsOf = (sid) => { const m = /^(\d)(\d\d)(\d\d)$/.exec(sid); return m && +m[1] === CONFIG.grade && CONFIG.classes.includes(+m[2]) && +m[3] >= 1 && +m[3] <= CONFIG.maxNumber ? String(+m[2]) : ""; }; // 組（番号の形が合わなければ空）
function drawRooms() {
  const c = clsOf(normSid($("#sid").value)), extra = rooms.filter((r) => !r.cls), mine = rooms.find((r) => r.cls && r.cls === c);
  $("#roomBox").classList.toggle("hide", !extra.length);
  if (!extra.length) return;
  const keep = $("#room").value || me?.room || "";
  const opts = [...(mine ? [mine] : []), ...extra];
  $("#room").innerHTML = `<option value="">えらんでください</option>` + opts.map((r) => `<option value="${esc(r.id)}">${esc(r.name)}${r.state === "open" ? "（実施中）" : ""}</option>`).join("");
  if (opts.some((r) => r.id === keep)) $("#room").value = keep;
}
function toLogin() { phase = "login"; show("login"); drawRooms(); }
const normSid = (v) => v.trim().replace(/[０-９]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 65248));
$("#sid").addEventListener("input", drawRooms);
$("#loginForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const sid = normSid($("#sid").value), name = $("#nm").value.trim().replace(/\s+/g, " ");
  const c = clsOf(sid);
  if (!c) return ($("#loginErr").textContent = `番号は「${CONFIG.grade} ＋ 組（2けた）＋ 出席番号（2けた）」の5けたです。例：${CONFIG.grade}年2組34番 → ${CONFIG.grade}0234`);
  if (name.length < 2) return ($("#loginErr").textContent = "氏名を入力してください。");
  const useRoom = !$("#roomBox").classList.contains("hide"), room = useRoom ? $("#room").value : c;
  if (!room) return ($("#loginErr").textContent = "受ける教室を選んでください。");
  if (!rooms.some((r) => r.id === room)) return ($("#loginErr").textContent = "自分の組の試験はすでに終了しています。先生に知らせてください。");
  me = { ...me, sid, name, cls: c, room, roomName: rooms.find((r) => r.id === room).name }; $("#loginErr").textContent = "";
  toReady();
});
function toReady() {
  phase = "ready"; show("ready");
  $("#readyWho").innerHTML = `${CONFIG.grade}年${me.cls}組 ${+me.sid.slice(3)}番　<span class="noruby">${esc(me.name)}</span> さん`; // 氏名にはルビを付けない
  $("#readyRoomName").textContent = me.roomName || "";
  $("#readyRoom").classList.toggle("hide", !me.roomName);
  $("#readyMsg").textContent = "";
}
$("#backBtn").addEventListener("click", () => { $("#sid").value = me.sid || ""; $("#nm").value = me.name || ""; toLogin(); });
$("#goBtn").addEventListener("click", async () => {
  const b = $("#goBtn"); b.disabled = true;
  await enterFs();
  try {
    if (resumed) { pend.vio.push({ t: S.now(), k: "reload", d: "", q: "", c: 1 }); if (sess?.lock) pend.lock = true; }
    else { const r = await S.rpc("stuJoin", { sid: me.sid, name: me.name, room: me.room, ua: navigator.userAgent, tid: TID }); att = r.att; sess = r.sess; helloF = r.F; me.roomName = r.roomName; if (att.status === "submitted") return toDone(); }
    pend.claim = true; // このタブで受験する（ほかのタブは止まる）
  } catch (e) {
    if (String(e.message || e).includes("room")) { $("#readyMsg").textContent = "選んだ教室の試験は終了したか、なくなりました。「入力しなおす」で教室を選びなおしてください。"; S.rpc("stuHello").then((h) => (rooms = h.rooms || [])).catch(() => {}); }
    else $("#readyMsg").textContent = "サーバーにつながりませんでした。もう一度押してください。";
    b.disabled = false; return;
  }
  b.disabled = false; beginWatch();
});

/* ---------- 全画面とキーボードの固定 ---------- */
async function enterFs() {
  const wait = (p) => Promise.race([p, S.sleep(1500)]); // 返事のない端末でも、1.5秒で先へ進む
  try { if (!document.fullscreenElement) await wait(document.documentElement.requestFullscreen({ navigationUI: "hide" })); } catch { /* 対応していない端末 */ }
  try { await wait(navigator.keyboard?.lock?.()); } catch { /* 対応していない端末 */ }
}

/* ---------- クラスの開始・終了を見張る ---------- */
function beginWatch() {
  phase = "wait"; show("test"); $("#wait").classList.remove("hide"); document.body.classList.add("lock");
  $("#who").innerHTML = `${esc(me.sid)}　<span class="noruby">${esc(me.name)}</span>`;
  $("#waitRoom").textContent = me.roomName || "";
  if (att.status === "active" && helloF) startTest(helloF); // 読みこみ直したとき
  sync();
}
function startTest(F) {
  if (phase === "test") return;
  phase = "test"; $("#wait").classList.add("hide");
  att.status = "active"; att.form = att.form || sess.form;
  items = buildItems(F, att.form, me.sid);
  cur = Math.max(0, items.findIndex((i) => i.id === att.cur));
  $("#wm").innerHTML = Array.from({ length: 16 }, () => `<span>${esc(me.sid)}</span>`).join("");
  if (screen.isExtended) violate("multi", "外部ディスプレイが接続されています");
  render(); tick(); dirty = true; soon(jitter(1500));
}

/* ---------- 残り時間 ---------- */
function tick() {
  if (phase !== "test") return;
  const left = Math.max(0, Math.round((sess.endAt - S.now()) / 1000));
  $("#timer").textContent = `${String(Math.floor(left / 60)).padStart(2, "0")}:${String(left % 60).padStart(2, "0")}`;
  $("#timer").classList.toggle("low", left <= 180);
  $("#lockTime").textContent = `残り時間　${$("#timer").textContent}`;
  if (left <= 0) return submit("time");
  setTimeout(tick, 500);
}

/* ---------- 答えの保存（変わってから4秒後にまとめて送る） ---------- */
let saveT = 0;
function touch() { dirty = true; bkPut({ form: att.form, answers: att.answers, t: S.now() }); clearTimeout(saveT); saveT = setTimeout(() => { if (Date.now() - lastSync > 3000) soon(); else soon(3000); }, 4000); }
const answeredOf = (it) => { const a = att.answers[it.id]; return Array.isArray(a) ? a.length > 0 : !!(a && String(a).trim()); };

/* ---------- 問題の表示 ---------- */
function render() {
  const it = items[cur], part = PARTS.find((p) => p.id === it.part), no = cur + 1;
  $("#partName").textContent = `${part.id}　${part.title}`;
  $("#progress").textContent = `解答ずみ ${items.filter(answeredOf).length} / ${items.length}`;
  let h = `<div class="qhead"><h2>問 ${no}</h2><span class="pill">${it.pts}点</span></div><p class="qlead">${esc(part.lead)}</p>`;
  if (it.part === "E") h += `<p class="passage">${esc(form.passage).replace(/\[\[(.+?)\]\]/, "<u>$1</u>")}</p>${form.gloss ? `<p class="gloss">注）${esc(form.gloss)}</p>` : ""}`;
  if (it.ja) h += `<p class="qja">${esc(it.ja)}</p>`;
  const a = att.answers[it.id];
  if (it.type === "multi") {
    const sel = Array.isArray(a) ? a : [];
    h += (it.q ? `<p class="qja">${esc(it.q)}</p>` : "") + `<div class="choices col1">` + it.choices.map((c, i) => `<button class="choice en ${sel.includes(c) ? "on" : ""}" data-m="${i}" aria-pressed="${sel.includes(c)}"><span class="ck mi">${sel.includes(c) ? "check_box" : "check_box_outline_blank"}</span>${esc(c)}</button>`).join("") + `</div><p class="note" style="margin-top:14px">あてはまるものをすべて選びます。もう一度押すと取り消せます（数字キー 1〜${it.choices.length} でも選べます）。</p>`;
  } else if (it.type === "single") {
    h += `<p class="${/^[A-Za-z（]/.test(it.q) ? "qtext" : "qja"}">${esc(it.q)}</p><div class="choices">` + it.choices.map((c, i) => `<button class="choice en ${a === c ? "on" : ""}" data-s="${i}" aria-pressed="${a === c}"><span class="ck mi">${a === c ? "radio_button_checked" : "radio_button_unchecked"}</span>${esc(c)}</button>`).join("") + `</div><p class="note" style="margin-top:14px">1つ選びます（数字キー 1〜${it.choices.length} でも選べます）。</p>`;
  } else {
    const sel = Array.isArray(a) ? a : [];
    if (it.q) h += `<p class="${/^[A-Za-z（]/.test(it.q) ? "qtext" : "qja"}">${esc(it.q)}</p>`;
    h += `<div class="built">${it.ctx ? `<span class="spk">A:</span>` : ""}${sel.map((ix, p) => `<button class="tok" data-rm="${p}">${esc(it.tokens.find((t) => t.i === ix).t)}</button>`).join("") || `<span class="note">下の語句を順番に押してください</span>`}<span class="tail">${esc(it.tail)}</span></div>${it.ctx ? `<p class="qtext ctx"><span class="spk">B:</span>${esc(it.ctx)}</p>` : ""}`;
    h += `<div class="pool">${it.tokens.filter((t) => !sel.includes(t.i)).map((t) => `<button class="tok" data-add="${t.i}">${esc(t.t)}</button>`).join("")}</div><p class="note" style="margin-top:14px">上にならべた語句を押すと、取り消せます。</p>`;
  }
  if (it.gloss) h += `<p class="gloss qgloss"><span class="mi">menu_book</span><span>語注　${esc(it.gloss).replace(/　/g, "<span class=\"gsep\"></span>")}</span></p>`;
  $("#q").innerHTML = h;
  $("#flag").classList.toggle("soft", flags.has(it.id)); $("#flagTx").textContent = flags.has(it.id) ? "見直す（印あり）" : "見直す";
  $("#prev").disabled = cur === 0; $("#next").disabled = cur === items.length - 1;
  $("#nav").innerHTML = PARTS.map((p) => `<h3>${p.id}　${p.title}</h3><div class="nav">` + items.map((x, i) => x.part !== p.id ? "" : `<button data-go="${i}" class="${answeredOf(x) ? "done" : ""} ${i === cur ? "cur" : ""} ${flags.has(x.id) ? "flag" : ""}">${i + 1}</button>`).join("") + `</div>`).join("");
}
function go(i) { if (i < 0 || i >= items.length) return; cur = i; render(); touch(); }
function setAns(v) { att.answers[items[cur].id] = v; touch(); render(); }
const blocked = () => phase !== "test" || locked || !$("#cover").classList.contains("hide") || !$("#confirm").classList.contains("hide");

$("#q").addEventListener("click", (e) => {
  const b = e.target.closest("button"); if (!b || blocked()) return; const it = items[cur];
  if (b.dataset.s) setAns(it.choices[+b.dataset.s]);
  else if (b.dataset.m) { const c = it.choices[+b.dataset.m], s = new Set(att.answers[it.id] || []); s.has(c) ? s.delete(c) : s.add(c); setAns([...s]); }
  else if (b.dataset.add) setAns([...(att.answers[it.id] || []), +b.dataset.add]);
  else if (b.dataset.rm) { const s = [...att.answers[it.id]]; s.splice(+b.dataset.rm, 1); setAns(s); }
});
$("#nav").addEventListener("click", (e) => { const b = e.target.closest("[data-go]"); if (b && !blocked()) go(+b.dataset.go); });
$("#prev").addEventListener("click", () => go(cur - 1));
$("#next").addEventListener("click", () => go(cur + 1));
$("#flag").addEventListener("click", () => { const id = items[cur].id; flags.has(id) ? flags.delete(id) : flags.add(id); render(); });

/* ---------- キー操作（数字キーで選ぶ・ブラウザのショートカットは止めて記録する） ---------- */
document.addEventListener("keydown", (e) => {
  if (phase !== "test" && phase !== "wait") return;
  const combo = (e.ctrlKey ? "Ctrl+" : "") + (e.metaKey ? "Meta+" : "") + (e.altKey ? "Alt+" : "") + (e.key.length === 1 ? e.key.toUpperCase() : e.key);
  if (e.ctrlKey || e.metaKey || e.altKey || /^F\d+$/.test(e.key) || ["PrintScreen", "ContextMenu", "BrowserBack", "BrowserForward", "BrowserRefresh", "ZoomToggle", "LaunchApplication1", "Meta", "OS"].includes(e.key)) {
    e.preventDefault(); e.stopPropagation();
    if (!["Control", "Alt", "Meta", "OS", "Shift"].includes(e.key) || e.key === "Meta" || e.key === "OS") violate(e.key === "PrintScreen" ? "print" : "key", combo);
    return;
  }
  if (blocked()) { e.preventDefault(); return; }
  const it = items[cur]; e.preventDefault();
  if (e.key === "PageDown") return go(cur + 1); if (e.key === "PageUp") return go(cur - 1);
  if (it.type === "single") { if (/^[1-9]$/.test(e.key) && +e.key <= it.choices.length) setAns(it.choices[+e.key - 1]); else if (e.key === "Enter" || e.key === "ArrowRight") go(cur + 1); else if (e.key === "ArrowLeft") go(cur - 1); return; }
  if (it.type === "multi") { if (/^[1-9]$/.test(e.key) && +e.key <= it.choices.length) { const c = it.choices[+e.key - 1], s = new Set(att.answers[it.id] || []); s.has(c) ? s.delete(c) : s.add(c); setAns([...s]); } else if (e.key === "Enter" || e.key === "ArrowRight") go(cur + 1); else if (e.key === "ArrowLeft") go(cur - 1); return; }
  if (it.type === "order") { if (e.key === "Backspace") { const s = [...(att.answers[it.id] || [])]; s.pop(); setAns(s); } else if (e.key === "Enter") go(cur + 1); }
}, true);

/* ---------- 不正につながる操作の検知と記録 ---------- */
const VLABEL = { fs_exit: "全画面を解除しました", hidden: "ほかのタブ・アプリに切りかえました", blur: "試験画面の外を操作しました", copy: "コピーしようとしました", cut: "切り取りをしようとしました", paste: "貼り付けをしようとしました", ctx: "右クリックのメニューを開こうとしました", key: "使えないキー操作をしました", print: "印刷・画面の保存をしようとしました", multi: "外部ディスプレイが接続されています", reload: "テストを開き直しました", drag: "ドラッグ操作をしました", split: "画面を分けて表示しました" };
const watching = () => (phase === "test" || phase === "wait") && att;
function violate(kind, detail = "", coverIt = false) {
  if (!watching()) return;
  const t = S.now(), near = t - lastV < 1500; lastV = t;
  pend.vio.push({ t, k: kind, d: String(detail).slice(0, 40), q: phase === "test" ? items[cur]?.slot || "" : "開始前", c: near ? 0 : 1 });
  if (!near) att.vcount = (att.vcount || 0) + 1;
  soon(300);
  if (coverIt && !locked && phase === "test") { $("#coverP").textContent = `${VLABEL[kind] || kind}。この操作は先生の画面に記録されています（${att.vcount}回目）。`; $("#cover").classList.remove("hide"); }
}
/* 試験画面からはなれた：画面ロックがオンなら、先生が解除するまでロック */
function leave(kind) {
  if (!watching()) return;
  if (!awaySince) awaySince = S.now();
  if (sess?.lock) { violate(kind); pend.lock = true; showLock(); soon(300); }
  else violate(kind, "", true);
}
function back() {
  clearTimeout(blurT);
  if (awaySince && att) { pend.back = `${Math.max(1, Math.round((S.now() - awaySince) / 1000))}秒間`; awaySince = 0; soon(500); }
}
document.addEventListener("visibilitychange", () => (document.hidden ? leave("hidden") : back()));
window.addEventListener("blur", () => { // 通知などで一瞬だけ外れることがあるので、3秒以上はなれたらロック
  if (!watching()) return;
  if (!sess?.lock) return leave("blur");
  if (!awaySince) awaySince = S.now();
  clearTimeout(blurT); blurT = setTimeout(() => { if (!document.hasFocus()) leave("blur"); }, 3000);
});
window.addEventListener("focus", back);
document.addEventListener("fullscreenchange", () => { if (!document.fullscreenElement && watching()) leave("fs_exit"); });
window.addEventListener("resize", () => { if (phase === "test" && document.fullscreenElement == null && window.innerWidth < screen.availWidth * 0.9) leave("split"); });
for (const ev of ["copy", "cut", "paste"]) document.addEventListener(ev, (e) => { if (watching()) { e.preventDefault(); violate(ev); } }, true);
document.addEventListener("contextmenu", (e) => { if (watching()) { e.preventDefault(); violate("ctx"); } }, true);
document.addEventListener("dragstart", (e) => { if (phase === "test") { e.preventDefault(); violate("drag"); } }, true);
document.addEventListener("selectstart", (e) => { if (phase === "test") e.preventDefault(); }, true);
window.addEventListener("beforeprint", () => violate("print", "印刷"));
window.addEventListener("beforeunload", (e) => { if (phase === "test") { e.preventDefault(); e.returnValue = ""; } });
screen.addEventListener?.("change", () => { if (screen.isExtended) violate("multi", "", true); });
$("#coverBtn").addEventListener("click", async () => { await enterFs(); back(); $("#cover").classList.add("hide"); });

/* ---------- 画面ロック ---------- */
function showLock() { locked = true; lockOk = false; $("#cover").classList.add("hide"); $("#lockc").classList.remove("hide"); drawLock(); }
function drawLock() {
  $("#lockT").textContent = lockOk ? "先生がロックを解除しました" : "画面がロックされました";
  $("#lockP").textContent = lockOk ? "「試験にもどる」を押して、続きから答えましょう。" : "試験画面からはなれたため、問題が見られなくなりました。先生が解除するまで、このまま待ちましょう。残り時間は進んでいます。";
  $("#lockIcon").textContent = lockOk ? "lock_open" : "lock";
  $("#lockBtn").classList.toggle("hide", !lockOk);
}
$("#lockBtn").addEventListener("click", async () => { await enterFs(); back(); locked = false; lockOk = false; $("#lockc").classList.add("hide"); });

/* ---------- 提出 ---------- */
$("#finish").addEventListener("click", () => {
  const un = items.filter((i) => !answeredOf(i)).length;
  $("#confirmP").textContent = (un ? `まだ答えていない問題が ${un} 問あります。` : "すべての問題に答えています。") + "提出すると、もう直せません。";
  $("#confirm").classList.remove("hide");
});
$("#confirmNo").addEventListener("click", () => $("#confirm").classList.add("hide"));
$("#confirmYes").addEventListener("click", () => submit("self"));
async function submit(how) {
  if (phase !== "test") return; phase = "done"; clearTimeout(syncT);
  for (const it of items) if (it.type === "order" && Array.isArray(att.answers[it.id])) att.answers[it.id] = att.answers[it.id].map((ix) => it.tokens.find((t) => t.i === ix).t).join(" ");
  const p = { vio: pend.vio.splice(0), back: pend.back, answers: att.answers, answered: items.filter(answeredOf).length, cur: "", submit: how };
  bkPut({ form: att.form, answers: att.answers, t: S.now(), final: p }); // 届くまで端末に残す（開き直しても送り直せる）
  if (how === "time") { $("#confirm").classList.add("hide"); $("#sending").classList.remove("hide"); await S.sleep(Math.random() * 6000); } // 時間切れのとき、全員が同時に送らないように少しずらす
  sendFinal(p);
}
/* 提出を送る。届くまで送り直し続け、届かないあいだは「まだ送れていない」とはっきり伝える */
async function sendFinal(p) {
  phase = "sending"; clearTimeout(syncT); show("test");
  ["confirm", "cover", "wait", "lockc"].forEach((x) => $("#" + x).classList.add("hide")); $("#sending").classList.remove("hide");
  p = { ...p, tid: TID, claim: true };
  for (let n = 0; ; n++) {
    try { const r = await S.rpc("stuSync", p); if (r.status === "submitted") break; } catch { /* 送り直す */ }
    if (n >= 3) { $("#sendT").textContent = "まだ提出が届いていません"; $("#sendP").textContent = "答えはこの端末に残っています。自動で送り直しているので、この画面のまま先生に知らせてください。"; $("#sending .mi").textContent = "cloud_off"; }
    await S.sleep(Math.min(15000, 1500 * (n + 1)) + Math.random() * 1500);
  }
  $("#sending").classList.add("hide"); toDone();
}
/* ほかのタブ（または端末）で開かれた：このタブは止める */
function gone() {
  phase = "gone"; clearTimeout(syncT); show("test");
  ["confirm", "cover", "wait", "lockc", "sending"].forEach((x) => $("#" + x).classList.add("hide")); $("#q").innerHTML = ""; $("#gone").classList.remove("hide");
  try { navigator.keyboard?.unlock?.(); if (document.fullscreenElement) document.exitFullscreen(); } catch { /* そのまま */ }
}
function toDone() {
  phase = "done"; clearTimeout(syncT); bkDel(); $("#sending").classList.add("hide"); $("#confirm").classList.add("hide"); $("#cover").classList.add("hide"); $("#wait").classList.add("hide"); $("#lockc").classList.add("hide");
  document.body.classList.remove("lock"); show("done");
  try { navigator.keyboard?.unlock?.(); if (document.fullscreenElement) document.exitFullscreen(); } catch { /* そのまま */ }
  checkResult();
}

/* ---------- 結果（先生が返却すると表示される） ---------- */
let resT = 0, shown = false;
async function checkResult() {
  clearTimeout(resT); if (shown) return;
  try {
    const r = await S.rpc("stuResult");
    if (r && r.released) { shown = true; $("#doneCard").classList.add("hide"); renderResult($("#result"), r, r.F, { student: true }); return; }
  } catch { /* 次の回にもう一度 */ }
  resT = setTimeout(checkResult, jitter(20000));
}
