/**
 * 動作確認用デモ（英語クイズ）GAS 版
 * Chromebook で40人程度が同時に受けることを想定した、Google Apps Script のウェブテスト。問題は questions.mjs で作る。
 *
 * デプロイ：ウェブアプリ／次のユーザーとして実行＝自分／アクセスできるユーザー＝ドメイン内の全員
 *   生徒用 …/exec 　教師用 …/exec?page=teacher
 * 生徒は学校の Google アカウントで開く。メールアドレスは自動で記録され、受験記録はメールアドレスごとに1つ。
 * 教師用画面を開けるのは、このスクリプトの所有者と、スクリプト プロパティ TEACHERS に書いたメールアドレス（カンマ区切り）。
 *   学校で先生用アカウントの名前に決まりがあるときは、school.config.mjs の teacher.pattern か、スクリプト プロパティ
 *   TEACHER_PATTERN に正規表現を書くと、所有者と同じドメインでその形のアカウントも先生として扱う（例：^t\d）。
 * 学校ごとに決める設定（先生の決め方、学年・組、名前など）は school.config.mjs にあり、Data.gs の CONFIG に入る。
 *
 * データの置き場所
 *   受験中：スクリプト プロパティ（a:メール＝受験データ、s:教室＝実施の設定、u:メール＝先生が解除したロックの回数、rooms＝追加した教室）
 *   生存確認：スクリプト キャッシュ（hb:メール）
 *   終了後：スプレッドシート「（テストの名前）_記録」の「記録」シート（終了から2分たつと移す。プロパティの容量をあけるため）
 * 問題と解答キーは Data.gs にあり、生徒には問題だけを送る。採点はサーバーで行う。
 *
 * 実施の単位は「教室」。開始・終了・画面ロック・返却は教室ごとに行う。
 *   はじめから 1〜9組の教室がある（id は '1'〜'9'）。少人数授業などで分けるときは、先生が教室を追加する（id は 'r'＋時刻）。
 *   生徒は入室のときに教室を選ぶ（選ばなければ自分の組）。成績と分析は、これまでどおり組ごとにまとめる。
 */
function nf_() { return Object.keys(FORMS).length; } // フォームの数（本番は9、デモは1）。Data.gs より先に読まれても困らないよう関数にする
function classes_() { return CONFIG.classes.map(String); } // 組の一覧（school.config.mjs）。Data.gs より先に読まれても困らないよう関数にする
/** 生徒の番号「学年1けた＋組2けた＋出席番号2けた」を読む。形や範囲が合わなければ null */
function parseSid_(sid) {
  var m = /^(\d)(\d\d)(\d\d)$/.exec(String(sid || ''));
  if (!m || +m[1] !== CONFIG.grade || CONFIG.classes.indexOf(+m[2]) < 0 || +m[3] < 1 || +m[3] > CONFIG.maxNumber) return null;
  return { cls: String(+m[2]), no: +m[3] };
}
var MAX_ROOMS = 40;              // 追加できる教室の数（片づけた教室もふくむ）
var GRACE = 60 * 1000;          // 終了時刻のあとに答えの保存を受けつける時間（通信の遅れ用）
var ARCHIVE_AFTER = 2 * 60 * 1000;
var SHEET = '記録';
var HEAD = ['メール', '組', '番号', '氏名', 'フォーム', '状態', '得点', '提出時刻', '記録された操作の回数', '操作の内容', 'データ'];

/* ---------- 画面 ---------- */
function doGet(e) {
  var teacher = e && e.parameter && e.parameter.page === 'teacher';
  if (teacher && !isTeacher_()) {
    return HtmlService.createHtmlOutput('<p style="font:16px sans-serif;padding:24px">このアカウントでは教師用画面を開けません。</p>').setTitle(CONFIG.title);
  }
  return HtmlService.createHtmlOutputFromFile(teacher ? 'Teacher' : 'Student')
    .setTitle(teacher ? CONFIG.title + '｜教師用' : CONFIG.title + (CONFIG.subtitle ? '（' + CONFIG.subtitle + '）' : ''))
    .addMetaTag('viewport', 'width=device-width, initial-scale=1')
    .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.DEFAULT);
}

/** 初回だけ、スクリプト エディタでこの関数を実行して権限を許可する。記録用のスプレッドシートも作る */
function setup() {
  var ss = book_();
  Logger.log('記録用スプレッドシート：' + ss.getUrl());
  Logger.log('教師用画面：デプロイした URL の末尾に ?page=teacher をつけて開きます。');
  var mode = CONFIG.teacher.mode, list = String(P_().getProperty('TEACHERS') || '').trim();
  if (mode === 'owner') Logger.log('教師用画面を開けるのは、所有者（' + owner_() + '）だけです。');
  if (mode === 'list') Logger.log(list ? '教師用画面を開けるのは、所有者と、スクリプト プロパティ TEACHERS の ' + list.split(/[\s,]+/).length + ' 人です。' : '【まだ設定が必要です】スクリプト プロパティ TEACHERS に、ほかの先生のメールアドレスをカンマ区切りで書いてください。書くまでは所有者だけが開けます。');
  if (mode === 'pattern') Logger.log('教師用画面を開けるのは、所有者と、同じドメインで @ より前が ' + teacherPattern_() + ' に合うアカウントです。生徒のアカウントが合わないことを、必ず生徒のアカウントで確かめてください。');
}

/* ---------- だれが開いているか ---------- */
function me_() { return String(Session.getActiveUser().getEmail() || '').toLowerCase(); }
function owner_() { return String(Session.getEffectiveUser().getEmail() || '').toLowerCase(); }
function isTeacher_(email) {
  email = email || me_();
  if (!email) return false;
  var o = owner_(), dom = o.split('@')[1] || '';
  if (email === o) return true;
  var extra = String(P_().getProperty('TEACHERS') || '').toLowerCase().split(/[\s,]+/);
  if (extra.indexOf(email) >= 0) return true;
  var pat = teacherPattern_();
  if (!pat) return false;
  try { return dom !== 'gmail.com' && email.split('@')[1] === dom && new RegExp(pat, 'i').test(email.split('@')[0]); } catch (e) { return false; }
}
/** 先生用アカウントの名前の決まり。スクリプト プロパティ TEACHER_PATTERN があればそれを、なければ school.config.mjs で pattern をえらんだときの値を使う */
function teacherPattern_() { return String(P_().getProperty('TEACHER_PATTERN') || (CONFIG.teacher.mode === 'pattern' ? CONFIG.teacher.pattern : '') || ''); }
function needTeacher_() { if (!isTeacher_()) throw new Error('teacher'); }
function needStudent_() { var e = me_(); if (!e) throw new Error('login'); return e; }

/* ---------- 保存の道具 ---------- */
function P_() { return PropertiesService.getScriptProperties(); }
function C_() { return CacheService.getScriptCache(); }
function getJ_(k) { var v = P_().getProperty(k); return v ? JSON.parse(v) : null; }
function setJ_(k, o) { P_().setProperty(k, JSON.stringify(o)); }

function getSession_(cls) {
  var c = C_().get('s:' + cls);
  if (c) return JSON.parse(c);
  var s = getJ_('s:' + cls) || { state: 'idle' };
  C_().put('s:' + cls, JSON.stringify(s), 600);
  return s;
}
function putSession_(cls, s) { setJ_('s:' + cls, s); C_().put('s:' + cls, JSON.stringify(s), 600); }
function ended_(s, now) { return !!s && (s.state === 'closed' || (s.state === 'open' && now >= s.endAt)); }
function sessView_(s) { return s ? { state: s.state, endAt: s.endAt || 0, form: s.form || 0, released: !!s.released, lock: !!s.lock, durationMin: s.durationMin || 0 } : null; }

/* 受験データ：受験中はプロパティ、終了後はスプレッドシート（読むときはキャッシュを先に見る） */
function getAtt_(email) {
  var a = getJ_('a:' + email);
  if (a) return a;
  var c = C_().get('arc:' + email);
  if (c) return JSON.parse(c);
  var row = findRow_(email);
  if (!row) return null;
  a = JSON.parse(row.values[10]);
  C_().put('arc:' + email, JSON.stringify(a), 21600);
  return a;
}
function unlockOf_(email) { var u = getJ_('u:' + email); return u ? u.unlock || 0 : 0; }
/* 教室：組の教室（'1'〜'9'）と、先生が追加した教室 */
function rooms_() {
  return classes_().map(function (c) { return { id: c, name: CONFIG.grade + '年' + c + '組', cls: c }; }).concat(getJ_('rooms') || []);
}
function roomOf_(a) { return a.room || a.cls; } // 教室を選ばずに入った（または以前の）記録は自分の組
function findRoom_(id) { var r = rooms_().filter(function (x) { return x.id === String(id); }); return r[0] || null; }
function roomName_(id) { var r = findRoom_(id); return r ? r.name : ''; }
/** 生徒が選べる教室：片づけていない、終了していない教室 */
function openRooms_() {
  return rooms_().filter(function (r) { return !r.hidden; }).map(function (r) { var s = getSession_(r.id); return { id: r.id, name: r.name, cls: r.cls || '', state: s.state }; })
    .filter(function (r) { return r.state !== 'closed'; });
}
function lockedOf_(a, s, unlock) { return !!(s && s.lock && a.status !== 'submitted' && (a.lockN || 0) > unlock); }

/* ---------- 生徒の API ---------- */
function stuHello() {
  var email = needStudent_(), a = getAtt_(email), now = Date.now();
  if (!a) return { now: now, email: email, att: null, rooms: openRooms_() };
  var s = getSession_(roomOf_(a));
  return { now: now, email: email, att: a, roomName: roomName_(roomOf_(a)), rooms: a.status === 'waiting' ? openRooms_() : [], sess: sessView_(s), locked: lockedOf_(a, s, unlockOf_(email)), F: a.status === 'active' && a.form ? FORMS[a.form] : null };
}

function stuJoin(p) {
  var email = needStudent_(), now = Date.now();
  var sid = String(p && p.sid || ''), name = String(p && p.name || '').replace(/\s+/g, ' ').trim().slice(0, 30);
  var m = parseSid_(sid);
  if (!m || name.length < 2) throw new Error('input');
  var room = String(p.room || m.cls), rm = findRoom_(room);
  if (!rm || rm.hidden || getSession_(room).state === 'closed') throw new Error('room');
  var a = getAtt_(email);
  if (a && a.status !== 'waiting') return stuHello(); // 開始したあとの記録は書きなおさない（記録シートへ移した記録が、もう1つできるのを防ぐ）
  if (!a) {
    a = { cls: m.cls, sid: sid, name: name, email: email, form: 0, status: 'waiting', answers: {}, answered: 0, cur: '', violations: [], vcount: 0, startedAt: 0, submittedAt: 0, how: '', ua: String(p.ua || '').slice(0, 120), lockN: 0, tid: String(p.tid || '').slice(0, 24), room: room, joinedAt: now, updatedAt: now };
  } else { // 待機中なら番号・氏名を直せる。あとから開いたタブが受験するタブになる
    a.cls = m.cls; a.sid = sid; a.name = name; a.tid = String(p.tid || '').slice(0, 24); a.room = room; a.updatedAt = now;
  }
  setJ_('a:' + email, a);
  C_().put('hb:' + email, String(now), 21600);
  return stuHello();
}

/**
 * 生徒の画面から定期的に呼ぶ（待機中は数秒ごと、試験中は答えが変わったときと20秒ごと）。
 * p = { tid, claim:true, wantF:true, answers, cur, answered, vio:[{t,k,d,q,c}], lock:true, back:'12秒間', start:true, submit:'self'|'time' }
 *   tid：タブごとの番号。受験できるのは最後に開いた（claim した）タブだけで、ほかのタブには other:true を返して何も受けつけない
 *   wantF：受験中なら問題（そのフォームの分だけ）を返す。問題は開始するまで生徒の端末に送らない
 */
function stuSync(p) {
  p = p || {};
  var email = needStudent_(), now = Date.now();
  C_().put('hb:' + email, String(now), 21600);
  var a = getJ_('a:' + email);
  if (!a) { var arc = getAtt_(email); if (arc) return stateFor_(email, arc, now); throw new Error('noatt'); }
  var s = getSession_(roomOf_(a)), changed = false;
  if (a.status === 'submitted') return stateFor_(email, a, now, s);
  var tid = String(p.tid || '').slice(0, 24);
  if (p.claim && tid) { a.tid = tid; changed = true; }
  else if (a.tid && tid && a.tid !== tid) { var o = stateFor_(email, a, now, s); o.other = true; return o; }

  if (p.start && a.status === 'waiting' && s.state === 'open' && now < s.endAt) {
    a.status = 'active'; a.form = s.form || ((+a.cls - 1) % nf_()) + 1; a.startedAt = now; changed = true;
  }
  var open = a.status === 'active' && !(s.state === 'closed' && now > (s.endAt || 0) + GRACE) && !(s.endAt && now > s.endAt + GRACE);
  if (open && p.answers && typeof p.answers === 'object') {
    a.answers = cleanAnswers_(p.answers, a.form); a.answered = Math.max(0, Math.min(99, +p.answered || 0)); a.cur = String(p.cur || '').slice(0, 12); changed = true;
  }
  if (p.vio && p.vio.length) {
    p.vio.slice(0, 20).forEach(function (v) {
      if (a.violations.length < 60) a.violations.push({ t: +v.t || now, k: String(v.k || '').slice(0, 12), d: String(v.d || '').slice(0, 40), q: String(v.q || '').slice(0, 6) });
      if (v.c) a.vcount++;
    });
    changed = true;
  }
  if (p.back && a.violations.length) { a.violations[a.violations.length - 1].d = String(p.back).slice(0, 20); changed = true; }
  if (p.lock && s.lock && a.status !== 'submitted') {
    var un = unlockOf_(email);
    if ((a.lockN || 0) <= un) { a.lockN = un + 1; changed = true; } // すでにロック中なら回数をふやさない
  }
  if (p.submit && a.status === 'active') {
    if (open && p.answers) a.answers = cleanAnswers_(p.answers, a.form);
    a.status = 'submitted'; a.submittedAt = now; a.how = p.submit === 'time' ? 'time' : 'self'; changed = true;
  }
  if (changed) { a.updatedAt = now; setJ_('a:' + email, a); }
  var out = stateFor_(email, a, now, s);
  if (p.wantF && a.status === 'active' && a.form) out.F = FORMS[a.form];
  return out;
}
function stateFor_(email, a, now, s) {
  s = s || getSession_(roomOf_(a));
  return { now: now, status: a.status, form: a.form, vcount: a.vcount, room: roomOf_(a), sess: sessView_(s), locked: lockedOf_(a, s, unlockOf_(email)), lockN: a.lockN || 0 };
}
function cleanAnswers_(x, form) {
  var F = FORMS[form], out = {};
  if (!F) return out;
  F.items.forEach(function (it) {
    var v = x[it.id];
    if (v == null) return;
    if (Array.isArray(v)) out[it.id] = v.slice(0, 12).map(function (y) { return typeof y === 'number' ? y : String(y).slice(0, 160); });
    else out[it.id] = String(v).slice(0, 160);
  });
  return out;
}

/** 返却された結果。返却前は { released:false } */
function stuResult() {
  var email = needStudent_(), a = getAtt_(email);
  if (!a || !a.form) return { released: false };
  var s = getSession_(roomOf_(a)), now = Date.now();
  if (!s.released || !(a.status === 'submitted' || ended_(s, now))) return { released: false };
  var r = grade_(a, FORMS[a.form], KEY);
  r.released = true; r.F = FORMS[a.form];
  return r;
}

/* ---------- 教師の API ---------- */
function tchBoot() {
  needTeacher_();
  return { now: Date.now(), email: me_(), key: KEY, classes: classes_(), sheetUrl: P_().getProperty('SHEET_ID') ? 'https://docs.google.com/spreadsheets/d/' + P_().getProperty('SHEET_ID') + '/edit' : '' };
}

/** 実施タブ用：全教室の設定と人数、指定した教室の受験データ */
function tchPoll(room) {
  needTeacher_();
  var now = Date.now(), all = P_().getProperties(), sessions = {}, live = [], unlock = {}, rooms = rooms_();
  rooms.forEach(function (r) { sessions[r.id] = all['s:' + r.id] ? JSON.parse(all['s:' + r.id]) : { state: 'idle' }; });
  Object.keys(all).forEach(function (k) {
    if (k.indexOf('a:') === 0) live.push(JSON.parse(all[k]));
    else if (k.indexOf('u:') === 0) unlock[k.slice(2)] = JSON.parse(all[k]).unlock || 0;
  });
  // 時間切れの教室を終了にする／終了から2分たった教室の記録をスプレッドシートへ移す
  rooms.forEach(function (r) {
    var s = sessions[r.id];
    if (s.state === 'open' && now >= s.endAt) { s.state = 'closed'; putSession_(r.id, s); }
  });
  var moved = archive_(live, sessions, now);
  if (moved.length) live = live.filter(function (a) { return moved.indexOf(a.email) < 0; });
  var every = onePer_(live.concat(archived_()));
  var counts = {};
  every.forEach(function (a) { var k = roomOf_(a); counts[k] = (counts[k] || 0) + 1; });
  var list = every.filter(function (a) { return roomOf_(a) === String(room); });
  var hb = C_().getAll(list.map(function (a) { return 'hb:' + a.email; }));
  list = list.map(function (a) { return slim_(a, hb, unlock, sessions[roomOf_(a)]); });
  return { now: now, rooms: rooms, sessions: sessions, counts: counts, attempts: list, sheetUrl: P_().getProperty('SHEET_ID') ? 'https://docs.google.com/spreadsheets/d/' + P_().getProperty('SHEET_ID') + '/edit' : '' };
}
/** 成績・分析タブ用：全員の受験データ */
function tchAll() {
  needTeacher_();
  var now = Date.now(), all = P_().getProperties(), sessions = {}, unlock = {}, live = [], rooms = rooms_();
  rooms.forEach(function (r) { sessions[r.id] = all['s:' + r.id] ? JSON.parse(all['s:' + r.id]) : { state: 'idle' }; });
  Object.keys(all).forEach(function (k) {
    if (k.indexOf('a:') === 0) live.push(JSON.parse(all[k]));
    else if (k.indexOf('u:') === 0) unlock[k.slice(2)] = JSON.parse(all[k]).unlock || 0;
  });
  var list = onePer_(live.concat(archived_())).map(function (a) { return slim_(a, {}, unlock, sessions[roomOf_(a)]); });
  return { now: now, rooms: rooms, sessions: sessions, attempts: list };
}
/* 同じ生徒の記録が2つあるときに残すほう：提出ずみ → 新しいもの → 答えた数が多いもの */
function better_(x, y) {
  var rank = { submitted: 2, active: 1 }, d = (rank[x.status] || 0) - (rank[y.status] || 0) || (x.updatedAt || 0) - (y.updatedAt || 0) || (x.answered || 0) - (y.answered || 0);
  return d >= 0 ? x : y;
}
/** 1人（メールアドレス）につき記録を1つにする */
function onePer_(list) {
  var m = {}, order = [];
  list.forEach(function (a) { if (m[a.email]) m[a.email] = better_(m[a.email], a); else { m[a.email] = a; order.push(a.email); } });
  return order.map(function (e) { return m[e]; });
}
function slim_(a, hb, unlock, s) {
  var x = JSON.parse(JSON.stringify(a));
  x.id = a.email; x.room = roomOf_(a);
  x.updatedAt = Math.max(a.updatedAt || 0, +(hb['hb:' + a.email] || 0));
  x.locked = lockedOf_(a, s, unlock[a.email] || 0);
  return x;
}

/** 実施の操作。act = start / plus / stop / release / reset / lock */
function tchAct(cls, act, arg) {
  needTeacher_();
  cls = String(cls); // 教室の id
  if (!findRoom_(cls)) throw new Error('room');
  var lock = LockService.getScriptLock(); lock.waitLock(10000);
  try {
    var s = getJ_('s:' + cls) || { state: 'idle' }, now = Date.now();
    if (act === 'start' && s.state !== 'open') {
      var d = Math.min(60, Math.max(5, +arg.durationMin || 25));
      s = { state: 'open', durationMin: d, form: Math.min(nf_(), Math.max(1, +arg.form || 1)), startAt: now, endAt: now + d * 60000, released: false, lock: !!arg.lock };
    } else if (act === 'plus' && s.state === 'open') s.endAt += 60000;
    else if (act === 'stop' && s.state === 'open') { s.state = 'closed'; s.endAt = Math.min(s.endAt, now); }
    else if (act === 'release') s.released = !!arg;
    else if (act === 'reset') { s.state = 'idle'; s.released = false; }
    else if (act === 'lock') s.lock = !!arg;
    putSession_(cls, s);
    return { now: now, sess: s };
  } finally { lock.releaseLock(); }
}
/**
 * 教室の追加・片づけ。op = add（arg = { name }）／ hide（arg = { id }）
 *   片づけた教室は実施タブと生徒の選択肢から消える（記録は残る）。組の教室は片づけられない
 */
function tchRoom(op, arg) {
  needTeacher_();
  arg = arg || {};
  var lock = LockService.getScriptLock(); lock.waitLock(10000);
  try {
    var list = getJ_('rooms') || [];
    if (op === 'add') {
      var name = String(arg.name || '').replace(/\s+/g, ' ').trim().slice(0, 30);
      if (!name) throw new Error('name');
      if (list.length >= MAX_ROOMS) throw new Error('too many');
      if (rooms_().some(function (r) { return !r.hidden && r.name === name; })) throw new Error('same name');
      var id; do { id = 'r' + Date.now().toString(36) + Math.floor(Math.random() * 1296).toString(36); } while (findRoom_(id)); // 同時に追加しても重ならない
      list.push({ id: id, name: name, createdAt: Date.now() });
      setJ_('rooms', list);
      return { id: id, rooms: rooms_() };
    }
    if (op === 'hide') {
      var r = list.filter(function (x) { return x.id === String(arg.id); })[0];
      if (!r) throw new Error('room');
      var s = getJ_('s:' + r.id) || { state: 'idle' };
      if (s.state === 'open') throw new Error('open');
      r.hidden = true; setJ_('rooms', list);
      return { rooms: rooms_() };
    }
    throw new Error('op');
  } finally { lock.releaseLock(); }
}
/** 待機中の生徒を別の教室へ移す（教室をまちがえて選んだとき） */
function tchMove(emails, room) {
  needTeacher_();
  var rm = findRoom_(room);
  if (!rm || rm.hidden) throw new Error('room');
  var moved = 0;
  [].concat(emails).forEach(function (e) {
    var a = getJ_('a:' + e); if (!a || a.status !== 'waiting') return;
    a.room = rm.id; a.updatedAt = Date.now(); setJ_('a:' + e, a); moved++;
  });
  return { moved: moved };
}
/** ロックの解除（1人／クラス全員） */
function tchUnlock(emails) {
  needTeacher_();
  [].concat(emails).forEach(function (e) {
    var a = getJ_('a:' + e); if (!a) return;
    setJ_('u:' + e, { unlock: a.lockN || 0 });
  });
  return { ok: true };
}
/** 受験記録を消す（再受験させるとき） */
function tchDelete(email) {
  needTeacher_();
  var lock = LockService.getScriptLock(); lock.waitLock(20000); // 記録シートへ移す処理と重ならないように
  try {
    P_().deleteProperty('a:' + email); P_().deleteProperty('u:' + email);
    if (P_().getProperty('SHEET_ID')) {
      var sh = sheet_(), rows = emailRows_(sh)[email] || [];
      rows.slice().reverse().forEach(function (n) { sh.deleteRow(n); }); // 重複していた行もすべて消す
      SpreadsheetApp.flush();
    }
    C_().removeAll(['arc:' + email, 'hb:' + email, 'archived']);
  } finally { lock.releaseLock(); }
  return { ok: true };
}

/* ---------- スプレッドシート（終了後の記録と成績） ---------- */
function book_() {
  var id = P_().getProperty('SHEET_ID'), ss = null;
  if (id) { try { ss = SpreadsheetApp.openById(id); } catch (e) { ss = null; } }
  if (!ss) {
    ss = SpreadsheetApp.create(CONFIG.title + '_記録');
    P_().setProperty('SHEET_ID', ss.getId());
  }
  var sh = ss.getSheetByName(SHEET);
  if (!sh) {
    sh = ss.getSheets()[0]; sh.setName(SHEET);
    sh.getRange(1, 1, 1, HEAD.length).setValues([HEAD]); sh.setFrozenRows(1);
  }
  return ss;
}
function sheet_() { return book_().getSheetByName(SHEET); }
function archived_() {
  var c = C_().get('archived');
  if (c) return JSON.parse(c);
  if (!P_().getProperty('SHEET_ID')) return [];
  var sh = sheet_(), n = sh.getLastRow(), list = [];
  if (n > 1) sh.getRange(2, 11, n - 1, 1).getValues().forEach(function (r) { if (r[0]) list.push(JSON.parse(r[0])); });
  var j = JSON.stringify(list);
  if (j.length < 90000) C_().put('archived', j, 120);
  return list;
}
function findRow_(email) {
  if (!P_().getProperty('SHEET_ID')) return null;
  var sh = sheet_(), n = sh.getLastRow();
  if (n < 2) return null;
  var col = sh.getRange(2, 1, n - 1, 1).getValues();
  for (var i = 0; i < col.length; i++) {
    if (String(col[i][0]).toLowerCase() === email) return { sheet: sh, row: i + 2, values: sh.getRange(i + 2, 1, 1, HEAD.length).getValues()[0] };
  }
  return null;
}
/** 記録シートの { メール: [行番号, …] } */
function emailRows_(sh) {
  var n = sh.getLastRow(), out = {};
  if (n > 1) sh.getRange(2, 1, n - 1, 1).getValues().forEach(function (r, i) { var e = String(r[0]).toLowerCase(); if (e) (out[e] = out[e] || []).push(i + 2); });
  return out;
}
/**
 * 終了から2分たった教室の記録を記録シートへ移す。何度・同時に呼ばれても、1人1行のままになるようにしている。
 *   ・ロックを取ってからプロパティを読みなおす（待つ間に、ほかの画面がもう移しているかもしれない）
 *   ・すでに行がある生徒は、書き足さずにその行を使う（前の回が、書いたあとに途中で止まったかもしれない）
 */
function archive_(live, sessions, now) {
  var ready = live.filter(function (a) { var s = sessions[roomOf_(a)]; return a.form && s && s.state === 'closed' && now - (s.endAt || 0) > ARCHIVE_AFTER && (a.status === 'submitted' || a.status === 'active'); });
  if (!ready.length) return [];
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(3000)) return [];
  try {
    var all = P_().getProperties(), sh = sheet_(), rowsOf = emailRows_(sh), add = [];
    var emails = ready.map(function (a) { return a.email; });
    var list = emails.filter(function (e) { return all['a:' + e]; }).map(function (e) { return JSON.parse(all['a:' + e]); })
      .filter(function (a) { return a.form && a.status !== 'waiting'; });
    list = list.map(function (a) {
      var n = (rowsOf[a.email] || [])[0];
      if (!n) { add.push(record_(a)); return a; }
      var old = JSON.parse(sh.getRange(n, 11, 1, 1).getValues()[0][0] || '{}'), best = better_(a, old);
      if (best === a) sh.getRange(n, 1, 1, HEAD.length).setValues([record_(a)]);
      return best;
    });
    if (add.length) sh.getRange(sh.getLastRow() + 1, 1, add.length, HEAD.length).setValues(add);
    SpreadsheetApp.flush(); // シートに確実に書いてから、プロパティを消し、ロックをはなす
    list.forEach(function (a) { P_().deleteProperty('a:' + a.email); P_().deleteProperty('u:' + a.email); C_().put('arc:' + a.email, JSON.stringify(a), 21600); });
    C_().remove('archived');
    return emails;
  } finally { lock.releaseLock(); }
}
/** 記録シートの1行 */
function record_(a) {
  var r = grade_(a, FORMS[a.form], KEY);
  var vio = a.violations.map(function (v) { return Utilities.formatDate(new Date(v.t), 'Asia/Tokyo', 'HH:mm:ss') + ' ' + v.k + (v.d ? '(' + v.d + ')' : ''); }).join(' / ');
  return [a.email, +a.cls, a.sid, a.name, a.form, a.status === 'submitted' ? (a.how === 'time' ? '提出（時間切れ）' : '提出') : '未提出で終了', r.score, a.submittedAt ? new Date(a.submittedAt) : '', a.vcount, vio, JSON.stringify(a)];
}
/**
 * すでに重複している行を片づける。スクリプト エディタで所有者が1回実行する。
 * 1人につき1行（提出ずみ → 新しいもの を優先）を残し、ほかの行は消さずに「重複の控え」シートへ移す。
 */
function cleanDuplicates() {
  needTeacher_();
  if (!P_().getProperty('SHEET_ID')) return;
  var lock = LockService.getScriptLock(); lock.waitLock(20000);
  try {
    var sh = sheet_(), n = sh.getLastRow(), best = {}, extra = [];
    if (n > 1) sh.getRange(2, 1, n - 1, HEAD.length).getValues().forEach(function (v, i) {
      var e = String(v[0]).toLowerCase(); if (!e || !v[10]) return;
      var x = { row: i + 2, values: v, a: JSON.parse(v[10]) }, y = best[e];
      if (!y) { best[e] = x; return; }
      if (better_(y.a, x.a) === y.a) extra.push(x); else { extra.push(y); best[e] = x; }
    });
    if (extra.length) {
      var ss = book_(), bk = ss.getSheetByName('重複の控え');
      if (!bk) { bk = ss.insertSheet('重複の控え'); bk.getRange(1, 1, 1, HEAD.length).setValues([HEAD]); }
      bk.getRange(bk.getLastRow() + 1, 1, extra.length, HEAD.length).setValues(extra.map(function (x) { return x.values; }));
      SpreadsheetApp.flush(); // 控えを書いてから行を消す
      extra.map(function (x) { return x.row; }).sort(function (p, q) { return q - p; }).forEach(function (r) { sh.deleteRow(r); });
      SpreadsheetApp.flush();
      C_().removeAll(['archived'].concat(extra.map(function (x) { return 'arc:' + String(x.values[0]).toLowerCase(); })));
    }
    Logger.log('重複していた ' + extra.length + ' 行を「重複の控え」シートへ移しました。残りは ' + Object.keys(best).length + ' 人・1人1行です。');
  } finally { lock.releaseLock(); }
}

/* ---------- 採点（result.js の grade と同じ規則） ---------- */
function norm_(s) { return String(s == null ? '' : s).replace(/[‘’`´]/g, "'").replace(/[“”]/g, '"').replace(/\s+/g, ' ').replace(/\s+([.?!,])/g, '$1').trim(); }
function grade_(att, F, key) {
  var dom = {}, part = {}, list = [], score = 0;
  F.items.forEach(function (it) {
    var k = key[it.id], raw = att.answers ? att.answers[it.id] : null;
    if (Array.isArray(raw)) raw = it.type === 'order' ? raw.map(function (ix) { return typeof ix === 'number' ? it.tokens[ix] : ix; }).join(' ') : raw.slice().sort().join(' | ');
    var ans = norm_(raw), got = 0;
    if (ans && k.a.some(function (x) { return norm_(x) === ans; })) got = it.pts;
    score += got;
    if (!dom[it.dom]) dom[it.dom] = { got: 0, max: 0 };
    dom[it.dom].got += got; dom[it.dom].max += it.pts;
    if (!part[it.part]) part[it.part] = { got: 0, max: 0 };
    part[it.part].got += got; part[it.part].max += it.pts;
    list.push({ id: it.id, slot: it.slot, got: got, pts: it.pts, ans: it.type === 'multi' ? ans.split(' | ').join(' ／ ') : ans, correct: it.type === 'multi' ? k.a[0].split(' | ').join(' ／ ') : k.a[0] + (it.type === 'order' ? it.tail : ''), ex: k.ex, ref: k.ref });
  });
  return { sid: att.sid, name: att.name, cls: att.cls, form: att.form, score: score, dom: dom, part: part, items: list, vcount: att.vcount || 0, answered: list.filter(function (i) { return i.ans; }).length };
}
