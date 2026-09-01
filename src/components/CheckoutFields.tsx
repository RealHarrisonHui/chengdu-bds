'use client'

import { useState } from 'react'
import {
  Elements,
  PaymentElement,
  useElements,
  useStripe,
} from '@stripe/react-stripe-js'
import { loadStripe, type Stripe } from '@stripe/stripe-js'

let stripePromise: Promise<Stripe | null> | null = null

function stripe(pk: string) {
  if (!stripePromise) stripePromise = loadStripe(pk)
  return stripePromise
}

function Inner({
  onPaid,
  onError,
  onReady,
  busyLabel,
  payLabel,
}: {
  onPaid: () => Promise<void>
  onError: (message: string) => void
  onReady?: () => void
  busyLabel: string
  payLabel: string
}) {
  const stripe = useStripe()
  const elements = useElements()
  const [busy, setBusy] = useState(false)

  async function pay() {
    if (!stripe || !elements) return
    setBusy(true)
    const { error } = await stripe.confirmPayment({
      elements,
      confirmParams: { return_url: window.location.href },
      redirect: 'if_required',
    })
    if (error) {
      onError(error.message ?? 'Card payment failed.')
      setBusy(false)
      return
    }
    try {
      await onPaid()
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Could not finish after paying.')
      setBusy(false)
    }
  }

  return (
    <div>
      <PaymentElement onReady={onReady} />
      <button
        type="button"
        onClick={() => void pay()}
        disabled={busy || !stripe}
        className="mt-4 w-full rounded-xl bg-foreground px-4 py-3 font-semibold text-white transition hover:bg-stone-700 disabled:cursor-not-allowed disabled:opacity-50"
      >
        {busy ? busyLabel : payLabel}
      </button>
    </div>
  )
}

export function CheckoutFields({
  clientSecret,
  publishableKey,
  onPaid,
  onError,
  onReady,
  busyLabel = 'Paying…',
  payLabel = 'Pay now',
}: {
  clientSecret: string
  publishableKey: string
  onPaid: () => Promise<void>
  onError: (message: string) => void
  onReady?: () => void
  busyLabel?: string
  payLabel?: string
}) {
  return (
    <Elements
      stripe={stripe(publishableKey)}
      options={{
        clientSecret,
        appearance: {
          theme: 'stripe',
          variables: {
            colorPrimary: '#0e0e10',
            colorBackground: '#ffffff',
            colorText: '#0e0e10',
            borderRadius: '12px',
          },
        },
      }}
    >
      <Inner
        onPaid={onPaid}
        onError={onError}
        onReady={onReady}
        busyLabel={busyLabel}
        payLabel={payLabel}
      />
    </Elements>
  )
}
