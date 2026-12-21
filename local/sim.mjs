// 40人が同時に受ける流れを、サーバーの処理だけで確かめる：node local/sim.mjs
import { makeGas } from "./server.mjs";
import assert from "node:assert/strict";

const G = makeGas(), T = "owner@school.example", N = 40, CLS = "3";
const stu = (k) => `s${String(k).padStart(2, "0")}@school.example`;
const KEY = G.call(T, "tchBoot", []).key, FORMS = G.ctx.FORMS, NF = Object.keys(FORMS).length, F3 = Math.min(3, NF), F5 = Math.min(5, NF), NQ = FORMS[1].items.length;
let ok = 0; const check = (c, m) => { assert.ok(c, m); ok++; };

// 権限：生徒は教師の API を呼べない
assert.throws(() => G.call(stu(1), "tchBoot", []), /teacher/); ok++;
assert.throws(() => G.call("t1234@school.example", "tchBoot", []), /teacher/); ok++; // TEACHER_PATTERN がなければ所有者だけ
G.ctx.PropertiesService.getScriptProperties().setProperty("TEACHER_PATTERN", "^t\\d");
check(G.call("t1234@school.example", "tchBoot", []).key, "TEACHER_PATTERN に合うアカウントは教師");
assert.throws(() => G.call("t1234@other.example", "tchPoll", ["1"]), /teacher/); ok++;
assert.throws(() => G.call(stu(1), "tchBoot", []), /teacher/); ok++;

// 入室（待機）
for (let k = 1; k <= N; k++) { const r = G.call(stu(k), "stuJoin", [{ sid: "103" + String(k).padStart(2, "0"), name: "生徒 " + k, ua: "CrOS" }]); check(r.att.status === "waiting", "待機"); }
assert.throws(() => G.call(stu(41), "stuJoin", [{ sid: "12345", name: "x" }]), /input/); ok++;
// 番号の形：学年・組・出席番号が school.config.mjs の範囲に合わないものは受けつけない
for (const bad of ["20301", "19901", "10300", "10399", "1031", "103011"]) { assert.throws(() => G.call(stu(41), "stuJoin", [{ sid: bad, name: "生徒 41" }]), /input/, bad); ok++; }
let p = G.call(T, "tchPoll", [CLS]); check(p.attempts.length === N && p.counts[CLS] === N, "40人が見える");

// 画面ロックをオンにして開始
G.call(T, "tchAct", [CLS, "lock", true]);
G.call(T, "tchAct", [CLS, "start", { durationMin: 25, form: F3, lock: true }]);
for (let k = 1; k <= N; k++) { const r = G.call(stu(k), "stuSync", [{ start: true }]); check(r.status === "active" && r.form === F3 && r.sess.lock, "開始"); }

// 答える：番号の小さい半分は全問正解、残りは無解答に近い
const F = FORMS[F3];
const right = (it) => { const a = KEY[it.id].a[0]; if (it.type === "multi") return a.split(" | "); if (it.type !== "order") return a;
  const used = new Set(), out = []; let rest = a; // 語句（2語のものもある）を前から順に当てはめる
  while (rest) { const i = it.tokens.findIndex((t, j) => !used.has(j) && (rest === t || rest.startsWith(t + " "))); assert.ok(i >= 0, it.id); used.add(i); out.push(i); rest = rest.slice(it.tokens[i].length).trim(); }
  return out; };
for (let k = 1; k <= N; k++) {
  const ans = {}; if (k <= 20) F.items.forEach((it) => (ans[it.id] = right(it))); else ans[F.items[0].id] = "zzz";
  G.call(stu(k), "stuSync", [{ answers: ans, answered: Object.keys(ans).length, cur: F.items[0].id }]);
}

// 生徒5がタブを切りかえた → ロック。2回目の依頼で回数がふえない
let r = G.call(stu(5), "stuSync", [{ vio: [{ t: Date.now(), k: "hidden", c: 1 }], lock: true }]);
check(r.locked && r.lockN === 1, "ロックされた");
r = G.call(stu(5), "stuSync", [{ vio: [{ t: Date.now(), k: "blur", c: 1 }], lock: true }]); check(r.lockN === 1, "ロック中は回数をふやさない");
p = G.call(T, "tchPoll", [CLS]); check(p.attempts.find((a) => a.email === stu(5)).locked, "教師にロック中と見える");
G.call(T, "tchUnlock", [[stu(5)]]);
r = G.call(stu(5), "stuSync", [{}]); check(!r.locked, "解除された");
r = G.call(stu(5), "stuSync", [{ vio: [{ t: Date.now(), k: "fs_exit", c: 1 }], lock: true }]); check(r.locked && r.lockN === 2, "2回目のロック");
G.call(T, "tchAct", [CLS, "lock", false]); r = G.call(stu(5), "stuSync", [{}]); check(!r.locked, "ロックをオフにすると全員解除");
G.call(T, "tchAct", [CLS, "lock", true]); r = G.call(stu(5), "stuSync", [{}]); check(r.locked, "オンにもどすと、解除していない分はロックにもどる");
G.call(T, "tchUnlock", [[stu(5)]]);

// 他人の答えは変えられない（自分のメールの記録だけ）／ほかのフォームの問題IDは捨てる
G.call(stu(6), "stuSync", [{ answers: { "F1-A1": ["x"], [F.items[0].id]: right(F.items[0]) }, answered: 1 }]);
if (F3 !== 1) check(!("F1-A1" in JSON.parse(G.props.get("a:" + stu(6))).answers), "別フォームの答えは保存しない"); // デモはフォームが1つなので確かめられない

// 1〜10番は自分で提出、11〜40番は時間切れ（生徒が送る）／40番は送れないまま
for (let k = 1; k <= 39; k++) G.call(stu(k), "stuSync", [{ submit: k <= 10 ? "self" : "time" }]);
r = G.call(stu(1), "stuSync", [{ answers: {}, submit: "self" }]); check(r.status === "submitted", "提出後は変わらない");
check(Object.keys(JSON.parse(G.props.get("a:" + stu(1))).answers).length === NQ, "提出後の書きかえを受けつけない");

// 返却前は結果が見えない
check(!G.call(stu(1), "stuResult", []).released, "返却前");
G.call(T, "tchAct", [CLS, "stop"]);
G.call(T, "tchAct", [CLS, "release", true]);
r = G.call(stu(1), "stuResult", []); check(r.released && r.score === 100, "全問正解は100点：" + r.score);
r = G.call(stu(30), "stuResult", []); check(r.released && r.score === 0, "無解答は0点");
r = G.call(stu(40), "stuResult", []); check(r.released && r.score === 0, "未提出で終了も採点される");
check(r.items.length === NQ && r.items[0].ex, "解説つき");

// 終了から2分たったら、スプレッドシートへ移す
const s = JSON.parse(G.props.get("s:" + CLS)); s.endAt -= 3 * 60000; G.props.set("s:" + CLS, JSON.stringify(s)); G.cache.delete("s:" + CLS);
const before = G.stats.maxProps;
p = G.call(T, "tchPoll", [CLS]);
check([...G.props.keys()].filter((k) => k.startsWith("a:")).length === 0, "プロパティから消えた");
check(G.sheets["記録"].length === N + 1, "記録シートに40人：" + G.sheets["記録"].length);
check(p.attempts.length === N, "移したあとも教師に見える");
G.cache.clear();
r = G.call(stu(2), "stuResult", []); check(r.released && r.score === 100, "移したあとも生徒が結果を見られる");
r = G.call(stu(2), "stuSync", [{}]); check(r.status === "submitted", "移したあとの同期");
const all = G.call(T, "tchAll", []); check(all.attempts.length === N, "成績タブ");
// 記録を消すと受け直せる
G.call(T, "tchDelete", [stu(2)]); check(G.sheets["記録"].length === N, "1行消えた");
check(G.call(stu(2), "stuHello", []).att === null, "受け直せる");

// 問題は開始まで渡さない／タブは最後に開いた1つだけ
{ const A = "t1@school.example";
  G.call(A, "stuJoin", [{ sid: "10501", name: "タブ 太郎", tid: "tabA" }]);
  let h = G.call(A, "stuHello", []); check(!h.F, "開始前は問題を返さない");
  let r = G.call(A, "stuSync", [{ tid: "tabA", wantF: true }]); check(!r.F, "開始前は wantF でも返さない");
  G.call(T, "tchAct", ["5", "start", { durationMin: 25, form: F5 }]);
  r = G.call(A, "stuSync", [{ tid: "tabA", start: true, wantF: true }]); check(r.F && r.F.items.length === NQ, "開始したら問題を返す");
  check(!JSON.stringify(r.F).includes('"ex"') && !(r.F.items[0].a), "問題に正答・解説が入っていない");
  const it = r.F.items.find((i) => i.type === "single");
  G.call(A, "stuSync", [{ tid: "tabA", answers: { [it.id]: it.choices[0] }, answered: 1 }]);
  h = G.call(A, "stuHello", []); check(h.F && h.F.items.length === NQ, "読みこみ直したら問題を返す");
  r = G.call(A, "stuSync", [{ tid: "tabB", claim: true }]); check(!r.other, "新しいタブが受験するタブになる");
  r = G.call(A, "stuSync", [{ tid: "tabA", answers: {}, submit: "self" }]); check(r.other && r.status === "active", "古いタブは止められ、提出もできない");
  check(Object.keys(JSON.parse(G.props.get("a:" + A)).answers).length === 1, "古いタブの書きこみは捨てる");
  r = G.call(A, "stuSync", [{ tid: "tabC", claim: true, answers: { [it.id]: it.choices[1] }, submit: "self" }]); check(r.status === "submitted", "送り直しの提出は届く");
  G.call(T, "tchAct", ["5", "release", true]);
  r = G.call(A, "stuResult", []); check(r.released && r.F && r.F.items.length === NQ, "結果といっしょに問題を返す");
}
console.log(`OK ${ok} 件。プロパティの最大使用量 ${(before / 1024).toFixed(1)} KB（40人・受験中）／呼び出し ${G.stats.calls} 回`);
console.log("記録シートの例：", G.sheets["記録"][1].slice(0, 10).join(" | "));
