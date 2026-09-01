import Link from 'next/link'

export default function NotFound() {
  return (
    <main className="mx-auto flex min-h-[60vh] max-w-lg flex-col items-center justify-center px-4 text-center">
      <h1 className="text-2xl font-semibold tracking-tight">Page not found</h1>
      <p className="mt-2 text-sm text-muted">That URL is not part of the auction.</p>
      <Link
        href="/"
        className="mt-6 rounded-xl bg-foreground px-4 py-2.5 text-sm font-semibold text-white hover:bg-stone-700"
      >
        Back to the kit
      </Link>
    </main>
  )
}
