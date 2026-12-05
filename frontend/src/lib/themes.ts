/** A theme reached from a stock chip or the index carries its tidy name here,
 *  so a basket outside moomoo's concept list (e.g. Norway's fund) still gets a
 *  title on its page. Session-only; the page works without it. */
const NAME_KEY = 'theme-names'

export function rememberThemeName(code: string, name: string) {
  try {
    const m = JSON.parse(sessionStorage.getItem(NAME_KEY) ?? '{}')
    m[code] = name
    sessionStorage.setItem(NAME_KEY, JSON.stringify(m))
  } catch {
    /* private mode / blocked storage */
  }
}

export function rememberedThemeName(code: string): string | undefined {
  try {
    return JSON.parse(sessionStorage.getItem(NAME_KEY) ?? '{}')[code]
  } catch {
    return undefined
  }
}
