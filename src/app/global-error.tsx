'use client'

export default function GlobalError({
  error,
  retry,
}: {
  error: Error & { digest?: string }
  retry: () => void
}) {
  return (
    <html lang="en-GB">
      <body className="flex min-h-full flex-col items-center justify-center bg-[#f6f6f4] px-4 text-center text-[#0e0e10]">
        <h1 className="text-2xl font-semibold tracking-tight">Something went wrong</h1>
        <p className="mt-2 max-w-md text-sm text-[#6b6a66]">
          {error.message || 'The page could not be loaded.'}
        </p>
        <button
          type="button"
          onClick={() => retry()}
          className="mt-6 rounded-xl bg-[#0e0e10] px-4 py-2.5 text-sm font-semibold text-white"
        >
          Try again
        </button>
      </body>
    </html>
  )
}
