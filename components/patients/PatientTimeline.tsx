import { createClient } from '@/lib/supabase/server'
import { getCurrentStaff } from '@/lib/auth/getCurrentStaff'
import PatientTimelineList, { type TimelineEvent } from './PatientTimelineList'

export default async function PatientTimeline({ patientId, patientCreatedAt }: { patientId: string; patientCreatedAt: string }) {
  const staff = await getCurrentStaff()
  const db = await createClient()
  const clinicId = staff.clinicId
  const events: TimelineEvent[] = [{
    id: `registration-${patientId}`, date: patientCreatedAt, category: 'registration',
    title: staff.preferredLanguage === 'fr' ? 'Inscription du patient' : 'Patient registered',
    summary: staff.preferredLanguage === 'fr' ? 'Création du dossier patient' : 'Patient record created',
  }]
  const { data: visits } = await db.from('visits').select('id,visit_reason,status,created_at,encounter_type,is_emergency').eq('clinic_id', clinicId).eq('patient_id', patientId).order('created_at', { ascending: false }).limit(300)
  const visitIds = (visits ?? []).map(v => v.id)
  for (const v of visits ?? []) events.push({ id: `visit-${v.id}`, date: v.created_at, category: 'visit', title: staff.preferredLanguage === 'fr' ? 'Visite' : 'Clinic visit', summary: [v.visit_reason,v.encounter_type,v.is_emergency ? 'Emergency' : null,v.status].filter(Boolean).join(' · '), href: `/visits/${v.id}/consultation-note` })
  const [consultations,vitals,labs,imaging,prescriptions,admissions,appointments,referrals,triage] = await Promise.all([
    visitIds.length ? db.from('consultations').select('id,visit_id,doctor_id,started_at,diagnosis,treatment_plan,signed_at').eq('clinic_id',clinicId).in('visit_id',visitIds).order('started_at',{ascending:false}).limit(500) : Promise.resolve({data:[] as any[]}),
    visitIds.length ? db.from('vitals').select('id,recorded_at,systolic_bp,diastolic_bp,pulse,temperature,spo2,respiratory_rate,weight_kg,height_cm').eq('clinic_id',clinicId).in('visit_id',visitIds).order('recorded_at',{ascending:false}).limit(500) : Promise.resolve({data:[] as any[]}),
    visitIds.length ? db.from('lab_orders').select('id,ordered_at,visit_id').eq('clinic_id',clinicId).in('visit_id',visitIds).order('ordered_at',{ascending:false}).limit(300) : Promise.resolve({data:[] as any[]}),
    visitIds.length ? db.from('imaging_orders').select('id,ordered_at,clinical_indication,status').eq('clinic_id',clinicId).in('visit_id',visitIds).order('ordered_at',{ascending:false}).limit(300) : Promise.resolve({data:[] as any[]}),
    visitIds.length ? db.from('prescriptions').select('id,created_at,status,notes').eq('clinic_id',clinicId).in('visit_id',visitIds).order('created_at',{ascending:false}).limit(300) : Promise.resolve({data:[] as any[]}),
    db.from('admissions').select('id,admission_number,admission_reason,status,admitted_at,discharged_at,discharge_outcome').eq('clinic_id',clinicId).eq('patient_id',patientId).order('admitted_at',{ascending:false}).limit(100),
    db.from('appointments').select('id,scheduled_at,reason,status,created_at').eq('clinic_id',clinicId).eq('patient_id',patientId).order('scheduled_at',{ascending:false}).limit(200),
    visitIds.length ? db.from('external_referrals').select('id,specialty,specialist_name,facility_name,urgency,created_at').eq('clinic_id',clinicId).in('visit_id',visitIds).order('created_at',{ascending:false}).limit(200) : Promise.resolve({data:[] as any[]}),
    visitIds.length ? db.from('triage_assessments').select('id,chief_complaint,created_at').eq('clinic_id',clinicId).in('visit_id',visitIds).order('created_at',{ascending:false}).limit(300) : Promise.resolve({data:[] as any[]}),
  ])
  const doctorIds = [...new Set((consultations.data ?? []).map((c:any)=>c.doctor_id).filter(Boolean))]
  const {data: doctors} = doctorIds.length ? await db.from('staff').select('id,full_name').eq('clinic_id',clinicId).in('id',doctorIds) : {data:[] as any[]}
  const doctorNames = new Map((doctors ?? []).map((d:any)=>[d.id,d.full_name]))
  for (const c of consultations.data ?? []) events.push({id:`consultation-${c.id}`,date:c.started_at,category:'consultation',title:staff.preferredLanguage==='fr'?'Consultation médicale':'Medical consultation',summary:[c.diagnosis,c.treatment_plan,c.doctor_id ? `Doctor: ${doctorNames.get(c.doctor_id) ?? ''}` : null,c.signed_at?'Signed':'Unsigned'].filter(Boolean).join(' · '),href:`/visits/${c.visit_id}/consultation-note`})
  for (const v of vitals.data ?? []) events.push({id:`vitals-${v.id}`,date:v.recorded_at,category:'vitals',title:staff.preferredLanguage==='fr'?'Constantes':'Vitals recorded',summary:[v.systolic_bp!=null&&v.diastolic_bp!=null?`BP ${v.systolic_bp}/${v.diastolic_bp} mmHg`:null,v.pulse!=null?`HR ${v.pulse} bpm`:null,v.temperature!=null?`T ${v.temperature} °C`:null,v.spo2!=null?`SpO₂ ${v.spo2}%`:null,v.respiratory_rate!=null?`RR ${v.respiratory_rate}/min`:null,v.weight_kg!=null?`Weight ${v.weight_kg} kg`:null,v.height_cm!=null?`Height ${v.height_cm} cm`:null].filter(Boolean).join(' · ')})
  for (const t of triage.data ?? []) events.push({id:`triage-${t.id}`,date:t.created_at,category:'triage',title:staff.preferredLanguage==='fr'?'Évaluation de triage':'Triage assessment',summary:t.chief_complaint ?? ''})
  const orders = labs.data ?? []
  if (orders.length) {
    const {data: items} = await db.from('lab_order_items').select('id,lab_order_id,lab_test_catalog_id,lab_panel_id,external_test_name').eq('clinic_id',clinicId).in('lab_order_id',orders.map((o:any)=>o.id)).limit(1000)
    const itemIds = (items ?? []).map((i:any)=>i.id)
    const testIds = [...new Set((items ?? []).map((i:any)=>i.lab_test_catalog_id).filter(Boolean))]
    const panelIds = [...new Set((items ?? []).map((i:any)=>i.lab_panel_id).filter(Boolean))]
    const [results,tests,panels] = await Promise.all([
      itemIds.length ? db.from('lab_results').select('id,lab_order_item_id,numeric_value,qualitative_value,recorded_at,is_abnormal,is_critical,reference_range_low,reference_range_high').eq('clinic_id',clinicId).in('lab_order_item_id',itemIds).order('recorded_at',{ascending:false}).limit(1000) : Promise.resolve({data:[] as any[]}),
      testIds.length ? db.from('lab_test_catalog').select('id,name_en,name_fr,unit').eq('clinic_id',clinicId).in('id',testIds) : Promise.resolve({data:[] as any[]}),
      panelIds.length ? db.from('lab_panels').select('id,name_en,name_fr').eq('clinic_id',clinicId).in('id',panelIds) : Promise.resolve({data:[] as any[]}),
    ])
    const itemMap = new Map((items ?? []).map((i:any)=>[i.id,i]))
    const testMap = new Map((tests.data ?? []).map((t:any)=>[t.id,t]))
    const panelMap = new Map((panels.data ?? []).map((p:any)=>[p.id,p]))
    for (const o of orders) events.push({id:`lab-order-${o.id}`,date:o.ordered_at,category:'laboratory',title:staff.preferredLanguage==='fr'?'Demande de laboratoire':'Laboratory order',summary:(items ?? []).filter((i:any)=>i.lab_order_id===o.id).map((i:any)=>{const t:any=testMap.get(i.lab_test_catalog_id),p:any=panelMap.get(i.lab_panel_id);return t?.name_en||t?.name_fr||i.external_test_name||p?.name_en||p?.name_fr||'Laboratory test'}).join(', '),href:'/laboratory'})
    for (const r of results.data ?? []) {const i:any=itemMap.get(r.lab_order_item_id),t:any=i?testMap.get(i.lab_test_catalog_id):null,p:any=i?panelMap.get(i.lab_panel_id):null;const name=t?.name_en||t?.name_fr||i?.external_test_name||p?.name_en||p?.name_fr||'Laboratory result';events.push({id:`lab-result-${r.id}`,date:r.recorded_at,category:'result',title:name,summary:[r.numeric_value!=null?`${r.numeric_value}${t?.unit?' '+t.unit:''}`:r.qualitative_value??'Result recorded',r.reference_range_low!=null||r.reference_range_high!=null?`Reference ${r.reference_range_low??'—'}–${r.reference_range_high??'—'}`:null,r.is_critical?'CRITICAL':r.is_abnormal?'Abnormal':null].filter(Boolean).join(' · '),emphasis:r.is_critical?'critical':r.is_abnormal?'warning':undefined,href:'/clinical-results'})}
  }
  const imagingOrders = imaging.data ?? []
  for (const o of imagingOrders) events.push({id:`imaging-${o.id}`,date:o.ordered_at,category:'imaging',title:staff.preferredLanguage==='fr'?'Demande d’imagerie':'Imaging order',summary:[o.clinical_indication,o.status].filter(Boolean).join(' · '),href:'/imaging'})
  if (imagingOrders.length) {
    const {data: imagingItems} = await db.from('imaging_order_items').select('id,imaging_order_id,imaging_catalog_id,status,performed_at,report_text,reported_at').eq('clinic_id',clinicId).in('imaging_order_id',imagingOrders.map((o:any)=>o.id)).limit(500)
    const catalogIds = [...new Set((imagingItems ?? []).map((i:any)=>i.imaging_catalog_id).filter(Boolean))]
    const {data: catalog} = catalogIds.length ? await db.from('imaging_catalog').select('id,name_en,name_fr,modality').eq('clinic_id',clinicId).in('id',catalogIds) : {data:[] as any[]}
    const catalogById = new Map((catalog ?? []).map((c:any)=>[c.id,c]))
    for (const item of imagingItems ?? []) {
      const test:any = catalogById.get(item.imaging_catalog_id)
      events.push({id:`imaging-report-${item.id}`,date:item.reported_at ?? item.performed_at,category:'imaging',title:test?.name_en || test?.name_fr || (staff.preferredLanguage==='fr'?'Compte rendu d’imagerie':'Imaging report'),summary:[test?.modality,item.report_text,item.status].filter(Boolean).join(' · '),href:'/imaging'})
    }
  }
  for (const p of prescriptions.data ?? []) events.push({id:`prescription-${p.id}`,date:p.created_at,category:'medication',title:staff.preferredLanguage==='fr'?'Ordonnance':'Prescription',summary:[p.status,p.notes].filter(Boolean).join(' · ')})
  for (const a of admissions.data ?? []) {events.push({id:`admission-${a.id}`,date:a.admitted_at,category:'admission',title:staff.preferredLanguage==='fr'?'Admission':'Hospital admission',summary:[a.admission_number,a.admission_reason,a.status].filter(Boolean).join(' · '),href:`/admissions/${a.id}`});if(a.discharged_at)events.push({id:`discharge-${a.id}`,date:a.discharged_at,category:'admission',title:staff.preferredLanguage==='fr'?'Sortie':'Hospital discharge',summary:a.discharge_outcome??'',href:`/admissions/${a.id}`})}
  for (const a of appointments.data ?? []) events.push({id:`appointment-${a.id}`,date:a.scheduled_at??a.created_at,category:'appointment',title:staff.preferredLanguage==='fr'?'Rendez-vous':'Appointment',summary:[a.reason,a.status].filter(Boolean).join(' · ')})
  for (const r of referrals.data ?? []) events.push({id:`referral-${r.id}`,date:r.created_at,category:'referral',title:staff.preferredLanguage==='fr'?'Référence externe':'External referral',summary:[r.specialty,r.specialist_name,r.facility_name,r.urgency].filter(Boolean).join(' · ')})
  const valid = events.filter(e=>e.date&&!Number.isNaN(new Date(e.date).getTime())).sort((a,b)=>new Date(b.date).getTime()-new Date(a.date).getTime())
  return <PatientTimelineList events={valid} locale={staff.preferredLanguage==='fr'?'fr-FR':'en-GB'} lang={staff.preferredLanguage}/>
}
