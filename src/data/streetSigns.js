// The street lane (Doc 16, issue #93, 2026-12-30): real-life
// Japanese as it stands in Japan, on doors, trucks, fences
// and banners. The format reference is the real-sign
// teaching style (guess first, then the build, then what
// it means where it stands); every text here is our own.
//
// Honesty model, same as the graded lane: the SIGN itself
// is real, the short companion sentences after it are
// authored for the bank in mostly below-band vocabulary,
// so the sign's own compound is the light new dose the
// fitting gate can serve. Rows are labelled source
// 'street' in the seed, never passed off as found text.
// The topic names where the sign stands; the app Reader
// renders a street row as a sign under that heading.
export const streetSigns = [
  { id: 'street-entrance', band: 'N5', topic: 'On a station entrance', text: '入口。ここから電車のホームに入ります。' },
  { id: 'street-exit', band: 'N5', topic: 'On a station wall', text: '出口。出口は右側にあります。' },
  { id: 'street-no-smoking', band: 'N5', topic: 'On a café wall', text: '禁煙。この店の中では、たばこは吸えません。' },
  { id: 'street-restroom', band: 'N5', topic: 'On a mall door', text: 'お手洗い。お手洗いは二階にあります。' },
  { id: 'street-open', band: 'N4', topic: 'On a shop door', text: '営業中。今日は夜の九時まで開いています。' },
  { id: 'street-getting-ready', band: 'N4', topic: 'On the same shop door, flipped over', text: '準備中。店は十一時に開きます。少し待ってください。' },
  { id: 'street-seats', band: 'N4', topic: 'On a restaurant window', text: '空席あり。今なら、待たないで入れます。' },
  { id: 'street-work-truck', band: 'N3', topic: 'On the back of a work truck', text: '作業中。後ろを歩くときは、気をつけてください。' },
  { id: 'street-construction', band: 'N3', topic: 'On a fence at roadworks', text: '工事中。この道は来月まで通れません。' },
  { id: 'street-no-entry', band: 'N3', topic: 'On a gate', text: '立入禁止。ここから先は、関係者だけが入れます。' },
  { id: 'street-reception', band: 'N3', topic: 'On a desk at the entrance', text: '受付。分からないことがあれば、受付で聞いてください。' },
  { id: 'street-receipt', band: 'N3', topic: 'At the register', text: '領収書。領収書がいる人は、店員に言ってください。' },
  { id: 'street-discount', band: 'N3', topic: 'On a shop banner', text: '割引。今日は全部の商品が割引です。' },
  { id: 'street-new-release', band: 'N3', topic: 'On a convenience-store banner', text: '新発売。このプリンは今週の新発売です。' },
  { id: 'street-closed-today', band: 'N3', topic: 'On a shop door', text: '本日休業。今日は休みです。明日は朝十時に開きます。' },
  { id: 'street-no-shoes', band: 'N2', topic: 'At a clinic entrance', text: '土足禁止。入口で靴を脱いで、スリッパにはきかえてください。' },
  { id: 'street-emergency-exit', band: 'N2', topic: 'Above a door in a hall', text: '非常口。火事のときは、この非常口から出てください。' },
  { id: 'street-reservation', band: 'N2', topic: 'On a restaurant door', text: '要予約。この店は予約が必要です。電話で予約してください。' },
  { id: 'street-full', band: 'N2', topic: 'On a train door display', text: '満員。この電車は満員です。次の電車に乗ります。' },
  { id: 'street-half-price', band: 'N2', topic: 'On a sticker at the supermarket', text: '半額。夜になると、弁当に半額のシールがつきます。' },
  { id: 'street-information', band: 'N2', topic: 'On a desk in the station', text: '案内所。道が分からないときは、案内所で聞けます。' },
]
