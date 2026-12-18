/*
  The tab title. Tab titles show in screen shares and the window switcher, so while the
  privacy curtain (RP06) or the screen lock (P2) covers the board, the tab shows a neutral
  title; the page's own title comes back when the last cover is lifted.
*/
const NEUTRAL = 'Vision board'
let wanted = document.title
let covers = 0

/** Sets the page's own title, shown unless the board is covered. */
export function setTitle(title: string): void {
  wanted = title
  if (!covers) document.title = title
}
/** A cover went up: the tab shows a neutral title. */
export function coverTitle(): void {
  covers++
  document.title = NEUTRAL
}
/** A cover came down. */
export function uncoverTitle(): void {
  covers = Math.max(0, covers - 1)
  if (!covers) document.title = wanted
}
