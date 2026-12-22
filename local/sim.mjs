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

// 少人数授業：1つの組を2つの教室に分け、別々の時間に実施する／ほかの組の生徒が入る教室もある
{ const R = (n) => `g${n}@school.example`, rid = (name) => G.call(T, "tchPoll", ["1"]).rooms.find((r) => r.name === name).id;
  let x = G.call(T, "tchRoom", ["add", { name: "1組 少人数A" }]); const A = x.id;
  x = G.call(T, "tchRoom", ["add", { name: "1組 少人数B" }]); const B = x.id;
  check(A !== B && rid("1組 少人数B") === B, "教室を追加できる");
  assert.throws(() => G.call(T, "tchRoom", ["add", { name: "1組 少人数A" }]), /same name/); ok++;
  assert.throws(() => G.call(stu(1), "tchRoom", ["add", { name: "x" }]), /teacher/); ok++;
  let h = G.call(R(1), "stuHello", []); check(h.rooms.some((r) => r.id === A) && h.rooms.some((r) => r.id === B), "生徒の選択肢に追加した教室が出る");
  for (let k = 1; k <= 6; k++) G.call(R(k), "stuJoin", [{ sid: "101" + String(k).padStart(2, "0"), name: "少人数 " + k, room: k <= 3 ? A : B, tid: "t" + k }]);
  G.call(R(7), "stuJoin", [{ sid: "10207", name: "二組 七", room: B, tid: "t7" }]); // 2組の生徒が B に入る
  G.call(R(8), "stuJoin", [{ sid: "10108", name: "組のまま", tid: "t8" }]); // 教室を選ばない → 1組の教室
  assert.throws(() => G.call(R(9), "stuJoin", [{ sid: "10109", name: "まちがい", room: "nope" }]), /room/); ok++;
  p = G.call(T, "tchPoll", [A]); check(p.attempts.length === 3 && p.counts[A] === 3 && p.counts[B] === 4, "教室ごとの名簿と人数");
  check(G.call(T, "tchPoll", ["1"]).attempts.some((a) => a.email === R(8)), "選ばなかった生徒は組の教室");
  // A だけ開始。B は待機のまま
  G.call(T, "tchAct", [A, "lock", true]);
  G.call(T, "tchAct", [A, "start", { durationMin: 20, form: F3, lock: true }]);
  for (let k = 1; k <= 6; k++) { const r = G.call(R(k), "stuSync", [{ tid: "t" + k, start: true, wantF: true }]); check(k <= 3 ? r.status === "active" && r.F && r.form === F3 : r.status === "waiting" && !r.F, "A だけ始まる " + k); }
  // A のロックは B に効かない
  let r = G.call(R(1), "stuSync", [{ tid: "t1", vio: [{ t: Date.now(), k: "hidden", c: 1 }], lock: true }]); check(r.locked, "A でロック");
  r = G.call(R(4), "stuSync", [{ tid: "t4", vio: [{ t: Date.now(), k: "hidden", c: 1 }], lock: true }]); check(!r.locked, "B はロックしない（B はオフ）");
  // 教室のまちがいを先生が直す（待機中だけ）
  check(G.call(T, "tchMove", [[R(6), R(1)], A]).moved === 1, "待機中の生徒だけ移せる");
  r = G.call(R(6), "stuSync", [{ tid: "t6", start: true }]); check(r.room === A && r.status === "active", "移した生徒は A の試験に入る");
  // 実施中の教室は片づけられない
  assert.throws(() => G.call(T, "tchRoom", ["hide", { id: A }]), /open/); ok++;
  // A を終了・返却。B はまだ
  G.call(T, "tchAct", [A, "stop"]); G.call(T, "tchAct", [A, "release", true]);
  r = G.call(R(2), "stuResult", []); check(r.released, "A は返却された");
  h = G.call(R(10), "stuHello", []); check(!h.rooms.some((r) => r.id === A) && h.rooms.some((r) => r.id === B), "終わった教室は選択肢から消える");
  assert.throws(() => G.call(R(10), "stuJoin", [{ sid: "10110", name: "おそい", room: A }]), /room/); ok++;
  // 別の時間に B を開始（別のフォーム）
  G.call(T, "tchAct", [B, "start", { durationMin: 20, form: F5 }]);
  r = G.call(R(4), "stuSync", [{ tid: "t4", start: true, wantF: true }]); check(r.status === "active" && r.form === F5, "B はあとから別のフォームで始まる");
  r = G.call(R(7), "stuSync", [{ tid: "t7", start: true }]); check(r.status === "active", "2組の生徒も B で受けられる");
  check(!G.call(R(4), "stuResult", []).released, "B は返却前");
  // A は終了から2分で記録シートへ移る。B は受験中のまま
  const sA = JSON.parse(G.props.get("s:" + A)); sA.endAt -= 3 * 60000; G.props.set("s:" + A, JSON.stringify(sA)); G.cache.delete("s:" + A);
  p = G.call(T, "tchPoll", [A]);
  check(!G.props.get("a:" + R(1)) && G.props.get("a:" + R(4)), "A だけ記録シートへ移る");
  check(p.attempts.length === 4, "移したあとも A の名簿に見える");
  const tall = G.call(T, "tchAll", []); check(tall.attempts.find((a) => a.email === R(7)).cls === "2", "成績は組でまとめられる（2組の生徒は2組）");
  G.call(T, "tchAct", [B, "stop"]);
  G.call(T, "tchRoom", ["hide", { id: A }]);
  check(!G.call(R(11), "stuHello", []).rooms.some((r) => r.id === A) && G.call(T, "tchPoll", ["1"]).rooms.find((r) => r.id === A).hidden, "片づけた教室は選択肢から消える");
  r = G.call(R(2), "stuResult", []); check(r.released, "片づけたあとも結果は見られる");
}
// 記録の重複：1人の記録は、記録シートでも教師用画面でもいつも1つ
{ const D = (n) => `d${n}@school.example`, rowsOf = (e) => G.sheets["記録"].slice(1).filter((r) => r[0] === e);
  const run = (room, ids, submit) => { // 入室 → 開始 → 終了 → 2分たつ
    ids.forEach((n) => G.call(D(n), "stuJoin", [{ sid: "102" + String(n).padStart(2, "0"), name: "重複 " + n, room, tid: "d" + n }]));
    G.call(T, "tchAct", [room, "start", { durationMin: 20, form: 1 }]);
    ids.forEach((n) => { G.call(D(n), "stuSync", [{ tid: "d" + n, start: true }]); if (submit) G.call(D(n), "stuSync", [{ tid: "d" + n, submit: "self" }]); });
    G.call(T, "tchAct", [room, "stop"]);
    const s = JSON.parse(G.props.get("s:" + room)); s.endAt -= 3 * 60000; G.props.set("s:" + room, JSON.stringify(s)); G.cache.delete("s:" + room);
  };
  const add = (name) => G.call(T, "tchRoom", ["add", { name }]).id, bad = [];
  const see = (c, m) => { if (c) ok++; else bad.push(m); };
  // 1. 教師用画面が2つ開いていて、同時に記録を移す
  const A = add("重複A"); run(A, [1, 2, 3], true);
  G.hooks.onTryLock = () => G.call(T, "tchPoll", [A]);
  let q = G.call(T, "tchPoll", [A]);
  see([1, 2, 3].every((n) => rowsOf(D(n)).length === 1), "同時に移すと記録シートに重複：" + rowsOf(D(1)).length + "行");
  see(q.attempts.length === 3 && q.counts[A] === 3, "同時に移すと画面に重複：" + q.attempts.length + "人");
  // 2. シートに書いたあと、プロパティを消す前に処理が止まった → 次の回にもう一度移す
  const B = add("重複B"); run(B, [4], true);
  const keep = G.props.get("a:" + D(4)); G.call(T, "tchPoll", [B]); G.props.set("a:" + D(4), keep); G.call(T, "tchPoll", [B]);
  see(rowsOf(D(4)).length === 1, "途中で止まると重複：" + rowsOf(D(4)).length + "行");
  see(!G.props.get("a:" + D(4)), "やり直しでプロパティは片づく");
  // 3. 未提出のまま記録シートへ移った生徒が、もう一度入室する
  const C = add("重複C"), C2 = add("重複C2"); run(C, [5], false); G.call(T, "tchPoll", [C]);
  G.call(D(5), "stuJoin", [{ sid: "10205", name: "重複 5", room: C2, tid: "x" }]);
  see(!G.props.get("a:" + D(5)), "入室し直すと移した記録が復活する");
  G.call(T, "tchPoll", [C]); see(rowsOf(D(5)).length === 1, "入室し直すと重複：" + rowsOf(D(5)).length + "行");
  // 4. すでに重複した記録：画面では1つにまとめ、cleanDuplicates で控えのシートへ移す。提出ずみを優先して残す
  const good = rowsOf(D(1))[0], old = good.slice(), oa = JSON.parse(old[10]); oa.status = "active"; oa.updatedAt += 9999; old[10] = JSON.stringify(oa);
  G.sheets["記録"].splice(1, 0, old, good.slice()); G.cache.clear();
  q = G.call(T, "tchPoll", [A]); see(q.attempts.filter((a) => a.email === D(1)).length === 1 && q.attempts.find((a) => a.email === D(1)).status === "submitted", "すでにある重複が画面に出る");
  see(G.call(T, "tchAll", []).attempts.filter((a) => a.email === D(1)).length === 1, "成績タブに重複が出る");
  if (G.ctx.cleanDuplicates) {
    const before = new Set(G.sheets["記録"].slice(1).map((r) => r[0])).size; G.ctx.cleanDuplicates();
    see(rowsOf(D(1)).length === 1 && JSON.parse(rowsOf(D(1))[0][10]).status === "submitted" && G.sheets["記録"].length === before + 1, "片づけで1人1行になり、だれも消えない");
    see(G.sheets["重複の控え"].length >= 3, "消さずに控えへ移す");
  } else bad.push("cleanDuplicates がない");
  // 5. 記録を消すと、重複していた行もすべて消える
  G.sheets["記録"].push(rowsOf(D(2))[0].slice()); G.call(T, "tchDelete", [D(2)]); see(rowsOf(D(2)).length === 0, "消しても残る：" + rowsOf(D(2)).length + "行");
  assert.deepEqual(bad, []);
}
console.log(`OK ${ok} 件。プロパティの最大使用量 ${(before / 1024).toFixed(1)} KB（40人・受験中）／呼び出し ${G.stats.calls} 回`);
console.log("記録シートの例：", G.sheets["記録"][1].slice(0, 10).join(" | "));
