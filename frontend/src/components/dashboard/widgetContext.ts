import { createContext, useContext } from 'react'

/* True inside a Dashboard widget frame: the frame draws the card, the title and
 * the collapse, so a panel rendered there drops its own border, title and
 * open/close toggle (it keeps its extras: totals, filters, export links). */
export const InWidget = createContext(false)
export const useInWidget = () => useContext(InWidget)
