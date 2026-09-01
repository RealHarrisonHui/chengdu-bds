/**
 * Outbound mail.
 *
 * Resend in production (and locally with SEND_EMAILS=yes). Missing keys are a log line,
 * never a thrown error: the bid is already committed, and a 500 here would invite a retry
 * that double-charges.
 */

import { Resend } from 'resend'
import { CAMPAIGN, formatGBP } from './config'
import { contactEmail, emailEnabled, siteUrl } from './runtime'
import type { Pence } from './types'

let cached: Resend | null = null

function resend(): Resend | null {
  if (!emailEnabled()) return null
  const key = process.env.RESEND_API_KEY
  if (!key) return null
  if (!cached) cached = new Resend(key)
  return cached
}

function fromAddress(): string {
  return process.env.MAIL_FROM?.trim() || `${CAMPAIGN.teamName} <noreply@localhost>`
}

async function send(to: string, subject: string, html: string, text: string): Promise<void> {
  const client = resend()
  if (!client) return
  const { error } = await client.emails.send({
    from: fromAddress(),
    to,
    subject,
    html,
    text,
    replyTo: contactEmail() ?? undefined,
  })
  if (error) {
    console.error('[email] send failed', error.message, to, subject)
  }
}

function wrap(body: string): string {
  return `<!doctype html><html><body style="font-family:Inter,system-ui,sans-serif;color:#0e0e10;line-height:1.5">
<p>${body}</p>
<p style="color:#6b6a66;font-size:13px">${CAMPAIGN.teamName} · <a href="${siteUrl()}">${siteUrl()}</a></p>
</body></html>`
}

export async function emailBidReceived(opts: {
  to: string
  name: string
  spotLabel: string
  amount: Pence
  deposit: Pence
}): Promise<void> {
  const subject = `You're the top bid on ${opts.spotLabel}`
  const text = `Hi ${opts.name},\n\nYou're the top bid on ${opts.spotLabel} at ${formatGBP(opts.amount)}. We have taken a ${formatGBP(opts.deposit)} deposit. If someone outbids you it is refunded automatically (typically 5–10 working days).\n\nWatch it live: ${siteUrl()}\n`
  await send(opts.to, subject, wrap(text.replace(/\n/g, '<br/>')), text)
}

export async function emailOutbid(opts: {
  to: string
  name: string
  spotLabel: string
  amount: Pence
}): Promise<void> {
  const subject = `You've been outbid on ${opts.spotLabel}`
  const text = `Hi ${opts.name},\n\nSomeone has outbid your ${formatGBP(opts.amount)} on ${opts.spotLabel}. Your deposit is being refunded. You can bid again any time at ${siteUrl()}\n`
  await send(opts.to, subject, wrap(text.replace(/\n/g, '<br/>')), text)
}

export async function emailSupporter(opts: {
  to: string
  name: string
  amount: Pence
}): Promise<void> {
  const subject = `Thank you for supporting ${CAMPAIGN.teamName}`
  const text = `Hi ${opts.name},\n\nWe've received your ${formatGBP(opts.amount)} contribution. You're on the supporter wall, and we'll email again before the kit goes to print.\n\n${siteUrl()}\n`
  await send(opts.to, subject, wrap(text.replace(/\n/g, '<br/>')), text)
}

export async function emailWinner(opts: {
  to: string
  name: string
  spotLabel: string
  total: Pence
  remaining: Pence
}): Promise<void> {
  const subject = `You won ${opts.spotLabel} on the ${CAMPAIGN.teamName} kit`
  const remaining =
    opts.remaining > 0
      ? `A Stripe invoice for the remaining ${formatGBP(opts.remaining)} is on its way to this inbox.`
      : 'The deposit covered the full amount, so there is nothing further to pay.'
  const text = `Hi ${opts.name},\n\nThe auction has closed and you won ${opts.spotLabel} at ${formatGBP(opts.total)}. ${remaining}\n\nWe'll be in touch before the kit goes to Kelme.\n`
  await send(opts.to, subject, wrap(text.replace(/\n/g, '<br/>')), text)
}
