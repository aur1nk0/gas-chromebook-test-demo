// 学校ごとの設定（school.config.mjs）に、まだ決めていない項目がないかを知らせる：node check-config.mjs
//   --strict を付けると、残っているときにエラーで止まる（本番用に組み立てる前に使う）
import config from "./school.config.mjs";
const Q = {
  teacher: "Q1 教師用画面を開けるアカウントの決め方",
  classes: "Q2 学年・組・出席番号の範囲",
  title: "Q3 テストの名前",
  access: "Q4 だれが開けるか（ドメインの範囲）",
  defaults: "Q5 試験時間と画面ロックの初期値",
  records: "Q6 記録（メールアドレス・氏名・得点）の置き場所と、消す時期",
  devices: "Q7 生徒の端末の管理（全画面・開発者ツール・シークレット モードなど）",
};
export function undecided() { return Object.keys(Q).filter((k) => !(config.decided || {})[k]).map((k) => Q[k]); }
export function problems() {
  const e = [], c = config;
  if (!["owner", "list", "pattern"].includes(c.teacher?.mode)) e.push("teacher.mode は owner / list / pattern のどれか");
  if (c.teacher?.mode === "pattern") { try { if (!c.teacher.pattern) throw 0; new RegExp(c.teacher.pattern); } catch { e.push("teacher.pattern に正規表現を書く（例：^t\\d）"); } }
  if (!(Number.isInteger(c.grade) && c.grade >= 1 && c.grade <= 9)) e.push("grade は1〜9の整数");
  if (!(Array.isArray(c.classes) && c.classes.length && c.classes.every((x) => Number.isInteger(x) && x >= 1 && x <= 99) && new Set(c.classes).size === c.classes.length)) e.push("classes は1〜99の整数の一覧（重なりなし）");
  if (!(Number.isInteger(c.maxNumber) && c.maxNumber >= 1 && c.maxNumber <= 99)) e.push("maxNumber は1〜99の整数");
  if (!c.title || /[<>"@]/.test(c.title + (c.subtitle || "") + (c.lead || ""))) e.push("title・subtitle・lead に < > \" @ は使えません");
  if (!["DOMAIN", "MYSELF", "ANYONE"].includes(c.access)) e.push("access は DOMAIN / MYSELF / ANYONE のどれか");
  if (c.access === "ANYONE") e.push("access: ANYONE は、Google アカウントを持つだれでも開ける設定です。メールアドレスの自動記録が使えなくなるので、このアプリではおすすめしません");
  if (!(Number.isInteger(c.defaultMinutes) && c.defaultMinutes >= 5 && c.defaultMinutes <= 60)) e.push("defaultMinutes は5〜60の整数");
  return e;
}
if (process.argv[1] && process.argv[1].endsWith("check-config.mjs")) {
  const p = problems(), u = undecided();
  for (const x of p) console.log("× " + x);
  if (u.length) { console.log("まだ決めていない設定（docs/setup-questions.md の質問を、作成者に尋ねてください）："); for (const x of u) console.log("  ・" + x); }
  else console.log("学校ごとの設定は、すべて決まっています。");
  process.exit(p.length || (u.length && process.argv.includes("--strict")) ? 1 : 0);
}
