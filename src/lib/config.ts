/**
 * Campaign settings.
 *
 * The deadline lives here as a default and is overridable from /admin at runtime, so
 * it can be pinned to whenever the kit order actually has to go to Kelme.
 */

export const CAMPAIGN = {
  teamName: 'Chengdu BDS',
  /**
   * Club name as printed on the back of the shirt, above the squad number. Separate from
   * `teamName` because print space is narrow — this is what the compositor draws, so the
   * shirt can never drift from the site copy.
   */
  kitBackName: 'CHENGDU BDS',
  /** What the money is for. This is the point of the whole exercise. */
  goalGBP: 1500,
  goalBlurb:
    'Covers training fees, kit and registration for the season, so nobody pays to play.',
  /** The same point in a few words, for the hero strip where a full sentence would wrap. */
  goalBlurbShort: 'so nobody pays to play',
  currency: 'GBP',
  currencySymbol: '£',
  /** Default close. Override in /admin once the Kelme order date is fixed. */
  defaultClosesAt: '2026-10-04T19:00:00.000Z',
  /** A bid inside this window pushes that spot's deadline out by the same amount. */
  antiSnipeMinutes: 5,
  /** Deposit taken when bidding, as a share of the bid. Mocked for now. */
  depositRate: 0.2,
  depositMinGBP: 5,
} as const

/** Club crest, served from /public. Drawn on the kit and used in the site nav. */
export const CREST_URL = '/logo.png'

/**
 * Kit manufacturer's mark, served from /public. White artwork on transparency, so it
 * prints straight onto both the red outfield kit and the black keeper kit without a
 * plate behind it. Taller than it is wide (aspect ~0.81), which the compositor preserves.
 */
export const MANUFACTURER_LOGO_URL = '/kelme.png'

export function formatGBP(pence: number): string {
  const pounds = pence / 100
  return `£${pounds.toLocaleString('en-GB', {
    minimumFractionDigits: pounds % 1 === 0 ? 0 : 2,
    maximumFractionDigits: 2,
  })}`
}

export function poundsToPence(pounds: number): number {
  return Math.round(pounds * 100)
}

/** Deposit due on a bid, in pence. */
export function depositForPence(bidPence: number): number {
  return Math.max(
    CAMPAIGN.depositMinGBP * 100,
    Math.round(bidPence * CAMPAIGN.depositRate),
  )
}
