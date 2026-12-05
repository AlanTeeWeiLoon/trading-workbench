import { createContext, useContext } from 'react'

// False inside a page the app keeps mounted but hidden (the stock page you just
// left, kept for one hop so coming back is instant and exactly where you were —
// see App.tsx). Anything a page portals OUTSIDE its own box (the sticky stock
// header, a Back strip) checks it, or a hidden page would still show those.
export const PageVisibleContext = createContext(true)
export const usePageVisible = () => useContext(PageVisibleContext)
