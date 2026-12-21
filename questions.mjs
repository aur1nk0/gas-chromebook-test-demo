// 問題を作る：node questions.mjs（そのあと node build.mjs）
// 出題形式（A：すべて選ぶ／B：1つ選ぶ／C：会話の質問を並べかえ／D：英文を組み立てる／E：読んで答える）で、雑学クイズ10問。
// 出力：src/Data.gs（サーバー用。解答つき）と src/client/bank.js（画面用。build.mjs が問題を取りのぞいてから生徒の画面に入れる）
// 問題を変えるときは、下の DOMAINS・PARTS・passage・ITEMS を書きかえる。合計100点になるようにする
import fs from "node:fs"; import path from "node:path"; import { fileURLToPath } from "node:url";
const here = path.dirname(fileURLToPath(import.meta.url));
import config from "./school.config.mjs";
import { problems } from "./check-config.mjs";
{ const p = problems(); if (p.length) throw new Error("school.config.mjs を直してください：\n" + p.join("\n")); }
// 画面に渡す設定（先生の決め方などは入れない）とサーバー用の設定
const CONFIG_PUB = { grade: config.grade, classes: config.classes, maxNumber: config.maxNumber, title: config.title, subtitle: config.subtitle || "", defaultMinutes: config.defaultMinutes, lockDefault: !!config.lockDefault };
const CONFIG_SRV = { ...CONFIG_PUB, teacher: { mode: config.teacher.mode, pattern: config.teacher.mode === "pattern" ? config.teacher.pattern : "" } };
const sortc = (a) => [...a].sort((x, y) => x.toLowerCase() < y.toLowerCase() ? -1 : x.toLowerCase() > y.toLowerCase() ? 1 : x < y ? -1 : 1);

const DOMAINS = { D1: "動物", D2: "世界と日本", D3: "スポーツ", D7: "読解" };
const PARTS = [
  { id: "A", title: "正しい文を見分ける", lead: "4つの英文のうち、内容が正しいものを「すべて」選びましょう。正しい文は1つとはかぎりません。すべて合って正解です。", pts: 10 },
  { id: "B", title: "語句を補う", lead: "（　　）に入る語句を、選択肢から1つ選びましょう。", pts: 10 },
  { id: "C", title: "語句を並べかえる", lead: "Bの答えに合うように、語句を順番にえらんでAの文を作りましょう。使わない語句が1つまじっています。", pts: 10 },
  { id: "D", title: "英文を組み立てる", lead: "指示にしたがって、語句を順番にえらんで英文を作りましょう。使わない語句が3つまじっています。", pts: 10 },
  { id: "E", title: "英文を読む", lead: "英文を読んで、質問に答えましょう。", pts: 10 },
];
const passage = "Koalas live in Australia. They sleep about twenty hours a day. They eat eucalyptus leaves. Koalas don't drink much water, because [[they]] get water from the leaves. A baby koala stays in its mother's pouch for about six months.";
const pgloss = "koalas：コアラ　eucalyptus：ユーカリ　leaves：葉（leaf の複数形）　much：たくさんの　because：～なので　get：手に入れる　baby：赤ちゃん　stays：いる、とどまる　pouch：（おなかの）ふくろ　months：月（期間）";

// [slot, dom, 問題（公開する部分）, 正解, 解説]（multi は [slot, dom, 問題, 解説]）。order の正解は語句をスペースでつないだもの、multi の正解は正しい選択肢を並べて " | " でつないだもの
const multi = (yes, no) => ({ type: "multi", q: "", choices: sortc([...yes, ...no]), a: sortc(yes).sort().join(" | ") });
const ITEMS = [
  ["A1", "D1", { ...multi(["A spider has eight legs.", "Whales live in the sea."], ["Penguins can fly.", "A mouse is a big animal."]), gloss: "spider：クモ　legs：足　whales：クジラ　sea：海　penguins：ペンギン　fly：飛ぶ　mouse：ネズミ" },
    "クモの足は8本、クジラは海で暮らします。ペンギンは空を飛べず、ネズミは小さな動物です。"],
  ["A2", "D2", { ...multi(["A week has seven days.", "Canada is a big country."], ["Mt. Fuji is in Hokkaido.", "Australia is in Europe."]), gloss: "week：週　country：国　Mt. Fuji：富士山　Europe：ヨーロッパ" },
    "1週間は7日、カナダは世界で2番目に広い国です。富士山は静岡県と山梨県にあり、オーストラリアはヨーロッパではありません。"],
  ["B1", "D1", { type: "single", q: "（　　） have long noses. They are very big.", choices: sortc(["Cats", "Dogs", "Elephants", "Koalas", "Mice", "Rabbits"]), gloss: "noses：鼻" }, "Elephants",
    "長い鼻を持つ大きな動物はゾウ（elephant）です。主語が複数なので have を使っています。"],
  ["B2", "D3", { type: "single", q: "A soccer team has （　　） players on the field.", choices: sortc(["five", "six", "seven", "nine", "eleven", "fifteen"]), gloss: "team：チーム　players：選手　field：フィールド（試合をする場所）" }, "eleven",
    "サッカーで試合に出るのは、1チーム十一人（eleven）です。"],
  ["C1", "D2", { type: "order", q: "", ctx: "The capital of Japan is Tokyo.", tokens: sortc(["What", "is", "the", "capital", "of", "Japan", "Who"]), tail: "?", gloss: "capital：首都" }, "What is the capital of Japan",
    "B は「首都は東京です」と答えているので、A は What is ～? でたずねます。"],
  ["C2", "D3", { type: "order", q: "", ctx: "A basketball team has five players on the court.", tokens: sortc(["How", "many", "players", "does", "a", "basketball", "team", "have", "has"]), tail: "?", gloss: "players：選手　court：コート" }, "How many players does a basketball team have",
    "B は人数を答えているので How many ～ でたずねます。does を使う疑問文なので、動詞は has ではなく have です。"],
  ["D1", "D1", { type: "order", q: "A: （　　　　　）　B: Yes, they can. They can swim very well.　Bの答えに合うAの質問を作りましょう。", tokens: sortc(["Can", "penguins", "swim", "Do", "Are", "swims"]), tail: "?", gloss: "penguins：ペンギン　swim：泳ぐ" }, "Can penguins swim",
    "B が Yes, they can. と答えているので、Can で始まる疑問文です。ペンギンは空を飛べませんが、泳ぐのは得意です。"],
  ["E1", "D7", { type: "single", q: "下線部の they は、だれ（何）を指していますか。", choices: sortc(["Australia", "koalas", "the leaves", "twenty hours"]) }, "koalas",
    "they は前に出てきた複数のものを指します。水を葉から手に入れるのはコアラです。"],
  ["E2", "D7", { type: "order", q: "How long do koalas sleep a day?　〔 They で始まる英文で答えましょう。使わない語句が3つまじっています 〕", tokens: sortc(["They", "sleep", "about", "twenty", "hours", "a", "day", "sleeps", "It", "minutes"]), tail: "." }, "They sleep about twenty hours a day",
    "本文の2文目に They sleep about twenty hours a day. とあります。主語が They なので sleeps ではなく sleep です。"],
  ["E3", "D7", { ...multi(["Koalas live in Australia.", "Koalas eat eucalyptus leaves.", "A baby koala stays in its mother's pouch for about six months."], ["Koalas sleep about ten hours a day.", "Koalas drink a lot of water."]), q: "Choose ALL the true sentences.（本文の内容に合う文をすべて選ぶ）", gloss: "true：本当の、正しい　sentences：文　a lot of：たくさんの" },
    "眠る時間は約20時間、水はあまり飲まない（don't drink much water）と書かれています。"],
];

const items = [], key = {};
for (const row of ITEMS) {
  const [slot, dom, p] = row, [a, ex] = p.type === "multi" ? [p.a, row[3]] : [row[3], row[4]]; // multi は正解を p.a に持つので、解説が4つ目
  if (!ex) throw new Error("解説なし " + slot);
  const part = slot[0], id = `F1-${slot}`;
  const ans = a;
  const pub = { id, slot, part, dom, pts: 10, ja: "", type: p.type, q: p.q, ...(p.ctx ? { ctx: p.ctx } : {}), ...(p.choices ? { choices: p.choices } : {}), ...(p.tokens ? { tokens: p.tokens, tail: p.tail } : {}), ...(p.gloss ? { gloss: p.gloss } : {}) };
  // 検査：正解が選択肢・語句から作れること
  if (p.type === "single" && !p.choices.includes(ans)) throw new Error("正解が選択肢にない " + id);
  if (p.type === "multi" && !ans.split(" | ").every((x) => p.choices.includes(x))) throw new Error("正解が選択肢にない " + id);
  if (p.type === "order") { const rest = [...p.tokens]; for (const w of ans.split(" ")) { const k = rest.indexOf(w); if (k < 0) throw new Error("語句が足りない " + id + " " + w); rest.splice(k, 1); } if (rest.length !== (part === "C" ? 1 : 3)) throw new Error("使わない語句の数 " + id); }
  if (p.choices && new Set(p.choices).size !== p.choices.length) throw new Error("選択肢の重複 " + id);
  items.push(pub); key[id] = { a: [ans], ex, ref: "" };
}
const total = items.reduce((s, i) => s + i.pts, 0); if (total !== 100) throw new Error("配点 " + total);
const domPts = {}; items.forEach((i) => (domPts[i.dom] = (domPts[i.dom] || 0) + i.pts));
const forms = { 1: { items, passage, gloss: pgloss } };
fs.writeFileSync(path.join(here, "src", "Data.gs"), `// 自動生成（questions.mjs）。問題と解答キー。サーバー側だけで使う\nvar CONFIG=${JSON.stringify(CONFIG_SRV)};\nvar DOMAINS=${JSON.stringify(DOMAINS)};\nvar PARTS=${JSON.stringify(PARTS)};\nvar DOM_PTS=${JSON.stringify(domPts)};\nvar FORMS=${JSON.stringify(forms)};\nvar KEY=${JSON.stringify(key)};\n`);
fs.writeFileSync(path.join(here, "src", "client", "bank.js"), `// 自動生成（questions.mjs）\nexport const CONFIG=${JSON.stringify(CONFIG_PUB)};\nexport const DOMAINS=${JSON.stringify(DOMAINS)};\nexport const PARTS=${JSON.stringify(PARTS)};\nexport const DOM_PTS=${JSON.stringify(domPts)};\nexport const FORMS=${JSON.stringify(forms)};\n`);
console.log("items", items.length, "points", total, domPts);
