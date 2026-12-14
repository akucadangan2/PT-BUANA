import { NextResponse } from 'next/server'
import { createClient } from '@supabase/supabase-js'
import { createHash } from 'crypto'
import { verifyTurnstile } from '@/lib/turnstile'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/
const WINDOW_MS = 60 * 60 * 1000
const LIMIT_DEVICE = 8
const LIMIT_IP = 20
const LIMIT_EMAIL = 6
const ACTIONS = ['register', 'resend', 'login', 'login_password']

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

  const action = ACTIONS.includes(String(body.action)) ? String(body.action) : 'register'
  const email = String(body.email ?? '').trim().toLowerCase()
  const deviceId = String(body.device_id ?? '').trim().slice(0, 64)
  if (!EMAIL_RE.test(email) || email.length > 254 || deviceId.length < 16) {
    return fail(400, 'invalid')
  }

  const ip = req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || undefined
  const human = await verifyTurnstile(String(body.turnstile_token ?? ''), ip)
  if (!human) return fail(403, 'captcha')

  const url = process.env.NEXT_PUBLIC_SUPABASE_URL
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!url || !anonKey || !serviceKey) return fail(500, 'config')

  const opts = { auth: { persistSession: false, autoRefreshToken: false } }
  const admin = createClient(url, serviceKey, opts)

  // batas pengiriman per perangkat, IP, dan email
  const emailHash = createHash('sha256').update(email).digest('hex')
  const since = new Date(Date.now() - WINDOW_MS).toISOString()
  const countBy = async (col: 'device_id' | 'ip' | 'email_hash', val: string) => {
    const { count } = await admin
      .from('otp_send_log')
      .select('id', { count: 'exact', head: true })
      .eq(col, val)
      .gte('created_at', since)
    return count ?? 0
  }
  const [byDevice, byIp, byEmail] = await Promise.all([
    countBy('device_id', deviceId),
    ip ? countBy('ip', ip) : Promise.resolve(0),
    countBy('email_hash', emailHash),
  ])
  if (byDevice >= LIMIT_DEVICE || byIp >= LIMIT_IP || byEmail >= LIMIT_EMAIL) {
    return fail(429, 'rate_limited')
  }
  await admin.from('otp_send_log').insert({ device_id: deviceId, ip: ip ?? null, email_hash: emailHash })
  if (Math.random() < 0.02) {
    await admin
      .from('otp_send_log')
      .delete()
      .lt('created_at', new Date(Date.now() - 2 * WINDOW_MS).toISOString())
  }

  const anon = createClient(url, anonKey, opts)

  if (action === 'register') {
    const password = String(body.password ?? '')
    const fullName = String(body.full_name ?? '').trim().slice(0, 100)
    const phone = String(body.phone ?? '').trim().slice(0, 30)
    if (password.length < 8 || password.length > 72 || !fullName || !phone) {
      return fail(400, 'invalid')
    }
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

  if (action === 'login_password') {
    const password = String(body.password ?? '')
    if (!password || password.length > 72) return fail(400, 'invalid')
    const { error } = await anon.auth.signInWithPassword({ email, password })
    if (error) return fail(401, 'invalid_credentials')
    const exempt = (process.env.OTP_EXEMPT_EMAILS ?? '')
      .split(',')
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean)
    if (exempt.includes(email)) return NextResponse.json({ ok: true, mode: 'exempt' })
  }

  await anon.auth.signInWithOtp({ email, options: { shouldCreateUser: false } })
  return NextResponse.json({ ok: true, mode: 'otp' })
}