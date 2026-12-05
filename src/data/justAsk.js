// Just ask — word-choice drills (Elevation 2, issue #28).
// One English word maps to several Japanese words; ONE
// situation question decides which. Each set: a scenario that
// forces a single answer, three candidates, the question that
// discriminates, and why the answer is the answer. The format
// is Memochi's (learned from @memochijp, 2026-12-06); the
// content is Yonde's own, everyday N3–N2 traps.
export const justAskSets = [
  {
    id: 'put-down', en: 'put', level: 'N3',
    scenario: 'You finish writing and put the pen down on the desk.',
    options: [
      { jp: '置く', reading: 'おく' },
      { jp: '入れる', reading: 'いれる' },
      { jp: 'かける', reading: 'かける' },
    ],
    correct: 0,
    question: 'Just ask: is it resting on a surface, going inside something, or hanging up?',
    why: 'Resting on a surface is 置く. 入れる is into a container; かける hangs or pours.',
  },
  {
    id: 'carry-child', en: 'carry', level: 'N3',
    scenario: 'You carry a sleeping child in your arms to her bed.',
    options: [
      { jp: '持つ', reading: 'もつ' },
      { jp: '抱える', reading: 'かかえる' },
      { jp: '運ぶ', reading: 'はこぶ' },
    ],
    correct: 1,
    question: 'Just ask: in one hand, against your body, or moving it from A to B?',
    why: 'Against your body, in both arms, is 抱える. 持つ is holding in the hand; 運ぶ moves things between places.',
  },
  {
    id: 'wear-gloves', en: 'wear', level: 'N3',
    scenario: "It's cold. You put on your gloves before leaving.",
    options: [
      { jp: '着る', reading: 'きる' },
      { jp: '履く', reading: 'はく' },
      { jp: 'はめる', reading: 'はめる' },
    ],
    correct: 2,
    question: 'Just ask: torso, legs and feet, or fitted onto the hands?',
    why: 'Gloves and rings fit onto the hands: はめる. 着る covers the torso; 履く is legs and feet.',
  },
  {
    id: 'late-train', en: 'late', level: 'N3',
    scenario: 'The train was late, so you reached the office at 9:40.',
    options: [
      { jp: '遅い', reading: 'おそい' },
      { jp: '遅れる', reading: 'おくれる' },
      { jp: '遅刻する', reading: 'ちこくする' },
    ],
    correct: 1,
    question: 'Just ask: who is late — a slow thing, a schedule slipping, or a person breaking an appointment?',
    why: 'A schedule slipping behind is 遅れる. 遅刻する is a person late for an appointment; 遅い is just slow or late in the day.',
  },
  {
    id: 'turn-on-light', en: 'turn on', level: 'N3',
    scenario: 'You walk into the dark room and turn on the light.',
    options: [
      { jp: 'つける', reading: 'つける' },
      { jp: 'かける', reading: 'かける' },
      { jp: '開ける', reading: 'あける' },
    ],
    correct: 0,
    question: 'Just ask: is it a light or a screen, water or a lock, or a door?',
    why: 'Lights, TVs and air conditioners switch on with つける. かける pours water or locks; 開ける opens.',
  },
  {
    id: 'about-hours', en: 'about', level: 'N3',
    scenario: 'Fill the gap: 会議は二時間＿＿かかります。(The meeting takes ___ two hours.)',
    options: [
      { jp: 'ぐらい', reading: 'ぐらい' },
      { jp: '約', reading: 'やく' },
      { jp: 'について', reading: 'について' },
    ],
    correct: 0,
    question: 'Just ask: does the "about" word stand after the number or before it?',
    why: 'After the number it is ぐらい. 約 stands before it （約二時間）; について means "about" a topic.',
  },
  {
    id: 'know-number', en: 'know', level: 'N3',
    scenario: "A friend asks: do you know Yamada-san's phone number?",
    options: [
      { jp: '知る', reading: 'しる' },
      { jp: '知っている', reading: 'しっている' },
      { jp: '分かる', reading: 'わかる' },
    ],
    correct: 1,
    question: 'Just ask: do you hold the fact, understand it, or are you learning it right now?',
    why: 'A fact you hold is 知っている. 知る is the moment of learning it; 分かる is understanding.',
  },
  {
    id: 'hear-rain', en: 'hear', level: 'N3',
    scenario: 'Lying in bed, you can hear the rain outside.',
    options: [
      { jp: '聞く', reading: 'きく' },
      { jp: '聞こえる', reading: 'きこえる' },
      { jp: '聴く', reading: 'きく' },
    ],
    correct: 1,
    question: 'Just ask: did you choose to listen, or did the sound reach you by itself?',
    why: 'Sound reaching you by itself is 聞こえる. 聞く is choosing to listen or ask; 聴く is listening with full attention, like music.',
  },
  {
    id: 'speak-languages', en: 'speak', level: 'N3',
    scenario: 'She speaks three languages.',
    options: [
      { jp: '言う', reading: 'いう' },
      { jp: '話す', reading: 'はなす' },
      { jp: '語る', reading: 'かたる' },
    ],
    correct: 1,
    question: 'Just ask: one line, an ability or conversation, or telling a story?',
    why: 'Speaking a language, or holding a conversation, is 話す. 言う says one thing; 語る narrates.',
  },
  {
    id: 'meet-chance', en: 'meet', level: 'N2',
    scenario: 'You met your old teacher by chance at the station.',
    options: [
      { jp: '会う', reading: 'あう' },
      { jp: '出会う', reading: 'であう' },
      { jp: '迎える', reading: 'むかえる' },
    ],
    correct: 1,
    question: 'Just ask: was it planned, by chance, or did you go out to receive them?',
    why: 'By chance is 出会う. 会う is a planned meeting; 迎える goes out to welcome someone.',
  },
  {
    id: 'lend-library', en: 'lend', level: 'N3',
    scenario: 'The library lends books for two weeks.',
    options: [
      { jp: '借りる', reading: 'かりる' },
      { jp: '貸す', reading: 'かす' },
      { jp: '返す', reading: 'かえす' },
    ],
    correct: 1,
    question: 'Just ask: whose side are you on — taking in, giving out, or giving back?',
    why: 'Giving out is 貸す. 借りる takes in (borrowing); 返す gives back.',
  },
  {
    id: 'open-wind', en: 'open', level: 'N3',
    scenario: 'The door opened by itself in the wind.',
    options: [
      { jp: '開ける', reading: 'あける' },
      { jp: '開く', reading: 'あく' },
      { jp: '開く', reading: 'ひらく' },
    ],
    correct: 1,
    question: 'Just ask: did someone open it, or did it happen by itself?',
    why: 'By itself is 開く（あく）. 開ける is someone opening it; ひらく opens books, events and shops.',
  },
  {
    id: 'close-eyes', en: 'close', level: 'N3',
    scenario: 'Please close your eyes.',
    options: [
      { jp: '閉める', reading: 'しめる' },
      { jp: '閉まる', reading: 'しまる' },
      { jp: '閉じる', reading: 'とじる' },
    ],
    correct: 2,
    question: 'Just ask: eyes and books, doors you shut, or a door shutting itself?',
    why: 'Eyes and books close with 閉じる. 閉める shuts doors and windows; 閉まる is the door shutting by itself.',
  },
  {
    id: 'start-class', en: 'start', level: 'N3',
    scenario: 'The class starts at nine.',
    options: [
      { jp: '始める', reading: 'はじめる' },
      { jp: '始まる', reading: 'はじまる' },
      { jp: '終わる', reading: 'おわる' },
    ],
    correct: 1,
    question: 'Just ask: does it start by itself, or does someone start it?',
    why: 'Events start by themselves: 始まる. 始める is a person starting something.',
  },
  {
    id: 'ride-train', en: 'get on', level: 'N3',
    scenario: 'We got on the train at Ueno.',
    options: [
      { jp: '乗せる', reading: 'のせる' },
      { jp: '降りる', reading: 'おりる' },
      { jp: '乗る', reading: 'のる' },
    ],
    correct: 2,
    question: 'Just ask: boarding, putting someone on, or getting off?',
    why: 'Boarding is 乗る. 乗せる puts someone or something on; 降りる is getting off.',
  },
  {
    id: 'work-bank', en: 'work', level: 'N2',
    scenario: 'Fill the gap: 父は銀行に＿＿います。(My father works at a bank.)',
    options: [
      { jp: '働いて', reading: 'はたらいて' },
      { jp: '勤めて', reading: 'つとめて' },
      { jp: '働く', reading: 'はたらく' },
    ],
    correct: 1,
    question: 'Just ask: employed AT a place, or the act of working itself?',
    why: 'Employed at an organisation is 勤める. 働く is the act of working, wherever it happens.',
  },
  {
    id: 'see-fuji', en: 'see', level: 'N3',
    scenario: 'You can see Mt. Fuji from your window.',
    options: [
      { jp: '見る', reading: 'みる' },
      { jp: '見える', reading: 'みえる' },
      { jp: '見つめる', reading: 'みつめる' },
    ],
    correct: 1,
    question: 'Just ask: did it come into view by itself, or did you aim your eyes at it?',
    why: 'Coming into view by itself is 見える. 見る is aiming your eyes; 見つめる is staring.',
  },
  {
    id: 'think-rain', en: 'think', level: 'N2',
    scenario: 'I think it will rain tomorrow.',
    options: [
      { jp: '考える', reading: 'かんがえる' },
      { jp: '思う', reading: 'おもう' },
      { jp: '思える', reading: 'おもえる' },
    ],
    correct: 1,
    question: 'Just ask: a hunch you feel, or a problem you are working through?',
    why: 'A hunch or feeling is 思う. 考える works a problem through step by step.',
  },
  {
    id: 'back-umbrella', en: 'go back', level: 'N2',
    scenario: 'You left your umbrella at the office and went back for it.',
    options: [
      { jp: '帰る', reading: 'かえる' },
      { jp: '戻る', reading: 'もどる' },
      { jp: '返す', reading: 'かえす' },
    ],
    correct: 1,
    question: 'Just ask: home for the day, back to a place, or returning a thing?',
    why: 'Back to a place is 戻る. 帰る is home for the day; 返す returns a thing to its owner.',
  },
  {
    id: 'about-trip', en: 'about', level: 'N2',
    scenario: 'We talked about the trip for an hour.',
    options: [
      { jp: 'ぐらい', reading: 'ぐらい' },
      { jp: 'までに', reading: 'までに' },
      { jp: 'について', reading: 'について' },
    ],
    correct: 2,
    question: 'Just ask: a topic, an amount, or a deadline?',
    why: 'About a topic is について. ぐらい is an amount; までに is a deadline.',
  },
]
