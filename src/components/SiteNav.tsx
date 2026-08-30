/**
 * Sticky top bar: who this is, where to go, and the one action that matters.
 *
 * Kept translucent so the shirt scrolling underneath stays partly visible, which is what
 * makes the bar feel attached to the page rather than layered over it.
 *
 * The section links are hidden below `md` rather than collapsed into a burger menu: the
 * page is five sections on one route, so a phone visitor reaches all of it by scrolling,
 * and a menu button would be chrome that costs a tap to tell them what they'd have found
 * anyway. The "Claim a spot" pill stays visible at every width, since that's the action.
 *
 * Every target here is a real `id` on a section, each carrying `scroll-mt-20` so the
 * landing point clears this bar's own 60px rather than hiding under it.
 */

import Image from 'next/image'
import Link from 'next/link'
import { CAMPAIGN, CREST_URL } from '@/lib/config'

const LINKS: Array<{ href: string; label: string }> = [
  { href: '#auction', label: 'Live auction' },
  { href: '#how', label: 'How it works' },
  { href: '#support', label: 'Not a business?' },
  { href: '#faq', label: 'FAQ' },
]

export function SiteNav() {
  return (
    <nav className="sticky top-0 z-30 border-b border-line bg-background/85 backdrop-blur">
      <div className="mx-auto flex h-[60px] max-w-[1100px] items-center justify-between gap-4 px-4">
        <Link href="/" className="flex items-center gap-2 font-bold tracking-tight">
          <Image
            src={CREST_URL}
            alt=""
            width={32}
            height={32}
            className="h-8 w-8 shrink-0"
            priority
          />
          <span className="hidden sm:inline">{CAMPAIGN.teamName}</span>
        </Link>

        <div className="hidden items-center gap-6 text-[13px] text-muted md:flex">
          {LINKS.map((link) => (
            <a
              key={link.href}
              href={link.href}
              className="whitespace-nowrap transition-colors hover:text-foreground"
            >
              {link.label}
            </a>
          ))}
        </div>

        <div className="flex items-center gap-2">
          <a
            href="#spots"
            className="rounded-full bg-foreground px-4 py-2 text-sm font-bold text-white transition hover:bg-stone-700"
          >
            Claim a spot
          </a>
        </div>
      </div>
    </nav>
  )
}
