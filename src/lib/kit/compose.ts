/**
 * Texture compositor.
 *
 * Draws the whole kit into one 2048² canvas, layered:
 *   1. kit pattern per panel (including the collar island)
 *   2. team branding — crest, manufacturer's mark, squad name and number
 *   3. sponsor logos, each fitted into its zone
 *   4. hints on empty zones, so a visitor can see what is still buyable
 *
 * The canvas becomes a CanvasTexture on the material, redrawn only when bids or logos
 * change rather than per frame.
 */

import { CAMPAIGN } from '../config'
import { ATLAS_SIZE, panelPixels, zonePixels } from './atlas'
import { KIT_COLOURS, drawCollar, drawSleeve, drawZigzag } from './pattern'
import { ALL_PANELS, ZONES, type KitVariant, type Panel, type Zone } from '../zones'

export interface ZoneRender {
  zoneId: string
  /** Loaded logo, or null for a name-only or logo-less bid. */
  image: HTMLImageElement | null
  /**
   * Text to print. Drawn *beneath* the logo when both are present, and on its own when
   * there is no image — so this doubles as the fallback for a logo-less bid.
   */
  name: string | null
  highlight?: boolean
}

export interface ComposeOptions {
  variant: KitVariant
  squadNumber: string
  zones: Map<string, ZoneRender>
  /** Club crest, once loaded. Falls back to a drawn roundel until then. */
  crest?: HTMLImageElement | null
  /** Kit manufacturer's mark, once loaded. Skipped entirely if it never arrives. */
  manufacturer?: HTMLImageElement | null
  /** Draw dashed outlines and prices on unsold zones. */
  showHints: boolean
  /** Zone to emphasise, e.g. the one being bid on. */
  focusZoneId?: string | null
}

function roundRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
) {
  const rr = Math.min(r, w / 2, h / 2)
  ctx.beginPath()
  ctx.moveTo(x + rr, y)
  ctx.arcTo(x + w, y, x + w, y + h, rr)
  ctx.arcTo(x + w, y + h, x, y + h, rr)
  ctx.arcTo(x, y + h, x, y, rr)
  ctx.arcTo(x, y, x + w, y, rr)
  ctx.closePath()
}

/** Fit an image inside a box preserving aspect ratio (object-fit: contain). */
function drawContained(
  ctx: CanvasRenderingContext2D,
  img: HTMLImageElement,
  x: number,
  y: number,
  w: number,
  h: number,
) {
  const iw = img.naturalWidth || img.width
  const ih = img.naturalHeight || img.height
  if (!iw || !ih) return
  const scale = Math.min(w / iw, h / ih)
  const dw = iw * scale
  const dh = ih * scale
  ctx.drawImage(img, x + (w - dw) / 2, y + (h - dh) / 2, dw, dh)
}

/** Shrink text until it fits the given width. */
function fitText(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxW: number,
  startPx: number,
  weight = '700',
  family = 'Arial, Helvetica, sans-serif',
) {
  let size = startPx
  do {
    ctx.font = `${weight} ${size}px ${family}`
    if (ctx.measureText(text).width <= maxW) break
    size -= 2
  } while (size > 8)
  return size
}

function drawPanelBase(
  ctx: CanvasRenderingContext2D,
  variant: KitVariant,
  panel: Panel,
) {
  const p = panelPixels(panel)
  if (panel === 'front' || panel === 'back') {
    drawZigzag(ctx, variant, p.x, p.y, p.w, p.h)
  } else if (panel === 'sleeveL' || panel === 'sleeveR') {
    drawSleeve(ctx, variant, p.x, p.y, p.w, p.h)
  } else {
    drawCollar(ctx, variant, p.x, p.y, p.w, p.h)
  }
}

/**
 * Where the kit's own branding sits, in panel-local 0..1 coordinates.
 *
 * Measured off the mesh rather than eyeballed. On the front panel the collar bottom is at
 * local y 0.10 and the armpits close in at 0.31, so local y 0.25 is mid-chest — clear of
 * both. The forward-facing surface spans local x 0.10..0.90 at that height, which leaves
 * plenty of room either side of the centreline for the crest and the manufacturer's mark;
 * how far in they actually sit is a look, not a constraint, so see `crestX`.
 *
 * Sides are named as the viewer sees the shirt head-on, which is how the placement was
 * asked for. On this unwrap local x maps to world x as `2.72 * worldX + 0.503`, and the
 * camera looks down -z from +z, so screen-right is +x: local 0.76 renders on the right of
 * the picture, 0.24 on the left. (Worn, those are the wearer's left and right chest
 * respectively — worth knowing before anyone reads these numbers as anatomical.)
 *
 * The back centreline is likewise measured, not assumed — see `backCentreX`.
 *
 * The back print's sizes are budgets, not font sizes: the name and number are each set to
 * the em that fills their height budget, then shrunk only if that would overrun their width
 * budget. Both widths come from the mesh — at the number's height the back panel's
 * outward-facing surface spans local x 0.24..0.75, and at the name's it spans 0.19..0.79 —
 * so the print stays on surface that actually faces a camera rather than wrapping toward
 * the side seams.
 */
const BRANDING = {
  /** Chest height shared by the crest and the manufacturer's mark, so they line up. */
  chestY: 0.25,
  /**
   * Club crest, right of the picture as the shirt is viewed head-on.
   *
   * This and `mfrX` are a matched pair: both sit 0.217 either side of the panel's measured
   * centreline (0.503), so the two marks are equidistant from the middle of the chest
   * rather than from the panel edges. Moving one inward means moving the other by the same
   * amount, or the chest goes lopsided.
   */
  crestX: 0.72,
  /**
   * Half-width of the crest box, as a share of panel width. The artwork is square, so
   * this is its half-height in pixels too. At 0.085 the badge reaches local x 0.845 and
   * local y 0.31, which keeps it inside the forward-facing surface (which runs out to
   * 0.88 at that height) and clear of the chest-centre sponsor zone below (from 0.36).
   */
  crestHalf: 0.085,
  /** Manufacturer's mark, left of the picture, mirroring the crest's inset — see `crestX`. */
  mfrX: 0.286,
  /**
   * Box for the mark. Sized to the artwork's own 0.81 aspect *in pixels*, so the box is
   * the mark rather than a loose bound it floats inside: panel width and height differ
   * (994 vs 1434 px), hence the two half-extents are not in that ratio themselves.
   *
   * Kept well below the crest — 95x118px against the badge's 169px, so about seven tenths
   * of its height — so the club's own mark stays clearly the dominant one on the chest,
   * which is how kits are normally laid out. Change both extents together or the logo
   * stops being square-on.
   */
  mfrHalfW: 0.048,
  mfrHalfH: 0.0411,
  /**
   * The back unwrap puts world x=0 at local x 0.498, not 0.5. Half a percent is small,
   * but the squad number is large enough that 0.5 reads as visibly off-centre.
   */
  backCentreX: 0.498,
  /** Squad number, centred on the upper back. */
  numberY: 0.5,
  numberHeight: 0.27,
  numberWidth: 0.46,
  /**
   * Name above it. Its height budget is what keeps the two apart: at these budgets the
   * name's ink ends near local y 0.325 and the number's begins near 0.365, which measured
   * ~28px of clear air on a 588px render — enough to read as two separate prints rather
   * than one stacked block.
   */
  nameY: 0.29,
  nameHeight: 0.07,
  nameWidth: 0.58,
  /** Letter spacing on the name, as a share of its em, so it scales with the print. */
  nameTracking: 0.06,
} as const

/**
 * Crest, manufacturer's mark and squad number — the parts of the kit that aren't for sale.
 *
 * The back name and number are sized from the panel and then centred on their *own* boxes
 * rather than on a shared baseline: the number is set from a measured cap height so its
 * ink is actually centred on `numberY` (a text baseline is not the middle of a glyph), and
 * the name sits far enough above it that the two can never overlap at any font size.
 */
function drawBranding(
  ctx: CanvasRenderingContext2D,
  variant: KitVariant,
  squadNumber: string,
  crest?: HTMLImageElement | null,
  manufacturer?: HTMLImageElement | null,
) {
  const c = KIT_COLOURS[variant]
  const front = panelPixels('front')
  const back = panelPixels('back')

  // Club crest, right chest as viewed. The real artwork is a circular badge with its own
  // gold ring, so it's drawn as-is; the roundel below is only the placeholder for the frame
  // or two before the image loads (and for a failed load).
  const cr = front.w * BRANDING.crestHalf
  const cx = front.x + front.w * BRANDING.crestX
  const cy = front.y + front.h * BRANDING.chestY

  ctx.save()
  if (crest && crest.naturalWidth > 0) {
    ctx.drawImage(crest, cx - cr, cy - cr, cr * 2, cr * 2)
  } else {
    ctx.beginPath()
    ctx.arc(cx, cy, cr, 0, Math.PI * 2)
    ctx.fillStyle = '#b8912f'
    ctx.fill()
    ctx.lineWidth = cr * 0.14
    ctx.strokeStyle = '#e8d089'
    ctx.stroke()
    ctx.fillStyle = '#2a1e08'
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.font = `900 ${cr * 1.15}px Georgia, serif`
    ctx.fillText('B', cx, cy + cr * 0.04)
  }
  ctx.restore()

  // Manufacturer's mark, left chest as viewed, level with the crest. The artwork is white on
  // transparency so it needs no plate; nothing is drawn if it hasn't loaded, since a
  // placeholder for someone else's trademark would be worse than a bare chest.
  if (manufacturer && manufacturer.naturalWidth > 0) {
    const mw = front.w * BRANDING.mfrHalfW * 2
    const mh = front.h * BRANDING.mfrHalfH * 2
    const mx = front.x + front.w * BRANDING.mfrX - mw / 2
    const my = front.y + front.h * BRANDING.chestY - mh / 2
    ctx.save()
    drawContained(ctx, manufacturer, mx, my, mw, mh)
    ctx.restore()
  }

  // Squad number and name, back, both on the panel's measured centreline.
  const backCx = back.x + back.w * BRANDING.backCentreX
  ctx.save()
  ctx.fillStyle = c.ink
  ctx.textAlign = 'center'

  // Start from the em that fills the height budget, then let fitText shrink it only if the
  // number is too wide for the panel — so height drives the size and a two-digit number
  // narrows rather than the one-digit case being left small. Arial Black's digits are
  // ~0.72 em tall, hence the divisor.
  const NUM_FONT = 'Arial Black, Arial, sans-serif'
  const numFromHeight = (back.h * BRANDING.numberHeight) / 0.72
  const numSize = fitText(
    ctx,
    squadNumber,
    back.w * BRANDING.numberWidth,
    numFromHeight,
    '800',
    NUM_FONT,
  )
  ctx.font = `800 ${numSize}px ${NUM_FONT}`
  // Centre the digits' ink on numberY. Measuring the actual glyph box beats `middle`,
  // which centres the em box (including its leading) rather than the visible number.
  const numY = back.y + back.h * BRANDING.numberY
  const nm = ctx.measureText(squadNumber)
  const numAsc = nm.actualBoundingBoxAscent
  const numDesc = nm.actualBoundingBoxDescent
  ctx.textBaseline = 'alphabetic'
  if (Number.isFinite(numAsc) && Number.isFinite(numDesc) && numAsc > 0) {
    ctx.fillText(squadNumber, backCx, numY + (numAsc - numDesc) / 2)
  } else {
    // Headless canvases can return no glyph metrics; `middle` is close enough there.
    ctx.textBaseline = 'middle'
    ctx.fillText(squadNumber, backCx, numY)
  }

  // Same rule for the name. Tracking is set before measuring, since letterSpacing widens
  // the string and fitText has to account for it or a long club name overruns the panel.
  const backName = CAMPAIGN.kitBackName
  const nameFromHeight = (back.h * BRANDING.nameHeight) / 0.72
  ctx.letterSpacing = `${(nameFromHeight * BRANDING.nameTracking).toFixed(2)}px`
  const nameSize = fitText(
    ctx,
    backName,
    back.w * BRANDING.nameWidth,
    nameFromHeight,
    '700',
  )
  // Re-set tracking to the size actually chosen, so a shrunk name keeps its proportions.
  ctx.letterSpacing = `${(nameSize * BRANDING.nameTracking).toFixed(2)}px`
  ctx.font = `700 ${nameSize}px Arial, Helvetica, sans-serif`
  ctx.textBaseline = 'middle'
  ctx.fillText(backName, backCx, back.y + back.h * BRANDING.nameY)
  ctx.restore()
}

interface Box {
  x: number
  y: number
  w: number
  h: number
}

/**
 * Dashed outline marking a zone's exact footprint. Drawn for empty zones as a hint,
 * and on hover for any zone — including sold ones — so the outline always answers
 * "how big is this spot?".
 */
function drawZoneOutline(
  ctx: CanvasRenderingContext2D,
  variant: KitVariant,
  box: Box,
  focused: boolean,
) {
  const c = KIT_COLOURS[variant]
  ctx.save()
  ctx.setLineDash([box.w * 0.045, box.w * 0.03])
  ctx.lineWidth = Math.max(2, box.w * 0.012)
  ctx.strokeStyle = focused ? '#ffe89a' : c.hint
  ctx.globalAlpha = focused ? 1 : 0.75
  roundRect(ctx, box.x, box.y, box.w, box.h, Math.min(box.w, box.h) * 0.1)
  ctx.stroke()
  ctx.restore()
}

/**
 * Splitting a zone between a logo and the brand name below it.
 *
 * Shares of the zone's padded inner height. A name is only worth printing if it can be
 * read, and the logo is the thing being recognised, so the name gets the smaller share and
 * the gap is wide enough that the two read as a lockup rather than one crowded block.
 *
 * These are shares rather than pixel sizes because the sellable zones differ by an order of
 * magnitude — the chest is 437x273 px of texture, the nape 158x100 — so a fixed band would
 * swallow the small ones.
 */
const NAME_LOCKUP = {
  /** Share of inner height given to the name. */
  nameShare: 0.24,
  /** Clear air between the artwork and the name. */
  gapShare: 0.07,
} as const

/**
 * Draw text centred in a box, sized to fill its height and shrunk if too wide.
 *
 * Height drives the size — matching `drawBranding`'s treatment of the squad number — so a
 * short name isn't left tiny in a band it could fill. Arial's caps are ~0.72 em, hence the
 * divisor. `fitText` then only intervenes when the string would overrun the width.
 */
function drawFittedName(
  ctx: CanvasRenderingContext2D,
  ink: string,
  text: string,
  x: number,
  y: number,
  w: number,
  h: number,
) {
  ctx.fillStyle = ink
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  const size = fitText(ctx, text, w, h / 0.72, '700')
  ctx.font = `700 ${size}px Arial, Helvetica, sans-serif`
  ctx.fillText(text, x + w / 2, y + h / 2)
}

function drawZoneContent(
  ctx: CanvasRenderingContext2D,
  variant: KitVariant,
  zone: Zone,
  render: ZoneRender | undefined,
  opts: ComposeOptions,
) {
  const box = zonePixels(zone.panel, zone.rect)
  const c = KIT_COLOURS[variant]
  const focused = opts.focusZoneId === zone.id

  if (render && (render.image || render.name)) {
    // No plate behind the artwork: the logo is printed straight onto the fabric, so
    // only its own opaque pixels should show. Transparent PNGs therefore read as a
    // real print rather than a white sticker.
    ctx.save()
    const pad = Math.min(box.w, box.h) * 0.1
    const inner = {
      x: box.x + pad,
      y: box.y + pad,
      w: box.w - pad * 2,
      h: box.h - pad * 2,
    }

    if (render.image && render.name) {
      // Logo over name. The artwork gives up the band and the gap, which is the real cost
      // of adding a name and the reason the UI offers to skip it: artwork that already
      // contains the brand name prints larger without one.
      const nameH = inner.h * NAME_LOCKUP.nameShare
      const gap = inner.h * NAME_LOCKUP.gapShare
      drawContained(ctx, render.image, inner.x, inner.y, inner.w, inner.h - nameH - gap)
      // Without a plate the text sits on the kit itself, so use the kit's own ink.
      drawFittedName(
        ctx,
        c.ink,
        render.name,
        inner.x,
        inner.y + inner.h - nameH,
        inner.w,
        nameH,
      )
    } else if (render.image) {
      drawContained(ctx, render.image, inner.x, inner.y, inner.w, inner.h)
    } else if (render.name) {
      // Name only. The band is 0.36 of the zone height, centred — which reproduces the
      // em this used to be given directly, so logo-less bids print exactly as before.
      const band = box.h * 0.36
      drawFittedName(
        ctx,
        c.ink,
        render.name,
        inner.x,
        box.y + (box.h - band) / 2,
        inner.w,
        band,
      )
    }
    ctx.restore()
    // A sold spot still has a size worth seeing, so hovering reveals its footprint.
    if (focused) drawZoneOutline(ctx, variant, box, true)
    return
  }

  // Hover is a deliberate pointer gesture, so it reveals the footprint even when
  // the standing hints are switched off.
  if (!zone.sellable) return
  if (!opts.showHints && !focused) return

  // Empty and buyable: dashed outline plus the price, so the model doubles as the
  // price list.
  drawZoneOutline(ctx, variant, box, focused)

  ctx.save()
  ctx.fillStyle = focused ? '#ffe89a' : c.hint
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  const label = `£${zone.floorGBP}`
  const size = fitText(ctx, label, box.w * 0.5, box.h * 0.4, '700')
  ctx.font = `700 ${size}px Arial, Helvetica, sans-serif`
  ctx.fillText(label, box.x + box.w / 2, box.y + box.h / 2)
  ctx.restore()
}

/** Draw the full kit into ctx. Assumes a 2048² canvas. */
export function composeKit(
  ctx: CanvasRenderingContext2D,
  opts: ComposeOptions,
) {
  ctx.clearRect(0, 0, ATLAS_SIZE, ATLAS_SIZE)
  // Anything not covered by a panel should read as fabric, not as a seam.
  ctx.fillStyle = KIT_COLOURS[opts.variant].base
  ctx.fillRect(0, 0, ATLAS_SIZE, ATLAS_SIZE)

  for (const panel of ALL_PANELS) drawPanelBase(ctx, opts.variant, panel)

  drawBranding(ctx, opts.variant, opts.squadNumber, opts.crest, opts.manufacturer)

  // Sponsors last so they sit above the pattern and branding.
  for (const zone of ZONES) {
    drawZoneContent(ctx, opts.variant, zone, opts.zones.get(zone.id), opts)
  }
}
