// Arrow keys through picker tiles (emoji, stickers): every `[data-tile-grid]` inside the box is one section
// `cols` wide; a step past its edge crosses into the section before or after it, as in Discord.

import type { KeyboardEvent } from 'react'

const GRID = '[data-tile-grid]'

/** keydown on the scrolling box. `onTop`: Up out of the very first row (back to the search field). */
export function walkTiles(e: KeyboardEvent, box: HTMLElement | null, cols: number, onTop: () => void) {
  if (e.altKey || e.ctrlKey || e.metaKey || !['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(e.key)) return
  const tile = e.target as HTMLElement
  const grid = tile.parentElement
  if (tile.tagName !== 'BUTTON' || !grid?.hasAttribute('data-tile-grid') || !box) return
  const grids = [...box.querySelectorAll<HTMLElement>(GRID)].filter((g) => g.children.length)
  const g = grids.indexOf(grid)
  const tiles = [...grid.children] as HTMLElement[]
  const i = tiles.indexOf(tile)
  const col = i % cols
  const at = (el: HTMLElement | undefined, n: number) => (el ? (el.children[Math.min(n, el.children.length - 1)] as HTMLElement) : undefined)
  let next: HTMLElement | undefined
  if (e.key === 'ArrowRight') next = tiles[i + 1] ?? at(grids[g + 1], 0)
  else if (e.key === 'ArrowLeft') next = tiles[i - 1] ?? at(grids[g - 1], Infinity)
  else if (e.key === 'ArrowDown') {
    const lastRow = Math.floor((tiles.length - 1) / cols)
    next = Math.floor(i / cols) < lastRow ? tiles[Math.min(i + cols, tiles.length - 1)] : at(grids[g + 1], col)
  } else if (i >= cols) next = tiles[i - cols]
  else if (grids[g - 1]) {
    const above = grids[g - 1]
    next = at(above, Math.floor((above.children.length - 1) / cols) * cols + col)
  } else {
    e.preventDefault()
    onTop()
    return
  }
  if (!next) return
  e.preventDefault()
  next.focus()
  next.scrollIntoView({ block: 'nearest' })
}

/** Down from the search field: the first tile in view, so a list scrolled to some section stays there. */
export function firstTileInView(box: HTMLElement | null): HTMLElement | undefined {
  if (!box) return
  const tiles = [...box.querySelectorAll<HTMLElement>(`${GRID} > button`)]
  const top = box.getBoundingClientRect().top
  return tiles.find((t) => t.getBoundingClientRect().top >= top + 30) ?? tiles[0]
}
