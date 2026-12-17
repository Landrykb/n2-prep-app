// The graded-reader lane (Doc 16, bank growth — Landry's
// stuck-loop fix, 2026-11-11): passages WRITTEN for the bank,
// in mostly below-band vocabulary with a light at-band dose,
// on everyday-life-in-Japan topics. The original bank (scenes
// + mock passages) passed the 93–97% gate for only ~1 in 10
// learners and exactly ONE passage for the owner; this lane
// exists so fitted learners actually have a shelf. Each text
// is verified at build time by the audit harness against a
// real diagnosed-N2 known set (ratio in [0.94, 0.96]) — keep
// new-word occurrences few: every occurrence counts against
// the ratio, so a new word should appear once or twice, never
// as the passage's refrain.
export const gradedPassages = [
  {
    id: 'graded-station-lost',
    band: 'N2',
    topic: 'The station lost-and-found',
    grammar: { pattern: "〜てから", level: "N5", meaning: "After doing ~", example: "家に帰ってから、忘れ物に気づきました。" },
    text: '昨日、電車で傘を忘れました。家に帰ってから、忘れ物に気づきました。今朝、駅の窓口に行きました。「昨日、青い傘を忘れました」と言うと、係の人は紙を出して、「ここに名前と電話番号を書いてください」と言いました。しばらく待つと、係の人は笑顔で傘を持って来ました。「ほかの駅で見つかりました。忘れ物は三日間、駅で預かります」と言って、笑いました。「持ち主が見つかって、よかったですね」。私は何度もありがとうと言いました。大切な傘が戻ってきて、とても安心しました。窓口の人、ありがとうございました。',
  },
  {
    id: 'graded-pharmacy',
    band: 'N2',
    topic: 'At the pharmacy',
    grammar: { pattern: "〜と", level: "N4", meaning: "When ~, (naturally) ~ happens", example: "「三日前からです。夜になると、せきも出ます」と答えました。" },
    text: '先週から、のどが痛くて、少し熱もありました。近くの薬局に行くと、そこの人が「いつからですか」と聞きました。「三日前からです。夜になると、せきも出ます」と答えました。その人は薬を選んで、「これは一日に三回、食後に飲んでください。水をたくさん飲んで、早く寝てくださいね」と言いました。二日飲むと、症状はだいぶ良くなって、のども楽になりました。',
  },
  {
    id: 'graded-new-neighbour',
    band: 'N2',
    topic: 'Greeting the new neighbour',
    grammar: { pattern: "〜てくれる", level: "N4", meaning: "Someone does ~ for me", example: "次の日、その女性が手作りのお菓子を持って来てくれました。" },
    text: '先月、この町に引っ越してきました。隣の家にあいさつに行くと、年配の女性が出てきました。「はじめまして。隣に引っ越してきました。これからよろしくお願いします」と言うと、女性は笑って、「こちらこそ。何か困ったことがあれば、遠慮なく言ってくださいね」と言いました。次の日、その女性が手作りのお菓子を持って来てくれました。新しい生活の始まりに、温かい気持ちになりました。',
  },
  {
    id: 'graded-dentist-change',
    band: 'N2',
    topic: 'Changing the dentist appointment',
    grammar: { pattern: "〜かどうか", level: "N4", meaning: "Whether or not ~", example: "治療のとき、麻酔を使うかどうかも聞きました。" },
    text: '歯医者の予約を変更したくて、電話をかけました。「すみません、来週の水曜日の予約を、金曜日に変えたいのですが」と言うと、受付の人は「金曜日なら、午後三時が空いています」と答えました。歯は時々痛みますが、ひどくはありません。受付の人は「痛みが強いときは、早く治療に来てください」と言いました。治療のとき、麻酔を使うかどうかも聞きました。電話の後、すぐにカレンダーに新しい日時を書きました。これでもう忘れません。',
  },
  {
    id: 'graded-city-hall',
    band: 'N2',
    topic: 'Paperwork at city hall',
    grammar: { pattern: "〜ので", level: "N5", meaning: "Because ~ (soft reason)", example: "住所が変わったので、市役所に行きました。" },
    text: '住所が変わったので、市役所に行きました。窓口で「引っ越しの手続きをしたいです」と言うと、係の人が書類をくれました。名前と住所と生年月日を書いて、出しました。それから椅子に座って、二十分待ちました。やっと私の番になって、用事はすぐに終わりました。帰りに、新しい住所の証明書をもらいました。',
  },
  {
    id: 'graded-shopping-street',
    band: 'N2',
    topic: 'The shopping street',
    grammar: { pattern: "〜てくる", level: "N4", meaning: "To come to ~; a change that has developed up to now", example: "この町の暮らしが、だんだん好きになってきました。" },
    text: '私の家の近くに、市場のある通りがあります。野菜や魚やパンを売る店が並んでいて、夕方はいつもにぎやかです。野菜の店のおじさんは私の顔を覚えてくれて、「今日は大根が安いよ」と声をかけてくれます。買い物の後、公園で家族と買ったパンを食べるのが、私の楽しみです。この町の暮らしが、だんだん好きになってきました。',
  },
  {
    id: 'graded-seaside-town',
    band: 'N2',
    topic: 'A trip to the seaside',
    grammar: { pattern: "〜と", level: "N4", meaning: "When ~, (naturally) ~ happens", example: "駅から海まで歩くと、風がとても気持ちよくて、波の音が聞こえました。" },
    text: '先週の日曜日、初めて海辺の町に行きました。電車で一時間ぐらいです。駅から海まで歩くと、風がとても気持ちよくて、波の音が聞こえました。昼は小さい食堂で魚の定食を食べました。新しい経験でしたが、不思議と落ち着きました。夕方、帰りの電車の中から夕日を見ました。また行きたい町です。',
  },
  {
    id: "graded-n1-work-evaluation",
    band: 'N1',
    topic: "Remote work and fair evaluation",
    grammar: { pattern: "〜を踏まえて", level: 'N1', meaning: "Based on ~, taking ~ into account, in light of ~", example: "こうした変化を踏まえて、目標の達成度を軸に評価する制度へ移行する企業が増えている。" },
    text: "在宅勤務が定着するにつれて、企業における人事評価の在り方も見直しを迫られている。従来は勤務態度や残業時間といった目に見える要素が重視されがちであったが、成果そのものをいかに公平に測るかが問われるようになった。こうした変化を踏まえて、目標の達成度を軸に評価する制度へ移行する企業が増えている。もっとも、数値化しにくい協調性や後進の育成といった貢献をどう評価するかは、依然として課題として残る。制度の公平性を担保するには、評価基準の透明化が欠かせない。結局のところ、働く側と評価する側の双方が納得できる仕組みを築けるかどうかが、定着の鍵を握っている。",
  },
  {
    id: "graded-n1-vacant-houses",
    band: 'N1',
    topic: "Vacant houses in a shrinking city",
    grammar: { pattern: "〜を境に", level: 'N1', meaning: "With ~ as the turning point; from ~ onward things changed", example: "ある自治体では、空き家バンクの開設を境に、移住希望者とのマッチングが進み、活用事例が相次いだ。" },
    text: "地方都市では、人口の減少に伴い、空き家の増加が深刻な問題となっている。所有者が高齢化し、管理が行き届かない家屋は、景観を損ねるばかりか、防災上の危険もはらんでいる。ある自治体では、空き家バンクの開設を境に、移住希望者とのマッチングが進み、活用事例が相次いだ。改修費用の一部を補助する制度も、若い世代の背中を押している。とはいえ、相続の手続きが複雑で、権利関係が整理できない物件も少なくない。街の活力を取り戻すには、行政と住民が知恵を出し合う場が不可欠である。",
  },
  {
    id: "graded-n1-generative-ai",
    band: 'N1',
    topic: "Generative AI and copyright",
    grammar: { pattern: "〜とは裏腹に", level: 'N1', meaning: "Contrary to ~; in stark contrast with ~", example: "期待とは裏腹に、生成物の品質が安定せず、かえって確認作業の負担が増えたという声も聞かれる。" },
    text: "生成AIの急速な普及は、文章や画像の制作現場に大きな変化をもたらした。作業の効率化が進む一方で、著作権の侵害をめぐる議論は収束の気配を見せていない。学習データに他者の作品が含まれている以上、その利用の是非は避けて通れない問題である。期待とは裏腹に、生成物の品質が安定せず、かえって確認作業の負担が増えたという声も聞かれる。技術の進歩そのものを否定するのではなく、利用のルールを整備することが急務であろう。人間の創造性がどこに宿るのか、その問い直しが今まさに求められている。",
  },
  {
    id: "graded-n1-wetland",
    band: 'N1',
    topic: "Bringing a wetland back to life",
    grammar: { pattern: "〜を契機に", level: 'N1', meaning: "Taking ~ as the opportunity or trigger to start something", example: "地元の漁業組合が水質の悪化に危機感を抱いたことを契機に、住民参加型の再生事業が始まった。" },
    text: "かつて干拓によって失われた湿地が、近年、再生の対象として注目を集めている。湿地は多様な生物の生息地であるのみならず、水を浄化し、洪水を緩和する働きも担っている。地元の漁業組合が水質の悪化に危機感を抱いたことを契機に、住民参加型の再生事業が始まった。数年を経て、絶滅が危惧されていた鳥類が再び姿を見せるようになった。自然の回復力には目を見張るものがあるが、一度失われた生態系を元に戻すには膨大な時間と労力を要する。開発と保全の均衡をいかに図るかが、今後の課題である。",
  },
  {
    id: "graded-n1-sleep",
    band: 'N1',
    topic: "Sleep as the foundation of health",
    grammar: { pattern: "〜を顧みず", level: 'N1', meaning: "Without regard to ~; heedless of ~", example: "それにもかかわらず、健康を顧みずに長時間労働を続ける人は後を絶たない。" },
    text: "睡眠不足が認知機能や免疫力に悪影響を及ぼすことは、数多くの研究によって裏付けられている。それにもかかわらず、健康を顧みずに長時間労働を続ける人は後を絶たない。疲労が蓄積すれば、判断力が鈍り、事故や重大なミスを招きかねない。近年では、昼寝を制度として取り入れる企業も現れ、短時間の休息が生産性を高めることが実証されつつある。十分な睡眠は、贅沢ではなく、健康を維持するための基盤にほかならない。生活習慣の見直しは、個人の努力だけに委ねられるべきではないだろう。",
  },
  {
    id: "graded-n1-prices-wages",
    band: 'N1',
    topic: "Prices rising, wages standing still",
    grammar: { pattern: "〜にひきかえ", level: 'N1', meaning: "In contrast to ~; whereas ~", example: "原材料費の高騰にひきかえ、賃金の伸びは緩やかで、実質的な購買力は低下している。" },
    text: "物価の上昇が続く中、家計の負担は増す一方である。原材料費の高騰にひきかえ、賃金の伸びは緩やかで、実質的な購買力は低下している。企業が価格転嫁を進める一方、消費者の節約志向は強まり、内需の回復は力強さを欠いている。政府は賃上げを後押しする政策を打ち出したが、その効果が広く行き渡るには時間を要する。持続的な成長には、生産性の向上と分配の適正化が同時に求められる。経済の先行きを見通すことは容易ではないが、構造改革の遅れが将来の負担を増やすことは疑いない。",
  },
  {
    id: "graded-n1-craft",
    band: 'N1',
    topic: "Passing on a traditional craft",
    grammar: { pattern: "〜ならいざ知らず", level: 'N1', meaning: "If it were ~ that would be one thing, but in reality it is not", example: "趣味として楽しむならいざ知らず、生業として成り立たせるには、安定した収入の確保が欠かせない。" },
    text: "伝統工芸の担い手不足は、各地で深刻化している。長年の修業を要する技術は、一朝一夕に身につくものではない。趣味として楽しむならいざ知らず、生業として成り立たせるには、安定した収入の確保が欠かせない。近年は、海外の市場を開拓したり、日常使いの製品を開発したりする工房も増えてきた。若い職人がSNSで制作過程を発信し、新たな顧客層を獲得する例も珍しくない。文化の継承とは、形を守ることにとどまらず、時代に合わせて価値を伝え直す営みでもある。",
  },
  {
    id: "graded-n1-deep-sea",
    band: 'N1',
    topic: "The deep sea, still largely unknown",
    grammar: { pattern: "〜を経て", level: 'N1', meaning: "Through ~; after going through ~", example: "長年にわたる観測と探査機の性能向上を経て、熱水噴出孔の周辺に多様な生態系が存在することが明らかになった。" },
    text: "深海は、地球上で最も未解明の領域の一つである。水圧が高く、光の届かない環境では、生物は独自の進化を遂げてきた。長年にわたる観測と探査機の性能向上を経て、熱水噴出孔の周辺に多様な生態系が存在することが明らかになった。極限環境に適応した微生物は、新薬の開発や産業利用の可能性を秘めている。とはいえ、資源開発への関心が高まる中、脆弱な生態系をいかに守るかという課題も浮上している。未知への探求と保全の両立こそが、科学に課せられた使命であろう。",
  },
]
