/** Shown when the backend runs with DEMO_MODE=true: every price is synthetic
 *  and orders are disabled, so a visitor never mistakes it for real data. */
export function DemoBanner({ demo }: { demo?: boolean }) {
  if (!demo) return null
  return (
    <div className="bg-brand px-4 py-1.5 text-center text-[12px] font-semibold text-white">
      Demo Mode
      <span className="font-normal"> · synthetic market data, no broker connected, orders disabled</span>
    </div>
  )
}
