/* FIRE Number maths (Financial Independence, Retire Early). Everything is in
 * TODAY's money: the return is the real one (after inflation), so the target
 * never has to be inflated. */

export interface FireInputs {
  spending: number // a year, today's money
  ratePct: number // safe withdrawal rate, e.g. 4
  savings: number // invested today
  monthly: number // added each month
  realReturnPct: number // a year, after inflation
  age: number
  retireAge: number // for Coast FIRE
}

export interface FirePoint {
  year: number
  value: number
}

export interface FireResult {
  target: number
  lean: number // spending x 0.75
  fat: number // spending x 1.5
  years: number | null // until savings reach the target (null = not within 70 years)
  fireAge: number | null
  coast: number // what you'd need today to stop adding and still reach target by retireAge
  coastReached: boolean
  path: FirePoint[] // year-end value, today's money
}

export const fireTarget = (spending: number, ratePct: number) => (ratePct > 0 ? spending / (ratePct / 100) : Infinity)

export function fire(i: FireInputs): FireResult {
  const target = fireTarget(i.spending, i.ratePct)
  const m = Math.pow(1 + i.realReturnPct / 100, 1 / 12) - 1
  const path: FirePoint[] = [{ year: 0, value: i.savings }]
  let v = i.savings
  let years: number | null = v >= target ? 0 : null
  for (let mo = 1; mo <= 70 * 12; mo++) {
    v = v * (1 + m) + i.monthly
    if (years == null && v >= target) years = mo / 12
    if (mo % 12 === 0) {
      path.push({ year: mo / 12, value: v })
      if (years != null && mo / 12 >= Math.ceil(years) + 2) break
    }
  }
  const toRetire = Math.max(0, i.retireAge - i.age)
  const coast = target / Math.pow(1 + i.realReturnPct / 100, toRetire)
  return {
    target,
    lean: fireTarget(i.spending * 0.75, i.ratePct),
    fat: fireTarget(i.spending * 1.5, i.ratePct),
    years,
    fireAge: years == null ? null : i.age + years,
    coast,
    coastReached: i.savings >= coast,
    path,
  }
}
