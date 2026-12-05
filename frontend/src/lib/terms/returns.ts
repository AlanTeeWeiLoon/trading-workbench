// How YOUR account's return % is measured — the three methods moomoo's P/L
// Trend offers and the Account page's Account Growth % chart switches between.
//
// One running story, separate from the bakery's books: Mei, who owns Corner
// Bakery, invests her savings.
//
//   Jan 1  she opens the account with $10,000
//   Jan–Sep the stocks rise 20%  → $12,000
//   Oct 1  she adds $10,000      → $22,000
//   Oct–Dec they rise 5%         → $23,100
//   money put in $20,000 → profit $3,100
//
//   Time-weighted  1.20 × 1.05 − 1                    = +26.0%
//   Money-weighted 3,100 ÷ (10,000 + 10,000 × 3/12)   = 3,100 ÷ 12,500 = +24.8%
//   Simple         3,100 ÷ (10,000 + 10,000 ÷ 2)      = 3,100 ÷ 15,000 = +20.7%
//   ÷ all deposits 3,100 ÷ 20,000                     = +15.5%
import { L, type Term } from './types'

const WHERE = [L('Account → Account Growth % vs S&P 500 (method switch)', '账户 → 账户增长 % vs 标普 500（方法切换）'), L("moomoo → P/L Trend → Yield", 'moomoo → 盈亏走势 → 收益率')]

export const RETURN_TERMS: Term[] = [
  {
    key: 'time-weighted-return', group: 'returns', name: 'Time-Weighted Return', zh: '时间加权收益率', abbr: 'TWR', icon: '⏱️',
    aliases: ['twr', 'time weighted', 'yield', 'return', 'performance', '时间加权', '收益率', '回报率', 'growth %'],
    oneLine: L('How good your investing was, with the timing of your deposits taken out.', '你的投资水平有多好——把存钱的时间点影响去掉。'),
    story: L(
      "Mei, who owns Corner Bakery, opens an investing account on Jan 1 with $10,000. By Sep 30 her stocks are up 20% ($12,000). On Oct 1 she adds another $10,000 ($22,000), and by Dec 31 the stocks gain 5% more ($23,100). Time-weighted return cuts the year at every deposit and chains the pieces: +20% then +5%. The $10,000 she added doesn't change how well the stocks themselves did.",
      '街角面包店的老板小美 1 月 1 日用 $10,000 开了投资账户。到 9 月 30 日，她的股票涨了 20%（$12,000）。10 月 1 日她再存入 $10,000（$22,000），到 12 月 31 日股票又涨了 5%（$23,100）。时间加权收益率在每次存钱时把一年切开，再把各段连乘：先 +20%，再 +5%。她多存的 $10,000 不会改变股票本身表现得有多好。',
    ),
    formula: {
      text: L('Multiply (1 + each period\'s return), then subtract 1. A new period starts at every deposit or withdrawal (the app uses every day).', '把（1 + 每段收益率）连乘，再减 1。每次存钱或取钱都开始新的一段（本应用按每天计算）。'),
      example: L('(1 + 20%) × (1 + 5%) − 1 = 1.20 × 1.05 − 1 = +26.0%', '（1 + 20%）×（1 + 5%）− 1 = 1.20 × 1.05 − 1 = +26.0%'),
    },
    meaning: L(
      "It measures your stock-picking skill, the same way a fund or the S&P 500 is measured — so it's the fair one to put next to the S&P line. A fund manager can't choose when clients add money, so funds report this number.",
      '它衡量你的选股水平，和基金或标普 500 的计算方式一样——所以拿它和标普曲线对比最公平。基金经理无法决定客户何时存钱，所以基金公布的就是这个数字。',
    ),
    rules: [
      { range: 'Above the S&P 500', read: L('Your picks beat simply buying the index', '你的选股跑赢了直接买指数'), tone: 'good' },
      { range: 'About the same', read: L('An index fund would have done as well, with less work', '指数基金也能做到，还更省事'), tone: 'ok' },
      { range: 'Below the S&P 500', read: L('The index would have done better', '买指数会更好'), tone: 'bad' },
    ],
    catch: L(
      "It ignores how much money was in the account when things went well or badly. If the stocks had FALLEN 10% after Mei's big October deposit, she'd end with $19,800 — $200 less than she put in — yet the time-weighted return would still read +8% (1.20 × 0.90 − 1). Good skill score, but she lost money.",
      '它不管行情好坏时账户里有多少钱。如果小美 10 月大笔存钱后股票反而跌了 10%，她最后只剩 $19,800——比存进去的少 $200——但时间加权收益率仍显示 +8%（1.20 × 0.90 − 1）。技术分不错，但她亏了钱。',
    ),
    where: WHERE,
    related: ['money-weighted-return', 'simple-return'],
    visual: {
      kind: 'bars', title: L("Mei's year, cut at the October deposit", '小美的一年，在 10 月存钱处切开'),
      items: [
        { label: L('Jan–Sep', '1–9 月'), value: 20, text: '+20%', tone: 'good' },
        { label: L('Oct–Dec', '10–12 月'), value: 5, text: '+5%', tone: 'good' },
        { label: L('Chained: 1.20 × 1.05', '连乘：1.20 × 1.05'), value: 26, text: '+26.0%', tone: 'good' },
      ],
      caption: L('The deposit only starts a new piece — it never counts as growth.', '存钱只会开始新的一段——永远不算作增长。'),
    },
  },
  {
    key: 'money-weighted-return', group: 'returns', name: 'Money-Weighted Return', zh: '资金加权收益率', abbr: 'MWR', icon: '⚖️',
    aliases: ['mwr', 'money weighted', 'dollar weighted', 'modified dietz', 'irr', '资金加权', '金额加权', '收益率'],
    oneLine: L('How much your actual money earned, counting each deposit for the time it was invested.', '你真实的钱赚了多少——每笔存款按它投资的时间长短来算。'),
    story: L(
      "Mei made $3,100 on the year. But her October $10,000 was only invested for 3 of the 12 months, so it counts as just a quarter: $2,500. Her first $10,000 was in all year, so it counts in full. The money that was really 'at work' averages $12,500.",
      '小美这一年赚了 $3,100。但她 10 月存的 $10,000 只投资了 12 个月中的 3 个月，所以只算四分之一：$2,500。她最初的 $10,000 投资了一整年，按全额算。真正「在工作」的钱平均是 $12,500。',
    ),
    formula: {
      text: L('Profit ÷ (money at the start + each deposit × the share of the period it was invested)', '利润 ÷（期初资金 + 每笔存款 × 它在期间内投资的时间占比）'),
      example: L('$3,100 ÷ ($10,000 + $10,000 × 3/12) = $3,100 ÷ $12,500 = +24.8%', '$3,100 ÷（$10,000 + $10,000 × 3/12）= $3,100 ÷ $12,500 = +24.8%'),
    },
    meaning: L(
      "It answers 'how did MY money do?' — so it rewards (or punishes) your timing. Adding money right before a rally lifts it; adding right before a drop pulls it down. Its sign always agrees with whether you made or lost money.",
      '它回答「我的钱表现如何？」——所以你的存钱时机会被奖励（或惩罚）。在上涨前存钱会拉高它，在下跌前存钱会拉低它。它的正负永远和你实际赚钱还是亏钱一致。',
    ),
    catch: L(
      "Because timing counts, it isn't a fair skill comparison with the S&P 500 — the index never gets to choose when money arrives. Use time-weighted for that. Money-weighted is the one to check when you ask 'was all this worth it?'",
      '因为时机会被计入，它不适合拿来和标普 500 比水平——指数可没法选择资金何时进来。比水平用时间加权。想知道「这一切值不值得」时，看资金加权。',
    ),
    where: WHERE,
    related: ['time-weighted-return', 'simple-return'],
    visual: {
      kind: 'split', title: L('The money at work, weighted by time', '在工作的钱，按时间加权'),
      parts: [
        { label: L('Jan $10,000 × 12/12', '1 月 $10,000 × 12/12'), value: 10000, text: '$10,000', tone: 'good' },
        { label: L('Oct $10,000 × 3/12', '10 月 $10,000 × 3/12'), value: 2500, text: '$2,500', tone: 'ok' },
      ],
      caption: L('$3,100 profit ÷ $12,500 = +24.8%', '利润 $3,100 ÷ $12,500 = +24.8%'),
    },
  },
  {
    key: 'simple-return', group: 'returns', name: 'Simple Return (Simple Dietz)', zh: '简单收益率', abbr: 'Simple', icon: '✂️',
    aliases: ['simple', 'simple dietz', 'dietz', '简单收益率', '简单', '收益率'],
    oneLine: L('A shortcut: profit ÷ (starting money + half of what you added), as if every deposit arrived mid-way.', '一个捷径：利润 ÷（期初资金 + 新增资金的一半），假设每笔存款都在期间正中间到账。'),
    story: L(
      "The shortcut doesn't look at dates. It assumes Mei's October deposit arrived half-way through the year, so it counts $5,000 of it. Her money 'at work' becomes $15,000 instead of the true $12,500, and her return reads lower than it really was.",
      '这个捷径不看日期。它假设小美 10 月的存款是在年中到账的，所以算进 $5,000。她「在工作」的钱变成 $15,000，而不是真实的 $12,500，收益率因此读得比实际低。',
    ),
    formula: {
      text: L('Profit ÷ (money at the start + net deposits ÷ 2)', '利润 ÷（期初资金 + 净存入 ÷ 2）'),
      example: L('$3,100 ÷ ($10,000 + $10,000 ÷ 2) = $3,100 ÷ $15,000 = +20.7%', '$3,100 ÷（$10,000 + $10,000 ÷ 2）= $3,100 ÷ $15,000 = +20.7%'),
    },
    meaning: L(
      "It's quick and fine when you rarely add money. The more often — and the more unevenly — you deposit, the further it drifts from the money-weighted figure it's trying to approximate.",
      '它简单快速，在你很少存钱时够用。存钱越频繁、越不均匀，它就离它想近似的资金加权收益率越远。',
    ),
    catch: L(
      "It can read far too HIGH when the account started near $0. Put $10,000 into an empty account on day 1 and earn $1,000: Simple counts the deposit as half ($5,000) and shows +20%, though your money really made +10%. That's why moomoo's Simple yield can look much better than the other two for an account you kept adding to.",
      '当账户从接近 $0 开始时，它可能读得过高。第一天往空账户存 $10,000，赚了 $1,000：简单法只把这笔钱算一半（$5,000），显示 +20%，但你的钱实际只赚了 +10%。这就是为什么对一个不断加钱的账户，moomoo 的简单收益率会比另外两个好看得多。',
    ),
    where: WHERE,
    related: ['time-weighted-return', 'money-weighted-return'],
    visual: {
      kind: 'bars', title: L("Mei's one year, four ways to say it", '小美的同一年，四种说法'),
      items: [
        { label: L('Time-weighted', '时间加权'), value: 26, text: '+26.0%', tone: 'good' },
        { label: L('Money-weighted', '资金加权'), value: 24.8, text: '+24.8%', tone: 'good' },
        { label: L('Simple', '简单'), value: 20.7, text: '+20.7%', tone: 'ok' },
        { label: L('÷ every dollar put in', '÷ 全部存入的钱'), value: 15.5, text: '+15.5%', tone: 'neutral' },
      ],
      caption: L('Same $3,100 profit — only the money it is divided by changes.', '同样是 $3,100 利润——变的只是拿来除的那笔钱。'),
    },
  },
]
