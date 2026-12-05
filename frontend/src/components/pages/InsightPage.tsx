import { useEffect } from 'react'
import { focusAnchor } from '../../lib/focusAnchor'
import { getSourceScoreboard } from '../../api/client'
import type { InsightTab } from '../../hooks/useHashRoute'
import { previousPage } from '../../hooks/useHashRoute'
import { usePersistentState } from '../../hooks/usePersistentState'
import { usePolling } from '../../hooks/usePolling'
import { PageIcon } from '../ui/PageIcon'
import type { Account } from '../../types'
import { ConsensusPanel } from '../insight/ConsensusPanel'
import { MeridianInvestingInsight } from '../insight/MeridianInvestingPanel'
import { NewsletterInsight } from '../insight/NewsletterPanel'
import { SocialInsight } from '../insight/SocialPanel'
import { TraderInsight } from '../insight/TraderPanel'
import { VideoInsight } from '../insight/VideoInsight'
import { InfoTip } from '../ui/Tooltip'
import { DiscordPage } from './DiscordPage'
import { Hint } from '../ui/Hint'
import { BackLink } from '../ui/BackLink'

type Tab = InsightTab

function TabBtn({
  active,
  onClick,
  children,
}: {
  active: boolean
  onClick: () => void
  children: React.ReactNode
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`shrink-0 cursor-pointer whitespace-nowrap border-b-2 px-3 py-2 text-sm font-semibold transition ${
        active
          ? 'border-brand text-ink'
          : 'border-transparent text-ink-muted hover:text-ink-2'
      }`}
    >
      {children}
    </button>
  )
}

/** Insight — curated takeaways from the sources the user follows. Four tabs:
 *  the pasted Discord digest, assistant-summarized YouTube videos (Nova Markets /
 *  Ridge Markets), Meridian's daily market-wrap videos (jdbinvesting.com — same-day
 *  news recap, not YouTube-hosted), and monthly portfolio-letter sources (Adam
 *  Khoo's QMI Newsletter) — kept separate because a monthly thesis is a
 *  different signal from the fast, day-to-day sources Cross-source consensus
 *  above draws on. The active tab persists across navigation. */
export function InsightPage({
  account,
  initialTab,
  focusVideo,
}: {
  account: Account
  /** Arrived from a stock page's source card → open on that source's tab. */
  initialTab?: Tab
  /** …and scroll to / highlight this video note once it's rendered. */
  focusVideo?: string
}) {
  const [tab, setTab] = usePersistentState<Tab>('insight.tab', 'discord')
  // Fetched once here and handed down, so each source panel can show its own
  // record without every panel polling the same endpoint.
  const board = usePolling(getSourceScoreboard, 300_000)

  // A deep link picks the tab; only on mount so a later manual tab change sticks.
  // (focusVideo too: a second link to the same tab after you switched away)
  useEffect(() => {
    if (initialTab) setTab(initialTab)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialTab, focusVideo])

  // Scroll to the linked video and flash a ring once it's on screen (the panel
  // fetches async, so retry a few times before giving up).
  useEffect(() => (focusVideo ? focusAnchor(`iv-${focusVideo}`) : undefined), [focusVideo, tab])

  const arrivedDeep = !!initialTab
  const back = previousPage()
  return (
    <div className="space-y-5">
      {arrivedDeep && (
        <div>
          <BackLink onClick={back.go} label={back.label} title="Insight" />
        </div>
      )}
      <div>
        <h2 className="flex items-center gap-2 text-xl font-semibold">
          <PageIcon name="insight" size="sm" />
          Insight
          <InfoTip
            side="bottom"
            content="Curated takeaways from the communities and channels you follow. The app has no direct access to Discord, YouTube, or email — you paste (or I fetch) the source, and I write the summaries. Names you hold are flagged, and each ticker links to its stock page and chart."
          />
        </h2>
        <Hint>
          Community &amp; channel takeaways — pasted Discord days, summarized YouTube videos, daily
          market-wrap briefings, and monthly newsletters — with the levels and names worth watching.
        </Hint>
      </div>

      <ConsensusPanel account={account} />

      <div className="flex gap-1 overflow-x-auto overflow-y-hidden shadow-[inset_0_-1px_0_var(--color-hairline)] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
        <TabBtn active={tab === 'discord'} onClick={() => setTab('discord')}>
          💬 Discord
        </TabBtn>
        <TabBtn active={tab === 'nova'} onClick={() => setTab('nova')}>
          ▶ YouTube
        </TabBtn>
        <TabBtn active={tab === 'mer'} onClick={() => setTab('mer')}>
          📺 Meridian
        </TabBtn>
        <TabBtn active={tab === 'trendfeed'} onClick={() => setTab('trendfeed')}>
          🕸 TrendFeed
        </TabBtn>
        <TabBtn active={tab === 'mentor'} onClick={() => setTab('mentor')}>
          🎯 Mentor
        </TabBtn>
        <TabBtn active={tab === 'newsletter'} onClick={() => setTab('newsletter')}>
          📨 Newsletter
        </TabBtn>
      </div>

      {/* Reserve a viewport's worth of height for whichever tab is active. A
          tall tab (the Discord digest) switching to a tab that mounts empty
          (a loading skeleton) would otherwise collapse the document, and the
          browser clamps the scroll to the new, shorter max — yanking the page
          up to the always-present Consensus panel above. Holding the height
          steady keeps the scroll where it was, so switching tabs no longer
          flashes the panel into view. */}
      <div key={tab} className="page-enter min-h-screen">
        {tab === 'discord' && <DiscordPage account={account} embedded focus={focusVideo} />}
        {tab === 'nova' && <VideoInsight account={account} board={board.data} focusVideo={focusVideo} />}
        {tab === 'mer' && <MeridianInvestingInsight account={account} board={board.data} focusVideo={focusVideo} />}
        {tab === 'trendfeed' && <SocialInsight account={account} board={board.data} focusVideo={focusVideo} />}
        {tab === 'mentor' && <TraderInsight account={account} focusVideo={focusVideo} />}
        {tab === 'newsletter' && <NewsletterInsight account={account} focus={focusVideo} />}
      </div>
    </div>
  )
}
