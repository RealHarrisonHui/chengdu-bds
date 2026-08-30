/**
 * Procedural kit pattern.
 *
 * The source mockups are small (964×677 and 997×719) and hold three views each, so a
 * single front panel is only ~220px wide. Scaled into a 1024px atlas panel that is a
 * ~4× upscale and the zigzag turns to mush.
 *
 * Both kits use a regular chevron/zigzag, so redrawing it as canvas paths is both
 * sharper and resolution-independent. Colours are eyeballed from the PNGs; if Kelme
 * supply the source artwork, swap this for the real thing.
 */

import type { KitVariant } from '../zones'

export interface KitColours {
  base: string
  pattern: string
  patternAlt: string
  trim: string
  /** Text and numbers printed on the kit. */
  ink: string
  /** Readable label colour for empty-zone hints on this kit. */
  hint: string
}

export const KIT_COLOURS: Record<KitVariant, KitColours> = {
  // Red / maroon zigzag, cream trim.
  outfield: {
    base: '#a8232c',
    pattern: '#8c1a24',
    patternAlt: '#c02d34',
    trim: '#e8dcc8',
    ink: '#ffffff',
    hint: 'rgba(255,255,255,0.72)',
  },
  // Black with grey diagonal slashes.
  keeper: {
    base: '#1b1b1d',
    pattern: '#3a3d42',
    patternAlt: '#54585f',
    trim: '#9aa0a6',
    ink: '#ffffff',
    hint: 'rgba(255,255,255,0.7)',
  },
}

/**
 * Fill a rect with the kit's zigzag. Rows of chevrons, alternating shade, with the
 * amplitude and period scaled to the rect so panels stay visually consistent.
 */
export function drawZigzag(
  ctx: CanvasRenderingContext2D,
  variant: KitVariant,
  x: number,
  y: number,
  w: number,
  h: number,
) {
  const c = KIT_COLOURS[variant]

  ctx.save()
  ctx.beginPath()
  ctx.rect(x, y, w, h)
  ctx.clip()

  ctx.fillStyle = c.base
  ctx.fillRect(x, y, w, h)

  if (variant === 'outfield') {
    // Chevron bands marching down the panel.
    const bandH = h / 9
    const teeth = 7
    const toothW = w / teeth
    const amp = bandH * 0.62

    for (let row = 0; row < 9; row++) {
      const top = y + row * bandH
      ctx.fillStyle = row % 2 === 0 ? c.pattern : c.patternAlt
      ctx.beginPath()
      ctx.moveTo(x, top + amp)
      for (let i = 0; i <= teeth; i++) {
        const px = x + i * toothW
        ctx.lineTo(px + toothW / 2, top + (i % 2 === 0 ? 0 : amp * 2))
        ctx.lineTo(px + toothW, top + amp)
      }
      ctx.lineTo(x + w, top + bandH + amp)
      for (let i = teeth; i >= 0; i--) {
        const px = x + i * toothW
        ctx.lineTo(px + toothW / 2, top + bandH + (i % 2 === 0 ? 0 : amp * 2))
        ctx.lineTo(px, top + bandH + amp)
      }
      ctx.closePath()
      ctx.fill()
    }
  } else {
    // Keeper: broad diagonal slashes, lighter towards the top.
    const step = w / 5
    ctx.lineCap = 'butt'
    for (let i = -3; i < 10; i++) {
      ctx.strokeStyle = i % 2 === 0 ? c.pattern : c.patternAlt
      ctx.lineWidth = step * (i % 3 === 0 ? 0.42 : 0.26)
      ctx.beginPath()
      ctx.moveTo(x + i * step, y + h)
      ctx.lineTo(x + i * step + h * 0.75, y)
      ctx.stroke()
    }
    // Slight vignette so the black doesn't read as flat.
    const g = ctx.createLinearGradient(x, y, x, y + h)
    g.addColorStop(0, 'rgba(255,255,255,0.06)')
    g.addColorStop(1, 'rgba(0,0,0,0.18)')
    ctx.fillStyle = g
    ctx.fillRect(x, y, w, h)
  }

  ctx.restore()
}

/**
 * The collar island: solid trim colour.
 *
 * It's a thin strip in the atlas (~4% of the sheet tall) wrapping the neck opening, so
 * a pattern would read as noise at that size. Flat trim is what the real garment does.
 */
export function drawCollar(
  ctx: CanvasRenderingContext2D,
  variant: KitVariant,
  x: number,
  y: number,
  w: number,
  h: number,
) {
  const c = KIT_COLOURS[variant]
  ctx.save()
  ctx.fillStyle = c.trim
  ctx.fillRect(x, y, w, h)
  ctx.restore()
}

/** Sleeves: base colour plus a cuff band. */
export function drawSleeve(
  ctx: CanvasRenderingContext2D,
  variant: KitVariant,
  x: number,
  y: number,
  w: number,
  h: number,
) {
  const c = KIT_COLOURS[variant]
  drawZigzag(ctx, variant, x, y, w, h)
  ctx.save()
  ctx.fillStyle = c.trim
  ctx.globalAlpha = 0.75
  ctx.fillRect(x, y + h - h * 0.06, w, h * 0.06)
  ctx.restore()
}
