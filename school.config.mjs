// 学校ごとに決める設定。ここと docs/setup-questions.md がセットです。
// AI（Gemini など）に作業を頼むときは、先に docs/setup-questions.md の質問を、おすすめと理由つきで作成者に尋ねさせてください。
// 決めた項目は decided の値を true にします。false が残っていると、node build.mjs が「まだ決めていない設定」として知らせます。
export default {
  // Q1 教師用画面を開けるアカウントの決め方
  //   "owner"   … スクリプトの所有者だけ（1人で使うとき）
  //   "list"    … 所有者 ＋ スクリプト プロパティ TEACHERS に書いたメールアドレス（おすすめ）
  //   "pattern" … 所有者 ＋ 同じドメインで、@ より前が pattern（正規表現）に合うアカウント
  // メールアドレスそのものは、このファイルには書きません（公開リポジトリに残さないため）。GAS の「スクリプト プロパティ」に書きます。
  teacher: { mode: "owner", pattern: "" },

  // Q2 学年・組・出席番号（生徒が入力する番号は「学年1けた＋組2けた＋出席番号2けた」の5けた）
  grade: 1,
  classes: [1, 2, 3, 4, 5, 6, 7, 8, 9],
  maxNumber: 49,

  // Q3 テストの名前（画面の題、記録用スプレッドシートの名前、成績のファイル名に使う）
  title: "動作確認用デモ",
  subtitle: "英語クイズ",
  lead: "動作確認用のデモです。成績には関係ありません。100点満点・全10問。試験時間は先生が決めます（めやす10分）。",

  // Q4 だれが開けるか（appsscript.json の webapp.access）。"DOMAIN" ＝ 同じ Google Workspace ドメインの人だけ（おすすめ）
  access: "DOMAIN",
  timeZone: "Asia/Tokyo",

  // Q5 当日の初期値（教師用画面で毎回変えられる）
  defaultMinutes: 10,
  lockDefault: false,

  // 決めたら true にする。Q6（記録の扱い）と Q7（端末の管理）はコードの設定ではなく、運用の確認
  decided: { teacher: false, classes: false, title: false, access: false, defaults: false, records: false, devices: false },
};
