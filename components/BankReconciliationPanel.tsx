'use client'
import { useRef, useState, type ChangeEvent } from 'react'
import { useRouter } from 'next/navigation'
import { approveBankStatementAction, classifyBankChargeAction, importBankStatementAction, matchBankStatementLineAction } from '@/lib/actions/finance'

type Account={financial_account_id:string;name:string;account_kind:string}
type Statement={id:string;financial_account_id:string;statement_number:string;period_start:string;period_end:string;opening_balance_xaf:number;closing_balance_xaf:number;ledger_closing_balance_xaf:number|null;reconciliation_difference_xaf:number|null;approval_note:string|null;status:string;line_count:number}
type Line={id:string;statement_id:string;line_number:number;transaction_date:string;description:string;bank_reference:string|null;amount_xaf:number;status:string;match_note:string|null}
type Candidate={id:string;transaction_date:string;description:string;amount_xaf:number;financial_account_id:string}

function csvRows(text:string){
 const out:string[][]=[];let row:string[]=[],cell='',quoted=false
 for(let i=0;i<text.length;i++){const c=text[i]
  if(c==='"'&&quoted&&text[i+1]==='"'){cell+='"';i++}
  else if(c==='"')quoted=!quoted
  else if(c===','&&!quoted){row.push(cell.trim());cell=''}
  else if((c==='\n'||c==='\r')&&!quoted){if(c==='\r'&&text[i+1]==='\n')i++;row.push(cell.trim());if(row.some(x=>x))out.push(row);row=[];cell=''}
  else cell+=c
 }
 row.push(cell.trim());if(row.some(x=>x))out.push(row);return out
}
function isoDate(v:string){if(/^\d{4}-\d{2}-\d{2}$/.test(v))return v;const m=v.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/);return m?m[3]+'-'+m[2].padStart(2,'0')+'-'+m[1].padStart(2,'0'):''}

export default function BankReconciliationPanel({accounts,statements,lines,candidates,lang='fr',canApprove=false}:{accounts:Account[];statements:Statement[];lines:Line[];candidates:Candidate[];lang?:'fr'|'en';canApprove?:boolean}){
 const fr=lang==='fr',router=useRouter(),fileRef=useRef<HTMLInputElement>(null)
 const [file,setFile]=useState<File|null>(null),[rows,setRows]=useState<Array<{transaction_date:string;description:string;bank_reference:string|null;amount_xaf:number}>>([])
 const [accountId,setAccountId]=useState(accounts.find(a=>a.account_kind==='bank')?.financial_account_id??'')
 const [number,setNumber]=useState(''),[start,setStart]=useState(''),[end,setEnd]=useState(''),[opening,setOpening]=useState(''),[closing,setClosing]=useState('')
 const [busy,setBusy]=useState(false),[error,setError]=useState(''),[working,setWorking]=useState<string|null>(null)
 const [notes,setNotes]=useState<Record<string,string>>({}),[selected,setSelected]=useState<Record<string,string>>({})
 const money=(n:number)=>Number(n).toLocaleString(fr?'fr-FR':'en-US')+' FCFA'
 const input={width:'100%',boxSizing:'border-box' as const,padding:'8px 10px',border:'1px solid var(--color-border)',borderRadius:'var(--radius-sm)',background:'var(--color-bg)',color:'var(--color-text-primary)',font:'inherit',fontSize:12}
 const button={padding:'7px 10px',border:'1px solid var(--color-border)',borderRadius:'var(--radius-sm)',background:'var(--color-surface)',color:'var(--color-text-primary)',cursor:'pointer',fontSize:11}
 async function readFile(f:File|null){
  setError('');setFile(f);setRows([]);if(!f)return
  if(f.size>700*1024){setError('CSV exceeds 700 KB. Split the statement into smaller date ranges.');return}
  const data=csvRows(await f.text());if(data.length<2){setError('CSV has no transaction rows.');return}
  const h=data[0].map(x=>x.toLowerCase().replace(/[ _-]/g,''))
  const idx=(names:string[])=>h.findIndex(x=>names.includes(x))
  const di=idx(['date','transactiondate','valuedate']),ti=idx(['description','details','narration','transactiondetails']),ri=idx(['reference','ref','transactionreference']),ai=idx(['amount','amountxaf','amountfcfa','montant']),de=idx(['debit','debitxaf','withdrawal']),cr=idx(['credit','creditxaf','deposit'])
  if(di<0||ti<0||(ai<0&&de<0&&cr<0)){setError('Required CSV columns: date, description and amount (or debit/credit).');return}
  const parsed=[]
  for(const r of data.slice(1)){const date=isoDate(r[di]??''),description=(r[ti]??'').trim(),amount=ai>=0?Number((r[ai]??'').replace(/[ ,]/g,'')):Number((r[cr]??'0').replace(/[ ,]/g,''))-Number((r[de]??'0').replace(/[ ,]/g,''))
   if(!date||!description||!Number.isSafeInteger(amount)||amount===0){setError('A CSV row has an invalid date, description or amount.');return}
   parsed.push({transaction_date:date,description,bank_reference:ri>=0?(r[ri]||null):null,amount_xaf:amount})
  }setRows(parsed)
 }
 async function submit(){
  setError('');if(!file||!accountId||!number.trim()||!start||!end||opening===''||closing===''||!rows.length){setError('Complete the statement details and select a CSV file.');return}
  setBusy(true)
  try{const digest=await crypto.subtle.digest('SHA-256',await file.arrayBuffer()),hash=Array.from(new Uint8Array(digest)).map(b=>b.toString(16).padStart(2,'0')).join('')
   const res=await importBankStatementAction({financialAccountId:accountId,statementNumber:number,periodStart:start,periodEnd:end,openingBalance:Number(opening),closingBalance:Number(closing),fileName:file.name,sourceHash:hash,lines:rows})
   if(res&&'error'in res&&res.error)setError(res.error);else{setFile(null);setRows([]);setNumber('');setStart('');setEnd('');setOpening('');setClosing('');if(fileRef.current)fileRef.current.value='';router.refresh()}
  }finally{setBusy(false)}
 }
 async function act(id:string,fn:()=>Promise<any>){setWorking(id);setError('');try{const r=await fn();if(r?.error)setError(r.error);else router.refresh()}finally{setWorking(null)}}
 return <section style={{display:'flex',flexDirection:'column',gap:12}}>
  <div><h3 style={{margin:'0 0 4px',fontSize:14}}>{fr?'Rapprochement bancaire':'Bank statement reconciliation'}</h3><p style={{margin:0,fontSize:11,color:'var(--color-text-secondary)'}}>{fr?'Importez le relevé, rapprochez les opérations et soumettez à validation.':'Import the statement, match transactions and submit for approval.'}</p></div>
  <div style={{padding:12,border:'1px solid var(--color-border)',borderRadius:'var(--radius-md)',background:'var(--color-surface)',display:'flex',flexDirection:'column',gap:9}}>
   <strong style={{fontSize:12}}>{fr?'Importer un relevé CSV':'Import CSV statement'}</strong>
   <p style={{margin:0,fontSize:10,color:'var(--color-text-secondary)'}}>CSV UTF-8: date, description, reference (optional), amount. Credits positive; debits negative. Alternatively use debit and credit columns.</p>
   <div style={{display:'grid',gridTemplateColumns:'repeat(auto-fit,minmax(160px,1fr))',gap:8}}>
    <label style={{fontSize:10}}>Bank account<select value={accountId} onChange={e=>setAccountId(e.target.value)} style={input}>{accounts.filter(a=>a.account_kind==='bank').map(a=><option key={a.financial_account_id} value={a.financial_account_id}>{a.name}</option>)}</select></label>
    <label style={{fontSize:10}}>Statement number<input value={number} onChange={e=>setNumber(e.target.value)} style={input}/></label>
    <label style={{fontSize:10}}>Period start<input type="date" value={start} onChange={e=>setStart(e.target.value)} style={input}/></label>
    <label style={{fontSize:10}}>Period end<input type="date" value={end} onChange={e=>setEnd(e.target.value)} style={input}/></label>
    <label style={{fontSize:10}}>Opening balance<input type="number" min="0" step="1" value={opening} onChange={e=>setOpening(e.target.value)} style={input}/></label>
    <label style={{fontSize:10}}>Closing balance<input type="number" min="0" step="1" value={closing} onChange={e=>setClosing(e.target.value)} style={input}/></label>
   </div>
   <input ref={fileRef} type="file" accept=".csv,text/csv" onChange={(e:ChangeEvent<HTMLInputElement>)=>readFile(e.target.files?.[0]??null)} style={{fontSize:11}}/>
   {file&&<p style={{margin:0,fontSize:10}}>{file.name} · {rows.length} rows · net {money(rows.reduce((s,r)=>s+r.amount_xaf,0))}</p>}
   {error&&<p role="alert" style={{margin:0,color:'var(--color-critical-text)',fontSize:11}}>{error}</p>}
   <button type="button" disabled={busy||!rows.length} onClick={submit} style={{...button,alignSelf:'flex-end',background:'var(--color-accent)',color:'var(--color-accent-text-on)',opacity:(busy||!rows.length)?0.55:1}}>{busy?'Importing…':'Import and auto-match'}</button>
  </div>
  <strong style={{fontSize:12}}>{fr?'Relevés importés':'Imported statements'}</strong>
  {statements.length===0?<p style={{fontSize:11,color:'var(--color-text-secondary)'}}>No statements imported yet.</p>:statements.map(s=>{
   const ls=lines.filter(l=>l.statement_id===s.id),unmatched=ls.filter(l=>l.status==='unmatched'),matched=ls.filter(l=>l.status==='matched').length,fees=ls.filter(l=>l.status==='bank_charge').length
   return <div key={s.id} style={{padding:11,border:'1px solid var(--color-border)',borderRadius:'var(--radius-md)',background:'var(--color-surface)',display:'flex',flexDirection:'column',gap:8}}>
    <div style={{display:'flex',justifyContent:'space-between',gap:8}}><div><strong style={{fontSize:12}}>{s.statement_number}</strong><div style={{fontSize:10,color:'var(--color-text-secondary)'}}>{s.period_start} → {s.period_end} · {s.line_count} lines</div></div><strong style={{fontSize:10,color:s.status==='approved'?'var(--color-success-text)':'var(--color-warning-text)'}}>{s.status.toUpperCase()}</strong></div>
    <div style={{fontSize:10,display:'flex',gap:12,flexWrap:'wrap'}}>Opening {money(Number(s.opening_balance_xaf))} · Closing {money(Number(s.closing_balance_xaf))} · {matched} matched · {unmatched.length} unmatched · {fees} fees</div>\n    {s.status==='approved'&&<div style={{fontSize:10,color:Number(s.reconciliation_difference_xaf??0)===0?'var(--color-success-text)':'var(--color-warning-text)'}}>Book balance {money(Number(s.ledger_closing_balance_xaf??0))} · Difference {money(Number(s.reconciliation_difference_xaf??0))}{s.approval_note?' · '+s.approval_note:''}</div>}
    {ls.map(l=><div key={l.id} style={{borderTop:'1px solid var(--color-border-subtle)',paddingTop:7,display:'grid',gridTemplateColumns:'minmax(0,1fr) auto',gap:8,fontSize:10}}>
     <div><strong>{l.transaction_date} · {l.description}</strong><div style={{color:'var(--color-text-secondary)'}}>{l.bank_reference??'—'} · {l.status.toUpperCase()} {l.match_note??''}</div>
      {l.status==='unmatched'&&s.status==='review'&&<div style={{display:'grid',gridTemplateColumns:'minmax(130px,1fr) minmax(120px,1fr) auto',gap:5,marginTop:6}}>
       <select value={selected[l.id]??''} onChange={e=>setSelected(v=>({...v,[l.id]:e.target.value}))} style={input}><option value="">Select ledger item</option>{candidates.filter(c=>c.financial_account_id===s.financial_account_id&&Number(c.amount_xaf)===Number(l.amount_xaf)&&Math.abs(new Date(c.transaction_date).getTime()-new Date(l.transaction_date).getTime())<=7*86400000).map(c=><option key={c.id} value={c.id}>{c.transaction_date} · {c.description} · {money(c.amount_xaf)}</option>)}</select>
       <input value={notes[l.id]??''} onChange={e=>setNotes(v=>({...v,[l.id]:e.target.value}))} placeholder="Matching note (optional)" style={input}/>
       <button type="button" disabled={!selected[l.id]||working===l.id} onClick={()=>act(l.id,()=>matchBankStatementLineAction(l.id,selected[l.id],notes[l.id]??''))} style={button}>Match</button>
      </div>}
      {l.status==='unmatched'&&s.status==='review'&&canApprove&&l.amount_xaf<0&&<div style={{display:'flex',gap:5,marginTop:6}}><input value={notes['fee-'+l.id]??''} onChange={e=>setNotes(v=>({...v,['fee-'+l.id]:e.target.value}))} placeholder="Explain bank fee" style={input}/><button type="button" disabled={working===l.id} onClick={()=>act(l.id,()=>classifyBankChargeAction(l.id,notes['fee-'+l.id]??''))} style={button}>Classify bank fee</button></div>}
     </div><strong style={{fontFamily:'var(--font-mono)',whiteSpace:'nowrap'}}>{money(Number(l.amount_xaf))}</strong>
    </div>)}
    {s.status==='review'&&canApprove&&<><input value={notes[s.id]??''} onChange={e=>setNotes(v=>({...v,[s.id]:e.target.value}))} placeholder="Approval note (required if balances differ)" style={input}/><button type="button" disabled={working===s.id||unmatched.length>0} onClick={()=>act(s.id,()=>approveBankStatementAction(s.id,notes[s.id]??''))} style={{...button,alignSelf:'flex-end',opacity:unmatched.length>0?0.5:1}}>Approve reconciliation</button></>}
   </div>
  })}
 </section>
}
