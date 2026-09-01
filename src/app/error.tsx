'use client'

export default function Error({
  error,
  retry,
}: {
  error: Error & { digest?: string }
  retry: () => void
}) {
  return (
    <main className="mx-auto flex min-h-[60vh] max-w-lg flex-col items-center justify-center px-4 text-center">
      <h1 className="text-2xl font-semibold tracking-tight">Something went wrong</h1>
      <p className="mt-2 text-sm text-muted">
        {error.name === 'ProductionMisconfiguredError'
          ? error.message
          : 'The auction could not be loaded. Please try again.'}
      </p>
      <button
        type="button"
        onClick={() => retry()}
        className="mt-6 rounded-xl bg-foreground px-4 py-2.5 text-sm font-semibold text-white hover:bg-stone-700"
      >
        Try again
      </button>
    </main>
  )
}
