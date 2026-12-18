'use client'

import { useEffect } from 'react'
import Link from 'next/link'

export default function ServerError({
  error,
  reset,
}: {
  error: Error & { digest?: string }
  reset: () => void
}) {
  useEffect(() => {
    console.error(error)
  }, [error])

  return (
    <div className="min-h-screen bg-[#f8fafb] p-6 md:p-10 pt-24 flex flex-col justify-center items-center">
      <div className="max-w-md w-full glass-card bg-white p-8 rounded-3xl shadow-xl border border-white/50 text-center">
        <span className="material-symbols-outlined text-5xl text-[#006493] mb-3">error_outline</span>
        <h2 className="text-2xl font-bold text-[#00342b] mb-2">Console Error</h2>
        <p className="text-[#3f4945] mb-8 text-sm">
          Failed to load the Server Control Console. This might be a temporary connection issue.
        </p>

        <div className="flex flex-col gap-3">
          <button
            onClick={() => reset()}
            className="w-full button-gradient text-white font-semibold py-3 px-4 rounded-xl hover:opacity-90 transition"
          >
            Retry Loading
          </button>
          <Link
            href="/"
            className="w-full bg-[#e6e8e9] text-[#00342b] font-semibold py-3 px-4 rounded-xl hover:bg-[#d8dbdc] transition"
          >
            Return Home
          </Link>
        </div>
      </div>
    </div>
  )
}
