// GAS に送る形に組み立てる：node questions.mjs && node build.mjs
// 出力：dist（clasp push でそのまま送れる形。Code.gs・Data.gs・Student.html・Teacher.html・appsscript.json）
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
import config from "./school.config.mjs";
import { problems, undecided } from "./check-config.mjs";
{ const p = problems(); if (p.length) throw new Error("school.config.mjs を直してください：\n" + p.join("\n")); }
const escH = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const TOKENS = { TITLE: config.title, SUBTITLE: config.subtitle || "", TITLE_FULL: config.title + (config.subtitle ? `（${config.subtitle}）` : ""), LEAD: config.lead || "", GRADE: config.grade, MINUTES: config.defaultMinutes };
const SRC = path.join(here, "src"), CL = path.join(SRC, "client"), SH = path.join(here, "shared"), OUT = path.join(here, "dist");
const read = (p) => fs.readFileSync(p, "utf8");
const mod = { bank: path.join(CL, "bank.js"), result: path.join(SH, "result.js"), ruby: path.join(SH, "ruby.js"), store: path.join(CL, "store.js"), student: path.join(CL, "student.js"), teacher: path.join(CL, "teacher.js") };
if (!fs.existsSync(mod.bank)) throw new Error("先に node questions.mjs を実行してください");

/* ES モジュールを1つの <script> にまとめる（GAS の HTML は外部ファイルを読めないため） */
function wrap(name, pub) {
  let code = read(mod[name]);
  if (name === "bank" && pub) { code = code.replace(/^export const FORMS=.*$/m, ""); if (/FORMS/.test(code)) throw new Error("生徒用に問題が残っています"); } // 生徒用には問題を入れない（開始時にサーバーから受け取る）
  code = code.replace(/^import \* as (\w+) from "\.{1,2}\/(\w+)\.js";$/gm, (_, v, m) => `const ${v} = M_${m};`);
  code = code.replace(/^import \{([^}]+)\} from "\.{1,2}\/(\w+)\.js";$/gm, (_, v, m) => { if (!mod[m]) throw new Error("未知のモジュール " + m); return `const {${v}} = M_${m};`; });
  if (/^import /m.test(code)) throw new Error("まとめられない import：" + name);
  const names = [...code.matchAll(/^export (?:async )?(?:function|const|let) (\w+)/gm)].map((m) => m[1]);
  code = code.replace(/^export /gm, "");
  return `const M_${name} = (() => {\n${code}\nreturn { ${names.join(", ")} };\n})();\n`;
}
function page(tpl, css, mods, pub) {
  let js = mods.map((m) => wrap(m, pub)).join("\n");
  if (/<\/script/i.test(js)) js = js.replace(/<\/script/gi, "<\\/script");
  const html = read(path.join(CL, tpl)).replace(/@@([A-Z_]+)@@/g, (m, k) => (k in TOKENS ? escH(TOKENS[k]) : m)); // 題・学年などを設定の値にする
  return html.replace("@@CSS@@", () => css).replace("@@JS@@", () => js);
}

fs.rmSync(OUT, { recursive: true, force: true }); fs.mkdirSync(OUT);
const css = read(path.join(SH, "style.css")), tcss = read(path.join(SH, "teacher.css"));
fs.writeFileSync(path.join(OUT, "Student.html"), page("student.html", css, ["bank", "ruby", "store", "result", "student"], true));
fs.writeFileSync(path.join(OUT, "Teacher.html"), page("teacher.html", css + "\n" + tcss, ["bank", "store", "result", "teacher"]));
fs.copyFileSync(path.join(SRC, "Code.gs"), path.join(OUT, "Code.gs"));
fs.copyFileSync(path.join(SRC, "Data.gs"), path.join(OUT, "Data.gs"));
fs.writeFileSync(path.join(OUT, "appsscript.json"), JSON.stringify({
  timeZone: config.timeZone || "Asia/Tokyo", dependencies: {}, exceptionLogging: "STACKDRIVER", runtimeVersion: "V8",
  oauthScopes: ["https://www.googleapis.com/auth/userinfo.email", "https://www.googleapis.com/auth/spreadsheets"],
  webapp: { executeAs: "USER_DEPLOYING", access: config.access },
}, null, 2) + "\n");
for (const f of fs.readdirSync(OUT)) console.log(f.padEnd(16), (fs.statSync(path.join(OUT, f)).size / 1024).toFixed(1) + " KB");
{ const u = undecided(); if (u.length) { console.log("\nまだ決めていない設定があります（docs/setup-questions.md の質問を、おすすめと理由つきで作成者に尋ねてください）："); for (const x of u) console.log("  ・" + x); if (process.argv.includes("--strict")) process.exit(1); } }

