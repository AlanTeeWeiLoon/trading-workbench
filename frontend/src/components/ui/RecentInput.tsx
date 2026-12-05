import { useId } from 'react'

type Props = React.InputHTMLAttributes<HTMLInputElement> & {
  /** Previously-entered values to offer as suggestions, most-recent-first —
   *  pair with useRecentValues() in the parent. */
  recents: string[]
}

/** A plain text input with browser-native autocomplete over a list of
 *  previously-entered values, so a short structured field (a title, a ticker
 *  list) can be re-picked instead of retyped. Not meant for free-form note
 *  bodies or other long content. */
export function RecentInput({ recents, ...props }: Props) {
  const listId = useId()
  return (
    <>
      <input {...props} list={recents.length ? listId : undefined} />
      {recents.length > 0 && (
        <datalist id={listId}>
          {recents.map((v) => (
            <option key={v} value={v} />
          ))}
        </datalist>
      )}
    </>
  )
}
