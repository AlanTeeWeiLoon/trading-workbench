import { useState } from 'react'
import { ICONS } from '../layout/Sidebar'
import { STOCK_PANELS, type StockGroupId, type StockLayout, type useStockLayout } from '../../lib/stockLayout'
import { ExpandIcon } from '../ui/Disclosure'

interface GroupMeta {
  id: StockGroupId
  title: string
  color: string
  icon: string
}

type Ops = ReturnType<typeof useStockLayout>['ops']

const DRAG_MIME = 'application/x-stock-layout'

/** Up / down / show-hide buttons shared by group and panel rows. */
function RowButtons({
  canUp,
  canDown,
  onUp,
  onDown,
  hidden,
  onToggle,
  label,
}: {
  canUp: boolean
  canDown: boolean
  onUp: () => void
  onDown: () => void
  hidden: boolean
  onToggle: () => void
  label: string
}) {
  const btn =
    'grid h-7 w-7 cursor-pointer place-items-center rounded-md border border-hairline text-ink-muted transition hover:border-edge hover:text-ink disabled:cursor-default disabled:opacity-30 disabled:hover:border-hairline disabled:hover:text-ink-muted'
  return (
    <span className="ml-auto flex shrink-0 items-center gap-1">
      <button type="button" className={btn} disabled={!canUp} onClick={onUp} aria-label={`Move ${label} up`} title="Move up">
        <svg viewBox="0 0 24 24" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth={2.4} strokeLinecap="round" strokeLinejoin="round">
          <path d="M6 15l6-6 6 6" />
        </svg>
      </button>
      <button type="button" className={btn} disabled={!canDown} onClick={onDown} aria-label={`Move ${label} down`} title="Move down">
        <svg viewBox="0 0 24 24" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth={2.4} strokeLinecap="round" strokeLinejoin="round">
          <path d="M6 9l6 6 6-6" />
        </svg>
      </button>
      <button
        type="button"
        onClick={onToggle}
        aria-pressed={!hidden}
        aria-label={hidden ? `Show ${label}` : `Hide ${label}`}
        title={hidden ? 'Hidden — click to show' : 'Shown — click to hide'}
        className={`${btn} ${hidden ? '' : 'text-ink-2'}`}
      >
        <svg viewBox="0 0 24 24" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
          {hidden ? (
            <path d="M3 3l18 18M10.6 10.6a2 2 0 0 0 2.8 2.8M9.9 5.1A9.7 9.7 0 0 1 12 5c5 0 9 4.5 10 7-.4 1-1.2 2.3-2.4 3.5M6.3 6.3C4.3 7.6 2.8 9.6 2 12c1 2.5 5 7 10 7 1.6 0 3.1-.4 4.4-1.1" />
          ) : (
            <>
              <path d="M2 12c1-2.5 5-7 10-7s9 4.5 10 7c-1 2.5-5 7-10 7S3 14.5 2 12z" />
              <circle cx="12" cy="12" r="2.6" />
            </>
          )}
        </svg>
      </button>
    </span>
  )
}

const Grip = () => (
  <svg viewBox="0 0 24 24" className="h-4 w-4 shrink-0 cursor-grab text-ink-muted active:cursor-grabbing" fill="currentColor" aria-hidden>
    {[6, 12, 18].map((y) => (
      <g key={y}>
        <circle cx="9" cy={y} r="1.5" />
        <circle cx="15" cy={y} r="1.5" />
      </g>
    ))}
  </svg>
)

/** The stock page's Customize panel: reorder groups and the panels inside
 *  them (drag the grip, or the arrows on a phone), hide either, reset. */
export function StockCustomize({
  layout,
  ops,
  groups,
  available,
  isDefault,
  onClose,
}: {
  layout: StockLayout
  ops: Ops
  groups: Record<StockGroupId, GroupMeta>
  /** groups / panels this stock shows at all (a fund has no fundamentals) */
  available: Set<string>
  isDefault: boolean
  /** absent = embedded (Preferences): no Done button */
  onClose?: () => void
}) {
  const [open, setOpen] = useState<StockGroupId | null>(null)
  const [over, setOver] = useState<string | null>(null)
  const order = layout.order.filter((g) => available.has(g))

  // Moves are in the FULL order, so a fund's missing groups keep their place.
  const moveGroupTo = (id: StockGroupId, target: StockGroupId) =>
    ops.moveGroup(layout.order.indexOf(id), layout.order.indexOf(target))
  const panelsOf = (g: StockGroupId) => layout.panels[g].filter((p) => available.has(p))
  const movePanelTo = (g: StockGroupId, id: string, target: string) =>
    ops.movePanel(g, layout.panels[g].indexOf(id), layout.panels[g].indexOf(target))
  const label = (g: StockGroupId, p: string) => STOCK_PANELS[g].find((x) => x.id === p)?.label ?? p

  const dragProps = (key: string, onDropKey: (from: string) => void) => ({
    draggable: true,
    onDragStart: (e: React.DragEvent) => {
      e.dataTransfer.setData(DRAG_MIME, key)
      e.dataTransfer.effectAllowed = 'move'
    },
    onDragOver: (e: React.DragEvent) => {
      if (!e.dataTransfer.types.includes(DRAG_MIME)) return
      e.preventDefault()
      setOver(key)
    },
    onDragLeave: () => setOver((o) => (o === key ? null : o)),
    onDrop: (e: React.DragEvent) => {
      e.preventDefault()
      setOver(null)
      const from = e.dataTransfer.getData(DRAG_MIME)
      if (from && from !== key) onDropKey(from)
    },
    onDragEnd: () => setOver(null),
  })

  return (
    <section className="ui-rise rounded-xl border border-edge bg-surface p-3 shadow-lg sm:p-4" aria-label="Customize this page">
      <div className="flex flex-wrap items-start gap-2">
        <div className="min-w-0 flex-1">
          <h3 className="text-sm font-semibold text-ink">Customize This Page</h3>
          <p className="text-xs text-ink-muted">
            Drag the grip (or use the arrows) to reorder groups and the panels inside them; the eye hides one. Saved for every
            stock, on this PC and your phone.
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <button
            type="button"
            onClick={ops.reset}
            disabled={isDefault}
            className="cursor-pointer rounded-full border border-hairline px-3 py-1 text-xs font-semibold text-ink-2 hover:border-edge hover:text-ink disabled:cursor-default disabled:opacity-40"
          >
            Reset
          </button>
          {onClose && (
            <button type="button" onClick={onClose} className="cursor-pointer rounded-full bg-brand px-4 py-1 text-xs font-bold text-on-brand hover:brightness-110">
              Done
            </button>
          )}
        </div>
      </div>

      <ol className="mt-3 space-y-1.5">
        {order.map((gid, i) => {
          const g = groups[gid]
          const hidden = layout.hidden.includes(gid)
          const panels = panelsOf(gid)
          const shown = panels.filter((p) => !layout.hidden.includes(p)).length
          const expanded = open === gid
          return (
            <li key={gid}>
              <div
                {...dragProps(`g:${gid}`, (from) => from.startsWith('g:') && moveGroupTo(from.slice(2) as StockGroupId, gid))}
                className={`flex items-center gap-2 rounded-lg border px-2 py-1.5 transition ${
                  over === `g:${gid}` ? 'border-dashed' : 'border-hairline'
                } ${hidden ? 'opacity-50' : ''}`}
                style={{
                  borderColor: over === `g:${gid}` ? g.color : undefined,
                  background: `linear-gradient(90deg, ${g.color}1a, transparent 60%)`,
                }}
              >
                <Grip />
                <span className="grid h-7 w-7 shrink-0 place-items-center rounded-lg" style={{ background: `${g.color}22`, boxShadow: `inset 0 0 0 1px ${g.color}55` }}>
                  <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke={g.color} strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                    <path d={ICONS[g.icon]} />
                  </svg>
                </span>
                <span className="min-w-0">
                  <span className="block truncate text-[13px] font-semibold text-ink">{g.title}</span>
                  {panels.length > 1 && (
                    <button
                      type="button"
                      onClick={() => setOpen(expanded ? null : gid)}
                      aria-expanded={expanded}
                      className="group inline-flex cursor-pointer items-center gap-1.5 text-[11px] text-ink-muted hover:text-ink-2"
                    >
                      {shown} of {panels.length} panels
                      <ExpandIcon open={expanded} size="sm" />
                    </button>
                  )}
                </span>
                <RowButtons
                  label={g.title}
                  canUp={i > 0}
                  canDown={i < order.length - 1}
                  onUp={() => moveGroupTo(gid, order[i - 1])}
                  onDown={() => moveGroupTo(gid, order[i + 1])}
                  hidden={hidden}
                  onToggle={() => ops.toggleHidden(gid)}
                />
              </div>
              {expanded && (
                <ol className="ml-6 mt-1 space-y-1 border-l pl-3" style={{ borderColor: `${g.color}55` }}>
                  {panels.map((pid, j) => {
                    const ph = layout.hidden.includes(pid)
                    return (
                      <li
                        key={pid}
                        {...dragProps(`p:${gid}:${pid}`, (from) => {
                          const [kind, fg, fp] = from.split(':')
                          if (kind === 'p' && fg === gid) movePanelTo(gid, fp, pid)
                        })}
                        className={`flex items-center gap-2 rounded-md border px-2 py-1 ${
                          over === `p:${gid}:${pid}` ? 'border-dashed' : 'border-hairline'
                        } ${ph ? 'opacity-50' : ''}`}
                        style={over === `p:${gid}:${pid}` ? { borderColor: g.color } : undefined}
                      >
                        <Grip />
                        <span className="min-w-0 truncate text-[12.5px] text-ink-2">{label(gid, pid)}</span>
                        <RowButtons
                          label={label(gid, pid)}
                          canUp={j > 0}
                          canDown={j < panels.length - 1}
                          onUp={() => movePanelTo(gid, pid, panels[j - 1])}
                          onDown={() => movePanelTo(gid, pid, panels[j + 1])}
                          hidden={ph}
                          onToggle={() => ops.toggleHidden(pid)}
                        />
                      </li>
                    )
                  })}
                </ol>
              )}
            </li>
          )
        })}
      </ol>
    </section>
  )
}
