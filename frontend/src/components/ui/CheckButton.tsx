/* Buttons for panels that pull moomoo data only when asked (the stock page's
 * Earnings Track Record and QMI check), so a page visit spends no API calls. */

/** "Check" / "Update": fetch fresh data for an on-demand panel. */
export function CheckButton({ busy, onClick, label, title }: { busy: boolean; onClick: () => void; label: string; title?: string }) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={busy}
      title={title}
      className="flex shrink-0 items-center gap-1.5 rounded-xl border border-edge bg-surface px-3 py-1.5 text-[12px] font-semibold text-ink-2 transition hover:border-ink-muted hover:text-ink disabled:opacity-60"
    >
      <span className={busy ? 'motion-safe:animate-spin' : ''}>↻</span>
      {busy ? 'Checking…' : label}
    </button>
  )
}

/** The empty state of an on-demand panel: what it does + Check Now. */
export function CheckPrompt({ busy, onClick, text }: { busy: boolean; onClick: () => void; text: string }) {
  return (
    <div className="flex flex-wrap items-center gap-3 rounded-xl border border-dashed border-hairline bg-surface/40 px-4 py-4">
      <p className="min-w-0 flex-1 text-[12.5px] leading-relaxed text-ink-muted">{text}</p>
      <button
        type="button"
        onClick={onClick}
        disabled={busy}
        className="rounded-lg bg-[#2a62b8] px-3.5 py-1.5 text-[12.5px] font-semibold text-white transition hover:bg-[#3a74cc] disabled:opacity-50"
      >
        {busy ? 'Checking…' : 'Check Now'}
      </button>
    </div>
  )
}
