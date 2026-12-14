import { NextResponse } from 'next/server'
import { createClient } from '@supabase/supabase-js'
import { verifyTurnstile } from '@/lib/turnstile'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/

function fail(status: number, error: string) {
  return NextResponse.json({ error }, { status })
}

export async function POST(req: Request) {
  let body: Record<string, unknown>
  try {
    body = (await req.json()) as Record<string, unknown>
  } catch {
    return fail(400, 'bad_request')
  }

  const action = body.action === 'resend' ? 'resend' : 'register'
  const email = String(body.email ?? '').trim().toLowerCase()
  if (!EMAIL_RE.test(email) || email.length > 254) return fail(400, 'invalid')

  const ip = req.headers.get('x-forwarded-for')?.split(',')[0]?.trim()
  const human = await verifyTurnstile(String(body.turnstile_token ?? ''), ip)
  if (!human) return fail(403, 'captcha')

  const url = process.env.NEXT_PUBLIC_SUPABASE_URL
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!url || !anonKey || !serviceKey) return fail(500, 'config')

  if (action === 'register') {
    const password = String(body.password ?? '')
    const fullName = String(body.full_name ?? '').trim().slice(0, 100)
    const phone = String(body.phone ?? '').trim().slice(0, 30)
    if (password.length < 8 || password.length > 72 || !fullName || !phone) {
      return fail(400, 'invalid')
    }

    const admin = createClient(url, serviceKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    })
    const { error } = await admin.auth.admin.createUser({
      email,
      password,
      email_confirm: false,
      user_metadata: { full_name: fullName, phone },
    })
    // email yang sudah terdaftar dijawab sama seperti sukses, agar akun tidak bisa ditebak
    if (error && !/already|registered|exists/i.test(error.message)) {
      return fail(400, 'invalid')
    }
  }

  const anon = createClient(url, anonKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  })
  await anon.auth.signInWithOtp({ email, options: { shouldCreateUser: false } })
  return NextResponse.json({ ok: true })
}