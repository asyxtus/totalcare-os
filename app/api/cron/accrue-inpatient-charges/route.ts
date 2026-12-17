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
    const allDetails: any[] = []
    let latestRun: any = null
    let lastError: string | null = null
    let attempts = 0

    // Retry partial/failed admissions twice. Successful admissions are
    // protected by the admission/date unique key, so retries only pick up
    // admissions whose earlier subtransaction rolled back.
    for (let attempt = 1; attempt <= 3; attempt++) {
      attempts = attempt
      const attemptStartedAt = new Date().toISOString()
      const { data, error } = await adminClient.rpc('accrue_nightly_inpatient_charges')
      if (error) {
        lastError = error.message
        console.error(`Inpatient nightly billing attempt ${attempt} failed:`, error)
      } else {
        allDetails.push(...(data ?? []))
        lastError = null
      }

      const { data: run, error: runError } = await (adminClient as any)
        .from('inpatient_billing_runs')
        .select('id, scheduled_for_date, started_at, completed_at, status, admissions_processed, admissions_failed, errors')
        .gte('started_at', attemptStartedAt)
        .order('started_at', { ascending: false })
        .limit(1)
        .maybeSingle()

      if (runError) {
        console.error('Could not read inpatient billing run audit:', runError)
        lastError = runError.message
      } else {
        latestRun = run
      }

      if (latestRun?.status === 'succeeded') break
      if (attempt < 3) console.warn(`Inpatient billing run was ${latestRun?.status ?? 'unavailable'}; retrying.`)
    }

    const successful = latestRun?.status === 'succeeded'
    return NextResponse.json({
      success: successful,
      attempts,
      run: latestRun,
      error: successful ? undefined : (lastError ?? 'Nightly billing did not complete successfully after three attempts'),
      admissions_charged: allDetails.length,
      details: allDetails,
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
