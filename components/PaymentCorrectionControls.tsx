'use client'
import { useEffect, useMemo, useState } from 'react'
import { requestPaymentCorrectionAction, decidePaymentCorrectionAction, executePaymentCorrectionAction, getPatientAllocationCandidatesAction } from '@/lib/actions/finance'

type Correction = { id:string; correction_type:string; proposed_payload:Record<string,unknown>; reason:string; evidence_reference?:string|null; status:string; requested_at:string; requested_by:string; decision_note?:string|null; compensating_journal_entry_id?:string|null; corrected_journal_entry_id?:string|null }
type Account = { financial_account_id:string; name:string; account_kind:string }
type Patient = { id:string; full_name:string; patient_code:string }
type AllocationCandidate = { id:string; description:string; category:string; patient_balance_xaf:number; invoice_ids:string[] }
const field:React.CSSProperties={width:'100%',minWidth:0,padding:'8px',border:'1px solid var(--color-border)',borderRadius:'var(--radius-sm)',background:'var(--color-surface)',color:'var(--color-text-primary)',font:'inherit',fontSize:11}
const primary:React.CSSProperties={padding:'8px 10px',border:0,borderRadius:'var(--radius-sm)',background:'var(--color-accent)',color:'white',fontSize:11,cursor:'pointer',fontWeight:600}
const secondary:React.CSSProperties={...primary,background:'var(--color-surface)',color:'var(--color-text-primary)',border:'1px solid var(--color-border)'}
const types=[['wrong_patient','Wrong patient','Patient incorrect'],['incorrect_amount','Incorrect amount','Montant incorrect'],['wrong_method','Wrong payment method','Mauvais moyen de paiement'],['duplicate','Duplicate payment','Paiement en double']] as const

export default function PaymentCorrectionControls({paymentId,invoiceId,corrections,patients,accounts,lang,canRequest,canApprove}:{paymentId:string;invoiceId?:string|null;corrections:Correction[];patients:Patient[];accounts:Account[];lang:'fr'|'en';canRequest:boolean;canApprove:boolean}) {
 const fr=lang==='fr'
 const [type,setType]=useState<'wrong_patient'|'incorrect_amount'|'wrong_method'|'duplicate'>('wrong_patient')
 const [patientId,setPatientId]=useState(''),[patientSearch,setPatientSearch]=useState(''),[amount,setAmount]=useState(''),[method,setMethod]=useState('cash'),[accountId,setAccountId]=useState(''),[originalPaymentId,setOriginalPaymentId]=useState('')
 const filteredPatients=useMemo(()=>{const q=patientSearch.trim().toLocaleLowerCase();return patients.filter(p=>!q||`${p.full_name} ${p.patient_code}`.toLocaleLowerCase().includes(q))},[patients,patientSearch])
 const selectedPatient=patients.find(p=>p.id===patientId)
 useEffect(()=>{let active=true;setCandidates([]);setAllocationAmounts({});if(type!=='wrong_patient'||!patientId)return;setLoadingCandidates(true);getPatientAllocationCandidatesAction(patientId,invoiceId).then(r=>{if(!active)return;setCandidates(r.charges??[]);if(r.error)setMessage(r.error);}).finally(()=>{if(active)setLoadingCandidates(false)});return()=>{active=false}},[patientId,type,invoiceId])
 const allocatedTotal=Object.values(allocationAmounts).reduce((sum,v)=>sum+(v.trim()===''?0:Number(v)||0),0)
 const [reason,setReason]=useState(''),[evidence,setEvidence]=useState(''),[notes,setNotes]=useState<Record<string,string>>({})
 const [candidates,setCandidates]=useState<AllocationCandidate[]>([]),[allocationAmounts,setAllocationAmounts]=useState<Record<string,string>>({}),[loadingCandidates,setLoadingCandidates]=useState(false)
 const [busy,setBusy]=useState(false),[message,setMessage]=useState('')
 async function submit(){
  let payload:Record<string,unknown>={}
  if(type==='wrong_patient'){if(!patientId){setMessage(fr?'Sélectionnez le patient.':'Select the correct patient.');return}const allocations=candidates.filter(c=>allocationAmounts[c.id]?.trim()).map(c=>({service_charge_id:c.id,amount_xaf:Number(allocationAmounts[c.id])}));if(allocations.some(a=>!Number.isSafeInteger(a.amount_xaf)||a.amount_xaf<=0)||allocations.some(a=>a.amount_xaf>(candidates.find(c=>c.id===a.service_charge_id)?.patient_balance_xaf??0))){setMessage(fr?'Vérifiez les montants alloués.':'Check allocation amounts against each patient balance.');return}payload={patient_id:patientId,allocations}}
  if(type==='incorrect_amount'){const n=Number(amount);if(!Number.isSafeInteger(n)||n<=0){setMessage(fr?'Montant invalide.':'Enter a valid whole-XAF amount.');return}payload={total_amount_xaf:n}}
  if(type==='wrong_method'){if(!accountId){setMessage(fr?'Sélectionnez le compte.':'Select the financial account.');return}payload={method,financial_account_id:accountId}}
  if(type==='duplicate'){if(!originalPaymentId.trim()){setMessage(fr?'Indiquez le paiement original.':'Enter the genuine original payment ID.');return}payload={original_payment_id:originalPaymentId.trim()}}
  setBusy(true);setMessage('');const r=await requestPaymentCorrectionAction(paymentId,type,payload,reason,evidence,crypto.randomUUID());setBusy(false);setMessage(r.error??(fr?'Demande envoyée.':'Request submitted.'));if(r.success)window.location.reload()
 }
 async function decide(id:string,d:'approve'|'reject'){const note=notes[id]??'';if(note.trim().length<3){setMessage(fr?'Note obligatoire.':'Decision note required.');return}setBusy(true);const r=await decidePaymentCorrectionAction(id,d,note,crypto.randomUUID());setBusy(false);setMessage(r.error??'Decision saved.');if(r.success)window.location.reload()}
 async function execute(id:string){setBusy(true);const r=await executePaymentCorrectionAction(id,crypto.randomUUID());setBusy(false);setMessage(r.error??'Correction executed.');if(r.success)window.location.reload()}
 const statuses:Record<string,string>=fr?{requested:'En attente',approved:'Approuvée — exécution requise',rejected:'Refusée',applied:'Appliquée',blocked:'Bloquée'}:{requested:'Awaiting review',approved:'Approved — execution required',rejected:'Rejected',applied:'Applied',blocked:'Blocked'}
 return <section style={{borderTop:'1px solid var(--color-border)',marginTop:12,paddingTop:10}}>
  <h4 style={{margin:'0 0 8px',fontSize:12}}>{fr?'Corrections de paiement':'Payment corrections'}</h4>
  {canRequest&&<div style={{display:'grid',gap:7,padding:9,border:'1px solid var(--color-border)',borderRadius:'var(--radius-sm)'}}>
   <strong style={{fontSize:11}}>{fr?'Nouvelle demande':'New correction request'}</strong>
   <select value={type} onChange={e=>setType(e.target.value as typeof type)} style={field}>{types.map(t=><option key={t[0]} value={t[0]}>{fr?t[2]:t[1]}</option>)}</select>
   <p style={{margin:0,fontSize:10,color:'var(--color-text-secondary)'}}>
    {type==='incorrect_amount'
      ? (fr?'Disponible actuellement uniquement pour les paiements sans facture ni ventilation de charges. Les paiements ventilés sont bloqués pour éviter de fausser les soldes.':'Currently supported only for payments without an invoice or charge allocations. Allocated payments are blocked to protect balances.')
      : type==='wrong_method'
        ? (fr?'Une seule ligne de paiement est prise en charge actuellement. Les paiements fractionnés sont bloqués.':'Currently supports one tender split only. Split-tender payments are blocked.')
        : type==='wrong_patient'
          ? (fr?'Sélectionnez les frais admissibles et saisissez explicitement les montants à réaffecter.':'Select eligible charges and enter the amounts to reallocate explicitly.')
          : (fr?'Le paiement original doit être terminé, pour le même patient et le même montant.':'The genuine original must be completed and match the same patient and amount.')}
   </p>
   {type==='wrong_patient' && (
    <div style={{display:'grid',gap:5}}>
     <input
      type="search"
      value={patientSearch}
      onChange={e=>setPatientSearch(e.target.value)}
      placeholder={fr ? 'Rechercher par nom ou code patient…' : 'Search by patient name or patient code…'}
      aria-label={fr ? 'Rechercher un patient' : 'Search patients'}
      style={field}
     />
     <select
      value={patientId}
      onChange={e=>setPatientId(e.target.value)}
      style={field}
      aria-label={fr ? 'Patient correct' : 'Correct patient'}
     >
      <option value="">{fr ? 'Sélectionner le patient correct' : 'Select the correct patient'}</option>
      {selectedPatient && !filteredPatients.some(p=>p.id===selectedPatient.id) && (
       <option value={selectedPatient.id}>{selectedPatient.patient_code} · {selectedPatient.full_name}</option>
      )}
      {filteredPatients.map(p=>(
       <option key={p.id} value={p.id}>{p.patient_code} · {p.full_name}</option>
      ))}
     </select>
     <span style={{fontSize:10,color:'var(--color-text-secondary)'}}>
      {filteredPatients.length} {fr ? 'patient(s) correspondant(s)' : 'matching patient(s)'}
     </span>
     {selectedPatient && (
      <div style={{display:'grid',gap:6,border:'1px solid var(--color-border)',borderRadius:'var(--radius-sm)',padding:8}}>
       <strong style={{fontSize:11}}>{fr?'Réaffectation des frais':'Charge allocation schedule'}</strong>
       <span style={{fontSize:10,color:'var(--color-text-secondary)'}}>{invoiceId?(fr?'Facture liée : seules les charges de cette facture sont proposées.':'Invoice-linked: only charges on this invoice are shown.'):(fr?'Choisissez explicitement les frais et montants. Le solde non affecté reste un crédit patient.':'Select each charge and amount explicitly. Any unallocated remainder stays as patient credit.')}</span>
       {loadingCandidates?<span style={{fontSize:10}}>{fr?'Chargement des frais…':'Loading eligible charges…'}</span>:candidates.length===0?<span style={{fontSize:10,color:'var(--color-text-secondary)'}}>{fr?'Aucun frais patient admissible avec solde.':'No eligible patient charges with an outstanding balance.'}</span>:candidates.map(charge=><div key={charge.id} style={{display:'grid',gridTemplateColumns:'minmax(0,1fr) 120px',gap:8,alignItems:'center',padding:'5px 0',borderBottom:'1px solid var(--color-border-subtle)'}}>
        <div style={{minWidth:0}}><div style={{fontSize:11,fontWeight:600,overflowWrap:'anywhere'}}>{charge.description}</div><div style={{fontSize:10,color:'var(--color-text-secondary)'}}>{charge.category} · {charge.patient_balance_xaf.toLocaleString()} XAF {charge.invoice_ids.length?'· '+(fr?'Facturé':'Invoiced'):''}</div></div>
        <input type="number" min="0" max={charge.patient_balance_xaf} step="1" value={allocationAmounts[charge.id]??''} onChange={e=>setAllocationAmounts(v=>({...v,[charge.id]:e.target.value}))} placeholder={fr?'Montant XAF':'Amount XAF'} aria-label={(fr?'Montant pour ':'Amount for ')+charge.description} style={field}/>
       </div>)}
       <div style={{fontSize:10,color:'var(--color-text-secondary)'}}>{fr?'Total affecté':'Total allocated'}: {allocatedTotal.toLocaleString()} XAF · {fr?'Le solde restant sera conservé comme crédit non affecté.':'The remaining payment amount will remain unapplied credit.'}</div>
      </div>
     )}
     {selectedPatient && (
      <span style={{fontSize:10,color:'var(--color-text-secondary)'}}>
       {fr ? 'Patient sélectionné' : 'Selected patient'}: {selectedPatient.patient_code} · {selectedPatient.full_name}
      </span>
     )}
    </div>
   )}
   {type==='incorrect_amount'&&<input type="number" min="1" step="1" value={amount} onChange={e=>setAmount(e.target.value)} placeholder={fr?'Montant correct (FCFA)':'Correct amount (XAF)'} style={field}/>}
   {type==='wrong_method'&&<><select value={method} onChange={e=>setMethod(e.target.value)} style={field}><option value="cash">Cash</option><option value="momo">MTN MoMo</option><option value="orange_money">Orange Money</option></select><select value={accountId} onChange={e=>setAccountId(e.target.value)} style={field}><option value="">{fr?'Compte financier':'Financial account'}</option>{accounts.map(a=><option key={a.financial_account_id} value={a.financial_account_id}>{a.name} · {a.account_kind}</option>)}</select></>}
   {type==='duplicate'&&<input value={originalPaymentId} onChange={e=>setOriginalPaymentId(e.target.value)} placeholder={fr?'ID du paiement original à conserver':'Genuine original payment ID'} style={field}/>}
   <textarea rows={2} value={reason} onChange={e=>setReason(e.target.value)} placeholder={fr?'Motif (10 caractères minimum)':'Reason (at least 10 characters)'} style={field}/>
   <input value={evidence} onChange={e=>setEvidence(e.target.value)} placeholder={fr?'Référence de preuve (facultatif)':'Evidence reference (optional)'} style={field}/>
   <button disabled={busy||reason.trim().length<10} onClick={submit} style={primary}>{fr?'Soumettre pour approbation':'Submit for approval'}</button>
  </div>}
  {corrections.map(c=><div key={c.id} style={{border:'1px solid var(--color-border)',borderRadius:'var(--radius-sm)',padding:9,marginTop:8}}>
   <div style={{display:'flex',justifyContent:'space-between',gap:8}}><strong style={{fontSize:11}}>{types.find(t=>t[0]===c.correction_type)?.[fr?2:1]??c.correction_type}</strong><span style={{fontSize:10,color:'var(--color-text-secondary)'}}>{statuses[c.status]??c.status}</span></div>
   <p style={{fontSize:11,margin:'5px 0'}}>{c.reason}</p>{c.evidence_reference&&<p style={{fontSize:10,margin:'3px 0'}}>{fr?'Preuve':'Evidence'}: {c.evidence_reference}</p>}
   {c.decision_note&&<p style={{fontSize:10,margin:'3px 0'}}>{fr?'Décision':'Decision'}: {c.decision_note}</p>}
   {c.status==='requested'&&canApprove&&<div style={{display:'grid',gap:6,marginTop:8}}><input value={notes[c.id]??''} onChange={e=>setNotes(v=>({...v,[c.id]:e.target.value}))} placeholder={fr?'Note obligatoire':'Required decision note'} style={field}/><div style={{display:'flex',gap:6}}><button disabled={busy} onClick={()=>decide(c.id,'approve')} style={primary}>{fr?'Approuver':'Approve'}</button><button disabled={busy} onClick={()=>decide(c.id,'reject')} style={secondary}>{fr?'Refuser':'Reject'}</button></div></div>}
   {c.status==='approved'&&canApprove&&<button disabled={busy} onClick={()=>execute(c.id)} style={{...primary,marginTop:8}}>{fr?'Exécuter':'Execute correction'}</button>}
   {c.compensating_journal_entry_id&&<p style={{fontSize:10,overflowWrap:'anywhere'}}>Compensating JE: {c.compensating_journal_entry_id}</p>}
   {c.corrected_journal_entry_id&&<p style={{fontSize:10,overflowWrap:'anywhere'}}>Replacement JE: {c.corrected_journal_entry_id}</p>}
  </div>)}
  {message&&<p role="status" style={{fontSize:11,color:'var(--color-text-secondary)'}}>{message}</p>}
 </section>
}
