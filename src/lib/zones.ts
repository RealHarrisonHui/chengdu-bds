/**
 * Sponsor zone model.
 *
 * One list drives everything: the auction inventory, the texture compositor, and
 * click hit-testing on the 3D model. A zone is a rectangle in UV space on a named
 * panel, which is what keeps all three in sync.
 *
 * Floors are deliberately low. A floor is a minimum, not a cap — for a team with no
 * public profile, a low floor removes the "nobody would pay that" barrier to a first
 * bid and lets competition set the real price.
 */

export type Panel = 'front' | 'back' | 'sleeveL' | 'sleeveR' | 'collar'

export type Tier = 'marquee' | 'large' | 'medium' | 'small'

/** [x, y, w, h], normalised 0..1 within the panel. Origin top-left. */
export type Rect = [number, number, number, number]

export interface Zone {
  id: string
  label: string
  blurb: string
  tier: Tier
  floorGBP: number
  panel: Panel
  rect: Rect
  /** Flip to false to reserve a placement (league / competition kit rules). */
  sellable: boolean
  reservedNote?: string
}

export const MIN_INCREMENT_GBP = 2

export const TIER_LABEL: Record<Tier, string> = {
  marquee: 'Marquee',
  large: 'Large',
  medium: 'Medium',
  small: 'Small',
}

/**
 * Approximate print sizes, shown to bidders so they know what they are buying.
 * Measured on a size-M shirt.
 */
export const TIER_SIZE_CM: Record<Tier, string> = {
  marquee: '22 × 10 cm',
  large: '18 × 8 cm',
  medium: '12 × 6 cm',
  small: '8 × 5 cm',
}

export const ZONES: Zone[] = [
  {
    id: 'chest-centre',
    label: 'Chest Centre',
    blurb:
      'The one everyone sees. Front and centre in every team photo, match report and social post.',
    tier: 'marquee',
    floorGBP: 30,
    panel: 'front',
    // Dropped from y 0.30 to clear the crest and manufacturer's mark, which sit at
    // panel-local y 0.25 and reach down to 0.32. Centred on 0.503 — the front unwrap's
    // measured centreline — rather than on 0.5.
    rect: [0.283, 0.36, 0.44, 0.19],
    sellable: true,
  },
  {
    id: 'back-lower',
    label: 'Back Lower',
    blurb: 'Below the squad number, above the hem.',
    tier: 'medium',
    floorGBP: 12,
    panel: 'back',
    rect: [0.3, 0.66, 0.4, 0.13],
    sellable: true,
  },
  {
    id: 'sleeve-left',
    label: 'Left Sleeve',
    blurb: 'Upper arm. Catches the eye on close-range photos and celebrations.',
    tier: 'small',
    floorGBP: 8,
    panel: 'sleeveL',
    // A sleeve unwraps as a cone, not a rectangle, so its island has curved top corners.
    // Inset from the old [0.22, 0.3, 0.56, 0.3], whose corners hung off the island and
    // would have clipped a logo's corners. Same centre, so the pin doesn't move.
    rect: [0.25, 0.33, 0.5, 0.26],
    sellable: true,
  },
  {
    id: 'sleeve-right',
    label: 'Right Sleeve',
    blurb: 'Upper arm, opposite side. Longer canvas on the keeper shirt.',
    tier: 'small',
    floorGBP: 8,
    panel: 'sleeveR',
    /** Matches sleeveL — see the note there on the cone unwrap. */
    rect: [0.25, 0.33, 0.5, 0.26],
    sellable: true,
  },
  {
    id: 'flank-left',
    label: 'Left Flank',
    blurb: 'Lower front, left side. Prominent when running.',
    tier: 'small',
    floorGBP: 8,
    panel: 'front',
    rect: [0.09, 0.62, 0.17, 0.11],
    sellable: true,
  },
  {
    id: 'flank-right',
    label: 'Right Flank',
    blurb: 'Lower front, right side. Mirrors the left.',
    tier: 'small',
    floorGBP: 8,
    panel: 'front',
    rect: [0.74, 0.62, 0.17, 0.11],
    sellable: true,
  },
  {
    id: 'nape',
    label: 'Nape',
    blurb: 'Just below the collar at the back. Small, tidy, and cheap to own.',
    tier: 'small',
    floorGBP: 8,
    panel: 'back',
    rect: [0.42, 0.1, 0.16, 0.07],
    sellable: true,
  },
]

export const ZONE_BY_ID: Record<string, Zone> = Object.fromEntries(
  ZONES.map((z) => [z.id, z]),
)

export const SELLABLE_ZONES = ZONES.filter((z) => z.sellable)

/** Sum of floors — the theoretical minimum if every spot sells at its floor. */
export const FLOOR_TOTAL_GBP = SELLABLE_ZONES.reduce(
  (sum, z) => sum + z.floorGBP,
  0,
)

/**
 * Fixed-price supporter tiers. Not auction zones — these are unlimited, first-come,
 * and exist to widen the buyer pool past local businesses to families, alumni and
 * friends, who are realistically where a good share of the target comes from.
 */
export interface SupporterTier {
  id: string
  label: string
  priceGBP: number
  blurb: string
  kind: 'name' | 'logo'
}

export const SUPPORTER_TIERS: SupporterTier[] = [
  {
    id: 'name',
    label: 'Name on the inside collar',
    priceGBP: 5,
    blurb:
      'Your name printed inside the collar of every shirt, and listed on the supporter wall here.',
    kind: 'name',
  },
  {
    id: 'logo',
    label: 'Small logo on the back hem',
    priceGBP: 15,
    blurb:
      'Your logo in the shared strip across the back hem of the shirt, plus the supporter wall.',
    kind: 'logo',
  },
]

export const SUPPORTER_BY_ID: Record<string, SupporterTier> =
  Object.fromEntries(SUPPORTER_TIERS.map((t) => [t.id, t]))

/** The two kit variants. Both carry the same sponsor inventory. */
export type KitVariant = 'outfield' | 'keeper'

/**
 * Both kits share one mesh and one panel list; they differ only in colour and pattern.
 * One spot buys a placement on both shirts, so the zone list does not vary by variant.
 */
export const ALL_PANELS: Panel[] = [
  'front',
  'back',
  'sleeveL',
  'sleeveR',
  'collar',
]
