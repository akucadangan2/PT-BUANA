import { NextResponse } from 'next/server'

export const dynamic = 'force-dynamic'

export function GET() {
  return NextResponse.json({ turnstile_site_key: process.env.TURNSTILE_SITE_KEY ?? '' })
}