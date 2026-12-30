'use server'

import { createClient as createServerClient } from '@supabase/supabase-js'

// Pakai service role, khusus dipanggil dari server action ini (jangan dipakai di client)
function adminClient() {
  return createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
    { auth: { persistSession: false, autoRefreshToken: false } }
  )
}

// Hasil dikembalikan (bukan throw) karena Next.js menyembunyikan pesan error server action di produksi
export async function createUser(form: {
  email: string
  password: string
  full_name: string
  role: string
  phone: string
}): Promise<{ ok: true } | { ok: false; error: string }> {
  try {
    const supabase = adminClient()

    const { data: authUser, error: authError } = await supabase.auth.admin.createUser({
      email: form.email.trim().toLowerCase(),
      password: form.password,
      email_confirm: true,
      user_metadata: { full_name: form.full_name, phone: form.phone },
    })
    if (authError || !authUser.user) {
      console.error('[createUser] auth:', authError?.message, authError)
      return { ok: false, error: `Akun: ${authError?.message ?? 'gagal dibuat'}` }
    }

    const { error: profileError } = await supabase.from('users').upsert(
      {
        id: authUser.user.id,
        full_name: form.full_name,
        role: form.role,
        phone: form.phone,
      },
      { onConflict: 'id' }
    )
    if (profileError) {
      console.error('[createUser] profil:', profileError.message, profileError)
      // hapus akun yang setengah jadi supaya email bisa dipakai lagi
      await supabase.auth.admin.deleteUser(authUser.user.id)
      return { ok: false, error: `Profil: ${profileError.message}` }
    }

    return { ok: true }
  } catch (e) {
    console.error('[createUser] tak terduga:', e)
    return { ok: false, error: `Server: ${e instanceof Error ? e.message : String(e)}` }
  }
}