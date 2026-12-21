import { NextResponse } from 'next/server'

const ADSENSE_CLIENT_PATTERN = /^ca-pub-(\d{10,20})$/

export function GET() {
  const clientId = (process.env.NEXT_PUBLIC_ADSENSE_CLIENT_ID || '').trim()
  const match = ADSENSE_CLIENT_PATTERN.exec(clientId)

  if (!match) {
    return new NextResponse('Not Found', { status: 404 })
  }

  const publisherId = match[1]
  const body = `google.com, pub-${publisherId}, DIRECT, f08c47fec0942fa0\n`

  return new NextResponse(body, {
    status: 200,
    headers: {
      'Content-Type': 'text/plain; charset=utf-8',
      'Cache-Control': 'public, max-age=3600',
    },
  })
}
