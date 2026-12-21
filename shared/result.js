/* 採点と、結果ダッシュボードの表示（生徒・教師の両方で使う） */
import { DOMAINS, PARTS, DOM_PTS } from "./bank.js";
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const norm = (s) => String(s ?? "").replace(/[‘’`´]/g, "'").replace(/[“”]/g, '"').replace(/\s+/g, " ").replace(/\s+([.?!,])/g, "$1").trim();
/* 入力式の答えの表記ゆれ：測りたい力に関係しないちがいだけをそろえてから、答え全体を正答と比べる
   （空白の数、曲がったアポストロフィ、最後の句読点、短縮形 n't ⇔ not）。答えの一部だけが合っていても正解にはしない */
const ntext = (s) => norm(s).replace(/^[\s.?!,]+|[\s.?!,]+$/g, "").replace(/\b(c)an't\b/gi, "$1an not").replace(/\b(c)annot\b/gi, "$1an not").replace(/\b([A-Za-z]+)n't\b/g, "$1 not").replace(/\s+/g, " ");
const loose = (s) => norm(s).toLowerCase().replace(/[.?!,]/g, "").replace(/\s+/g, " ").trim();

/* 1人分を採点する。key は { 問題ID: { a:[正答…], ex, ref } } */
export function grade(att, F, key) {
  const dom = {}, part = {}, list = []; let score = 0;
  for (const it of F.items) {
    const k = key[it.id]; let raw = att.answers?.[it.id];
    if (Array.isArray(raw)) raw = it.type === "order" ? raw.map((ix) => it.tokens[ix]).join(" ") : [...raw].sort().join(" | "); // 並べかえ（未提出で時間切れ）／すべて選ぶ
    const ans = norm(raw); let got = 0;
    if (ans) {
      if (it.type === "single") got = k.a.some((x) => norm(x) === ans) ? it.pts : 0;
      else if (it.type === "multi" || it.type === "order") got = k.a.some((x) => norm(x) === ans) ? it.pts : 0; // すべて合って正解
      else if (it.type === "text") got = k.a.some((x) => ntext(x) === ntext(ans)) ? it.pts : k.a.some((x) => ntext(x).toLowerCase() === ntext(ans).toLowerCase()) ? it.pts - 1 : 0; // 大文字・小文字だけのちがいは1点減
      else got = k.a.some((x) => norm(x) === ans) ? it.pts : k.a.some((x) => loose(x) === loose(ans)) ? it.pts - 1 : 0; // 大文字・小文字、句読点だけのちがいは1点減
    }
    score += got;
    (dom[it.dom] ??= { got: 0, max: 0 }).got += got; dom[it.dom].max += it.pts;
    (part[it.part] ??= { got: 0, max: 0 }).got += got; part[it.part].max += it.pts;
    list.push({ id: it.id, slot: it.slot, got, pts: it.pts, ans: it.type === "multi" ? ans.split(" | ").join(" ／ ") : ans, correct: it.type === "multi" ? k.a[0].split(" | ").join(" ／ ") : k.a[0] + (it.type === "order" ? it.tail : ""), ex: k.ex, ref: k.ref });
  }
  return { sid: att.sid, name: att.name, cls: att.cls, form: att.form, score, dom, part, items: list, vcount: att.vcount || 0, answered: list.filter((i) => i.ans).length };
}

const rateCls = (r) => (r >= 0.7 ? "" : r >= 0.4 ? "mid" : "low");
const bar = (label, g) => { const r = g.max ? g.got / g.max : 0; return `<div class="barrow"><span>${esc(label)}</span><span class="track"><i class="${rateCls(r)}" style="width:${Math.round(r * 100)}%"></i></span><span class="v">${Math.round(r * 100)}%</span></div>`; };
const markOf = (i) => (i.got === i.pts ? ["ok", "正解"] : i.got > 0 ? ["warn", "部分点"] : i.ans ? ["bad", "不正解"] : ["", "無解答"]);

export function renderResult(el, r, F, opt = {}) {
  const weak = Object.entries(r.dom).filter(([, g]) => g.got / g.max < 0.6).sort((a, b) => a[1].got / a[1].max - b[1].got / b[1].max);
  const refs = [...new Set(r.items.filter((i) => i.got < i.pts).map((i) => i.ref).filter(Boolean))]; // ref が空（デモ）のときは出さない
  let filter = "miss";
  const draw = () => {
    const items = r.items.filter((i) => filter === "all" || i.got < i.pts);
    el.innerHTML = `
    <div class="card">
      <span class="pill pri">1年${esc(r.cls)}組 ${+String(r.sid).slice(3)}番　${esc(r.name)}</span>
      <div class="score" style="margin-top:12px"><b>${r.score}</b><span>／ 100点</span></div>
      <p class="lead">${r.items.filter((i) => i.got === i.pts).length} 問正解（全${r.items.length}問）${opt.student ? "" : `　／　記録された操作 ${r.vcount} 回`}</p>
    </div>
    <div class="card"><h2>単元ごとの得点率</h2><div class="bars">${Object.keys(DOMAINS).map((d) => bar(`${DOMAINS[d]}（${DOM_PTS[d]}点）`, r.dom[d])).join("")}</div>
      ${weak.length ? `<p class="lead" style="margin-top:16px"><span class="mi">lightbulb</span> まず復習したい単元：<b>${weak.slice(0, 2).map(([d]) => esc(DOMAINS[d])).join("、")}</b></p>` : `<p class="lead" style="margin-top:16px"><span class="mi">lightbulb</span> どの単元も6割以上できています。まちがえた問題だけ確認しましょう。</p>`}
      ${refs.length && refs.length <= 6 ? `<p class="note">ワークブックで見直すページ：${refs.map(esc).join("　／　")}</p>` : ""}
    </div>
    <div class="card"><h2>問題の形式ごとの得点率</h2><div class="bars">${PARTS.map((p) => bar(`${p.id}　${p.title}`, r.part[p.id])).join("")}</div></div>
    <div class="card"><h2>1問ずつふり返る</h2>
      <div class="tabs"><button data-f="miss" class="${filter === "miss" ? "on" : ""}">まちがえた問題</button><button data-f="all" class="${filter === "all" ? "on" : ""}">すべての問題</button></div>
      <div class="rev">${items.length ? items.map((i) => { const it = F.items.find((x) => x.id === i.id), [c, t] = markOf(i); return `
        <div class="revitem"><div class="top"><span class="pill ${c}">${t}</span><span>${it.part}-${it.slot.slice(1)}　${esc(DOMAINS[it.dom])}</span><span>${i.got} / ${i.pts}点</span></div>
          ${it.ja ? `<p class="note" style="margin:6px 0 0">${esc(it.ja)}</p>` : ""}
          ${it.part === "E" ? `<p class="note en" style="margin:6px 0 0">${esc(F.passage).replace(/\[\[(.+?)\]\]/, "<u>$1</u>")}</p>` : ""}
          <p class="q">${it.type === "order" ? (it.q ? esc(it.q) + "<br>" : "") + (it.ctx ? "A: " : "") + "〔 " + esc(it.tokens.join(" / ")) + " 〕" + esc(it.tail) + (it.ctx ? "<br>B: " + esc(it.ctx) : "") : it.type === "multi" || it.type === "single" ? (it.q ? esc(it.q) + "<br>" : "") + it.choices.map((c) => "・" + esc(c)).join("<br>") : esc(it.q)}</p>
          ${it.gloss ? `<p class="note" style="margin:6px 0 0">語注　${esc(it.gloss)}</p>` : ""}
          <dl><dt>あなたの答え</dt><dd class="a">${i.ans ? esc(i.ans) : "（無解答）"}</dd><dt>正しい答え</dt><dd class="a"><b>${esc(i.correct)}</b></dd><dt>解説</dt><dd>${esc(i.ex)}${i.ref ? `<span class="note">（${esc(i.ref)}）</span>` : ""}</dd></dl></div>`; }).join("") : `<p class="lead">まちがえた問題はありません。</p>`}</div>
    </div>`;
    el.querySelectorAll("[data-f]").forEach((b) => b.addEventListener("click", () => { filter = b.dataset.f; draw(); }));
  };
  draw();
}

/* 解答キーの復号（合言葉が正しいときだけ成功する） */
export async function decryptKey(enc, pass) {
  const b = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
  const km = await crypto.subtle.importKey("raw", new TextEncoder().encode(pass.trim().toUpperCase()), "PBKDF2", false, ["deriveKey"]);
  const k = await crypto.subtle.deriveKey({ name: "PBKDF2", salt: b(enc.salt), iterations: enc.it, hash: "SHA-256" }, km, { name: "AES-GCM", length: 256 }, false, ["decrypt"]);
  return JSON.parse(new TextDecoder().decode(await crypto.subtle.decrypt({ name: "AES-GCM", iv: b(enc.iv) }, k, b(enc.ct))));
}
