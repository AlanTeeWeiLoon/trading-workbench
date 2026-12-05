// The app-wide pop-up chart opened by lib/chartEvents.levelAdded when a level
// is added away from the stock page (Insight, Source Accuracy ...).
import { useEffect, useState } from 'react'
import { onOpenChart } from '../../lib/chartEvents'
import { StockChartModal, type StockChartTarget } from './StockChartModal'

export function ChartPopupHost() {
  const [target, setTarget] = useState<StockChartTarget | null>(null)
  useEffect(() => onOpenChart((code) => setTarget({ code })), [])
  return <StockChartModal target={target} onClose={() => setTarget(null)} />
}
