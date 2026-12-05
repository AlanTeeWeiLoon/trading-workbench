// The drawer's content (lazy-loaded by TermDrawer): header, language switch
// and the same body the Learn page shows, in one column.
import { termByKey } from '../../lib/terms'
import { LangToggle, TermBody, TermHeader, useLang } from './TermsGuide'
import { TermLangContext } from './TermVisuals'

export default function TermDrawerBody({ termKey }: { termKey: string }) {
  const [lang, setLang] = useLang()
  const t = termByKey(termKey)
  if (!t) return <p className="text-sm text-ink-muted">Unknown term “{termKey}”.</p>
  return (
    <TermLangContext.Provider value={lang}>
      <div className="space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <TermHeader t={t} />
          <LangToggle lang={lang} setLang={setLang} />
        </div>
        <TermBody t={t} compact />
      </div>
    </TermLangContext.Provider>
  )
}
