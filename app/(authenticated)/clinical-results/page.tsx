import Link from 'next/link'
import type { CSSProperties } from 'react'
import { createClient } from '@/lib/supabase/server'
import { getCurrentStaff } from '@/lib/auth/getCurrentStaff'
import { assignResultAction, reviewResultAction, recordResultContactAction, closeResultAction, waiveResultCommunicationAction } from './actions'

export default async function ClinicalResultsPage() {
  const staff = await getCurrentStaff()
  if (!['admin', 'doctor', 'nurse'].includes(staff.role)) return <p>Access restricted to clinical staff.</p>
  const supabase = await createClient()
  const { data: items, error } = await supabase
    .from('abnormal_result_work_items')
    .select('id, patient_id, lab_result_id, priority, status, assigned_to_staff_id, owner_source, central_queue_visible, detected_at, due_at, reviewed_at, clinical_interpretation, action_plan, communication_status')
    .eq('clinic_id', staff.clinicId)
    .neq('status', 'closed')
    .order('priority', { ascending: true })
    .order('detected_at', { ascending: true })
    .limit(100)

  const priorityRank: Record<string, number> = { critical: 0, urgent: 1, routine: 2 }
  const queueItems = [...(items ?? [])].sort((a: any, b: any) => (priorityRank[String(a.priority)] ?? 3) - (priorityRank[String(b.priority)] ?? 3) || new Date(a.detected_at).getTime() - new Date(b.detected_at).getTime())
  const patientIds = [...new Set(queueItems.map((x: any) => x.patient_id))]
  const resultIds = [...new Set(queueItems.map((x: any) => x.lab_result_id))]
  const assigneeIds = [...new Set(queueItems.map((x: any) => x.assigned_to_staff_id).filter(Boolean))]
  const [{ data: patients }, { data: results }, { data: assignees }, { data: doctors }] = await Promise.all([
    patientIds.length ? supabase.from('patients').select('id,full_name,patient_code').in('id', patientIds) : Promise.resolve({ data: [] as any[] }),
    resultIds.length ? supabase.from('lab_results').select('id,numeric_value,qualitative_value,reference_range_low,reference_range_high,recorded_at,verified_at,lab_order_item_id').in('id', resultIds) : Promise.resolve({ data: [] as any[] }),
    assigneeIds.length ? supabase.from('staff').select('id,full_name').in('id', assigneeIds) : Promise.resolve({ data: [] as any[] }),
    supabase.from('staff').select('id,full_name').eq('clinic_id', staff.clinicId).eq('is_active', true).eq('role', 'doctor').order('full_name'),
  ])
  const itemIds = queueItems.map((x: any) => x.id)
  const { data: events } = itemIds.length
    ? await supabase.from('clinical_result_work_item_events').select('work_item_id,event_type,created_at,event_data').in('work_item_id', itemIds).order('created_at', { ascending: false })
    : { data: [] as any[] }
  const patientById = new Map((patients ?? []).map((p: any) => [p.id,p]))
  const resultById = new Map((results ?? []).map((r: any) => [r.id,r]))
  const assigneeById = new Map((assignees ?? []).map((a: any) => [a.id,a]))
  const centralCount = queueItems.filter((x: any) => x.central_queue_visible).length
  const criticalCount = queueItems.filter((x: any) => x.priority === 'critical').length
  const pendingReview = queueItems.filter((x: any) => !x.reviewed_at).length

  return <div style={{maxWidth:1100}}>
    <div style={{display:'flex',justifyContent:'space-between',alignItems:'start',gap:16,flexWrap:'wrap'}}>
      <div><h1 style={{fontSize:20,fontWeight:600,margin:'0 0 4px'}}>Abnormal results & clinical follow-up</h1>
      <p style={{fontSize:13,color:'var(--color-text-secondary)',margin:'0 0 18px'}}>Review, assign and track abnormal results until the clinical action and required patient communication are complete.</p></div>
      <Link href="/patients" style={{fontSize:13}}>Patient records →</Link>
    </div>
    {error && <p style={{color:'var(--color-critical-text)'}}>Unable to load result work items: {error.message}</p>}
    <div style={{display:'grid',gridTemplateColumns:'repeat(3,minmax(0,1fr))',gap:10,marginBottom:18}}>
      <Metric label="Critical results" value={criticalCount}/>
      <Metric label="Awaiting clinical review" value={pendingReview}/>
      <Metric label="Visible in central queue" value={centralCount}/>
    </div>
    {!queueItems.length ? <p style={{fontSize:14,color:'var(--color-text-secondary)'}}>No open abnormal-result work items.</p> :
      <div style={{display:'grid',gap:12}}>{queueItems.map((item: any) => {
        const patient: any = patientById.get(item.patient_id)
        const result: any = resultById.get(item.lab_result_id)
        const assignee: any = assigneeById.get(item.assigned_to_staff_id)
        const itemEvents = (events ?? []).filter((e: any) => e.work_item_id === item.id)
        return <section key={item.id} style={{border:'1px solid var(--color-border)',borderLeft:`4px solid ${item.priority==='critical'?'var(--color-critical-text)':'var(--color-warning-text)'}`,borderRadius:8,padding:14,background:'var(--color-surface)'}}>
          <div style={{display:'flex',justifyContent:'space-between',gap:12,flexWrap:'wrap'}}>
            <div><strong>{patient?.full_name ?? 'Patient record unavailable'}</strong> <span style={{fontSize:12,color:'var(--color-text-secondary)'}}>{patient?.patient_code ?? ''}</span>
              <div style={{fontSize:13,marginTop:5}}>Result: {result?.numeric_value ?? result?.qualitative_value ?? 'Value unavailable'} {result?.reference_range_low != null || result?.reference_range_high != null ? `(reference ${result?.reference_range_low ?? '—'}–${result?.reference_range_high ?? '—'})` : ''}</div>
              <div style={{fontSize:12,color:'var(--color-text-secondary)',marginTop:4}}>Recorded {result?.recorded_at ? new Date(result.recorded_at).toLocaleString('en-GB',{timeZone:'Africa/Douala'}) : 'date unavailable'} · {result?.verified_at ? 'Verified' : 'Awaiting laboratory verification'}</div>
            </div>
            <div style={{textAlign:'right',fontSize:12}}><strong style={{color:item.priority==='critical'?'var(--color-critical-text)':'var(--color-warning-text)'}}>{item.priority.toUpperCase()}</strong>
              <div>{item.status.replaceAll('_',' ')}</div>
              <div>{item.central_queue_visible ? 'Central queue visible' : 'Individual assignment'}</div>
            </div>
          </div>
          <p style={{fontSize:12,color:'var(--color-text-secondary)',margin:'8px 0'}}>Owner: {assignee?.full_name ?? 'Central clinical results queue'} · Source: {item.owner_source==='ordering_doctor'?'Ordering doctor':'Central fallback'} · Communication: {item.communication_status}</p>
          <div style={{display:'grid',gridTemplateColumns:'repeat(auto-fit,minmax(220px,1fr))',gap:10,marginTop:10}}>
            {['admin','doctor'].includes(staff.role) && <form action={assignResultAction} style={formStyle}>
              <strong style={{fontSize:12}}>Assign / reassign</strong><input type="hidden" name="work_item_id" value={item.id}/>
              <select name="assignee_id" defaultValue={item.assigned_to_staff_id ?? ''} style={fieldStyle}><option value="">Central queue</option>{(doctors ?? []).map((d:any)=><option key={d.id} value={d.id}>{d.full_name}</option>)}</select>
              <button style={buttonStyle}>Save owner</button>
            </form>}
            {['admin','doctor'].includes(staff.role) && !item.reviewed_at && result?.verified_at && <form action={reviewResultAction} style={formStyle}>
              <strong style={{fontSize:12}}>Clinical review</strong><input type="hidden" name="work_item_id" value={item.id}/>
              <textarea name="interpretation" required placeholder="Clinical interpretation" rows={2} style={fieldStyle}/>
              <textarea name="action_plan" required placeholder="Action plan" rows={2} style={fieldStyle}/>
              <button style={buttonStyle}>Record review</button>
            </form>}
            <form action={recordResultContactAction} style={formStyle}>
              <strong style={{fontSize:12}}>Patient communication</strong><input type="hidden" name="work_item_id" value={item.id}/>
              <select name="method" style={fieldStyle}><option value="phone">Phone</option><option value="whatsapp">WhatsApp</option><option value="in_person">In person</option><option value="other">Other</option></select>
              <select name="outcome" style={fieldStyle}><option value="reached">Patient reached</option><option value="no_answer">No answer</option><option value="invalid_contact">Invalid contact</option><option value="message_left">Message left</option><option value="declined">Declined</option><option value="other">Other</option></select>
              <input name="notes" placeholder="Brief note (optional)" style={fieldStyle}/>
              <button style={buttonStyle}>Record attempt</button>
            </form>
            {['admin','doctor'].includes(staff.role) && item.reviewed_at && item.communication_status==='pending' && <form action={waiveResultCommunicationAction} style={formStyle}>
              <strong style={{fontSize:12}}>Communication not required</strong><input type="hidden" name="work_item_id" value={item.id}/>
              <input name="reason" required placeholder="Clinical reason for not contacting patient" style={fieldStyle}/>
              <button style={buttonStyle}>Document exception</button>
            </form>}
            {['admin','doctor'].includes(staff.role) && item.reviewed_at && ['communicated','not_required'].includes(item.communication_status) && <form action={closeResultAction} style={formStyle}>
              <strong style={{fontSize:12}}>Close after review and communication</strong><input type="hidden" name="work_item_id" value={item.id}/>
              <input name="reason" placeholder="Reason if communication is not required" style={fieldStyle}/>
              <button style={buttonStyle}>Close work item</button>
            </form>}
          </div>
          {!!itemEvents.length && <details style={{marginTop:10}}><summary style={{fontSize:12,cursor:'pointer'}}>Audit history ({itemEvents.length})</summary><ul style={{fontSize:12,color:'var(--color-text-secondary)'}}>{itemEvents.map((e:any,i:number)=><li key={i}>{e.event_type.replaceAll('_',' ')} · {new Date(e.created_at).toLocaleString('en-GB',{timeZone:'Africa/Douala'})}</li>)}</ul></details>}
        </section>
      })}</div>}
  </div>
}

function Metric({label,value}:{label:string;value:number}) { return <div style={{padding:12,border:'1px solid var(--color-border)',borderRadius:8,background:'var(--color-surface)'}}><div style={{fontSize:12,color:'var(--color-text-secondary)'}}>{label}</div><div style={{fontSize:22,fontWeight:600,marginTop:3}}>{value}</div></div> }
const formStyle: CSSProperties = {display:'flex',flexDirection:'column',gap:6,padding:10,border:'1px solid var(--color-border-subtle)',borderRadius:6}
const fieldStyle: React.CSSProperties = {width:'100%',padding:8,border:'1px solid var(--color-border)',borderRadius:5,background:'var(--color-bg)',color:'var(--color-text-primary)',fontSize:12}
const buttonStyle: React.CSSProperties = {padding:'8px 10px',border:0,borderRadius:5,background:'var(--color-accent)',color:'var(--color-accent-text-on)',fontSize:12,cursor:'pointer'}
