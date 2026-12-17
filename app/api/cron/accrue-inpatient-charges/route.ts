// Server-only endpoint for the calendar-night inpatient billing job.
// Vercel Cron invokes this at 23:05 UTC (00:05 Africa/Douala).
import { NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase/admin'

export async function GET(request: Request) {
  const expected = process.env.CRON_SECRET
  if (!expected) {
    console.error('CRON_SECRET is not set — refusing to run inpatient billing.')
    return NextResponse.json({ error: 'Server misconfigured' }, { status: 500 })
  }
  if (request.headers.get('authorization') !== `Bearer ${expected}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  try {
    const adminClient = createAdminClient()
    const { data, error } = await adminClient.rpc('accrue_nightly_inpatient_charges')
    if (error) {
      console.error('accrue_nightly_inpatient_charges failed:', error)
      return NextResponse.json({ error: error.message }, { status: 500 })
    }

    // The SQL function persists the detailed result, including per-admission
    // errors, even when a run is partial. Read it back for scheduler visibility.
    const { data: run, error: runError } = await (adminClient as any)
      .from('inpatient_billing_runs')
      .select('id, scheduled_for_date, started_at, completed_at, status, admissions_processed, admissions_failed, errors')
      .order('started_at', { ascending: false })
      .limit(1)
      .maybeSingle()

    if (runError) console.error('Could not read inpatient billing run audit:', runError)
    const status = run?.status ?? 'unknown'
    const successful = status === 'succeeded'
    return NextResponse.json({
      success: successful,
      run,
      admissions_charged: data?.length ?? 0,
      details: data ?? [],
    }, { status: successful ? 200 : 500 })
  } catch (err: any) {
    console.error('Nightly inpatient billing route crashed:', err)
    return NextResponse.json({ error: err?.message ?? 'Unknown error' }, { status: 500 })
  }
}

// Vercel Cron uses GET. POST remains available for an authenticated manual run.
export async function POST(request: Request) {
  return GET(request)
}
