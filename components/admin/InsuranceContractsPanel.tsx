'use client'

import { useMemo, useState } from 'react'
import { useRouter } from 'next/navigation'
import {
  activateInsuranceContractAction, endInsuranceRuleAction, saveInsuranceContractAction,
  saveInsurancePlanAction, saveInsuranceRuleAction, setInsuranceContractStatusAction,
  setInsurancePlanStatusAction,
} from '@/lib/actions/insuranceContracts'

type Insurer = { id: string; name: string }
type Contract = { id: string; insurer_id: string; contract_code: string; name: string; status: string; effective_from: string; effective_to: string | null; default_coverage_percentage: number | null; contract_reference: string | null; notes: string | null }
type Plan = { id: string; contract_id: string; plan_code: string; name: string; status: string; default_coverage_percentage: number | null; deductible_per_visit_xaf: number; annual_benefit_limit_xaf: number | null; per_visit_limit_xaf: number | null; default_copay_percentage: number; default_copay_fixed_xaf: number; requires_member_card: boolean }
type Rule = { id: string; contract_id: string; plan_id: string | null; service_category: string; service_code: string | null; rule_name: string; priority: number; is_excluded: boolean; coverage_percentage: number | null; copay_percentage: number; copay_fixed_xaf: number; deductible_xaf: number; per_visit_limit_xaf: number | null; annual_limit_xaf: number | null; preauthorization_required: boolean; effective_from: string; effective_to: string | null; notes: string | null }

const categories = [
  ['consultation', 'Consultation'],
  ['pharmacy', 'Pharmacy'],
  ['lab', 'Laboratory'],
  ['admission', 'Admission / ward'],
  ['procedure', 'Procedure / imaging'],
  ['other', 'Other'],
]
const input: React.CSSProperties = { width: '100%', minWidth: 0, padding: '8px 10px', border: '1px solid var(--color-border)', borderRadius: 'var(--radius-sm)', fontSize: 12, background: 'var(--color-bg)', color: 'var(--color-text-primary)' }
const button: React.CSSProperties = { padding: '7px 11px', border: '1px solid var(--color-border)', borderRadius: 'var(--radius-sm)', background: 'var(--color-surface)', color: 'var(--color-text-primary)', fontSize: 11, cursor: 'pointer' }
const primary: React.CSSProperties = { ...button, border: 'none', background: 'var(--color-accent)', color: 'var(--color-accent-text-on)' }
const panel: React.CSSProperties = { border: '1px solid var(--color-border)', borderRadius: 'var(--radius-md)', padding: 14, background: 'var(--color-surface)', marginBottom: 12 }
const label: React.CSSProperties = { display: 'block', fontSize: 11, color: 'var(--color-text-secondary)', marginBottom: 4 }

function dateToday() { return new Date().toISOString().slice(0, 10) }
function money(value: number | null) { return value == null ? 'No limit' : Number(value).toLocaleString('en-US') + ' XAF' }

export default function InsuranceContractsPanel({ insurers, contracts, plans, rules, lang }: {
  insurers: Insurer[]; contracts: Contract[]; plans: Plan[]; rules: Rule[]; lang: 'fr' | 'en'
}) {
  const router = useRouter()
  const fr = lang === 'fr'
  const [selectedId, setSelectedId] = useState(contracts[0]?.id ?? '')
  const [showContractForm, setShowContractForm] = useState(false)
  const [editingContract, setEditingContract] = useState<Contract | null>(null)
  const [showPlanForm, setShowPlanForm] = useState(false)
  const [editingPlan, setEditingPlan] = useState<Plan | null>(null)
  const [showRuleForm, setShowRuleForm] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [pending, setPending] = useState(false)
  const [endDates, setEndDates] = useState<Record<string, string>>({})

  const selected = contracts.find(c => c.id === selectedId) ?? contracts[0] ?? null
  const contractPlans = useMemo(() => plans.filter(p => p.contract_id === selected?.id), [plans, selected?.id])
  const contractRules = useMemo(() => rules.filter(r => r.contract_id === selected?.id), [rules, selected?.id])
  const insurerNames = new Map(insurers.map(i => [i.id, i.name]))

  async function run(action: () => Promise<{ success?: boolean; error?: string }>) {
    setError(null); setPending(true)
    const result = await action()
    if (result.error) setError(result.error)
    else { setShowContractForm(false); setEditingContract(null); setShowPlanForm(false); setShowRuleForm(false); router.refresh() }
    setPending(false)
  }

  function ContractForm({ value }: { value?: Contract | null }) {
    return <form action={fd => run(() => saveInsuranceContractAction(fd))} style={{ ...panel, borderColor: 'var(--color-accent)' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 12 }}>
        <strong style={{ fontSize: 13 }}>{value ? (fr ? 'Modifier le contrat brouillon' : 'Edit draft contract') : (fr ? 'Nouveau contrat assureur' : 'New insurer contract')}</strong>
        <button type="button" style={button} onClick={() => { setShowContractForm(false); setEditingContract(null) }}>{fr ? 'Fermer' : 'Close'}</button>
      </div>
      {value && <input type="hidden" name="id" value={value.id} />}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(180px,1fr))', gap: 9 }}>
        <label><span style={label}>{fr ? 'Assureur' : 'Insurer'} *</span><select name="insurer_id" required defaultValue={value?.insurer_id ?? ''} style={input}><option value="" disabled>{fr ? 'Choisir' : 'Select'}</option>{insurers.map(i => <option key={i.id} value={i.id}>{i.name}</option>)}</select></label>
        <label><span style={label}>{fr ? 'Code contrat' : 'Contract code'} *</span><input name="contract_code" required defaultValue={value?.contract_code ?? ''} style={input} placeholder="e.g. ACME-2027" /></label>
        <label><span style={label}>{fr ? 'Nom du contrat' : 'Contract name'} *</span><input name="name" required defaultValue={value?.name ?? ''} style={input} /></label>
        <label><span style={label}>{fr ? 'Couverture par défaut (%)' : 'Default coverage (%)'}</span><input name="default_coverage_percentage" type="number" min="0" max="100" step="0.01" defaultValue={value?.default_coverage_percentage ?? ''} style={input} placeholder="e.g. 80" /></label>
        <label><span style={label}>{fr ? 'Début de validité' : 'Effective from'} *</span><input name="effective_from" type="date" required defaultValue={value?.effective_from ?? dateToday()} style={input} /></label>
        <label><span style={label}>{fr ? 'Fin de validité' : 'Effective to'}</span><input name="effective_to" type="date" defaultValue={value?.effective_to ?? ''} style={input} /></label>
        <label><span style={label}>{fr ? 'Référence signée' : 'Signed contract reference'}</span><input name="contract_reference" defaultValue={value?.contract_reference ?? ''} style={input} /></label>
      </div>
      <label style={{ display: 'block', marginTop: 9 }}><span style={label}>{fr ? 'Notes internes' : 'Internal notes'}</span><textarea name="notes" defaultValue={value?.notes ?? ''} rows={2} style={input} /></label>
      <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 10 }}><button disabled={pending} type="submit" style={primary}>{pending ? '…' : (fr ? 'Enregistrer le brouillon' : 'Save draft')}</button></div>
    </form>
  }

  function PlanForm({ value }: { value?: Plan | null }) {
    return <form action={fd => run(() => saveInsurancePlanAction(selected!.id, value?.id ?? null, fd))} style={{ ...panel, marginTop: 10 }}>
      <strong style={{ fontSize: 12 }}>{value ? (fr ? 'Modifier le plan' : 'Edit plan') : (fr ? 'Ajouter un plan' : 'Add a plan')}</strong>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(145px,1fr))', gap: 8, marginTop: 10 }}>
        <label><span style={label}>Plan code *</span><input name="plan_code" required style={input} defaultValue={value?.plan_code ?? ''} placeholder="STANDARD" /></label>
        <label><span style={label}>{fr ? 'Nom du plan' : 'Plan name'} *</span><input name="name" required style={input} defaultValue={value?.name ?? ''} /></label>
        <label><span style={label}>{fr ? 'Couverture par défaut (%)' : 'Default coverage (%)'}</span><input name="default_coverage_percentage" type="number" min="0" max="100" step="0.01" defaultValue={value?.default_coverage_percentage ?? ''} style={input} /></label>
        <label><span style={label}>{fr ? 'Franchise / visite (XAF)' : 'Deductible / visit (XAF)'}</span><input name="deductible_per_visit_xaf" type="number" min="0" step="1" defaultValue={value?.deductible_per_visit_xaf ?? 0} style={input} /></label>
        <label><span style={label}>{fr ? 'Plafond annuel (XAF)' : 'Annual limit (XAF)'}</span><input name="annual_benefit_limit_xaf" type="number" min="0" step="1" defaultValue={value?.annual_benefit_limit_xaf ?? ''} style={input} /></label>
        <label><span style={label}>{fr ? 'Plafond par visite (XAF)' : 'Per-visit limit (XAF)'}</span><input name="per_visit_limit_xaf" type="number" min="0" step="1" defaultValue={value?.per_visit_limit_xaf ?? ''} style={input} /></label>
        <label><span style={label}>{fr ? 'Ticket modérateur (%)' : 'Co-pay (%)'}</span><input name="default_copay_percentage" type="number" min="0" max="100" step="0.01" defaultValue={value?.default_copay_percentage ?? 0} style={input} /></label>
        <label><span style={label}>{fr ? 'Ticket fixe (XAF)' : 'Fixed co-pay (XAF)'}</span><input name="default_copay_fixed_xaf" type="number" min="0" step="1" defaultValue={value?.default_copay_fixed_xaf ?? 0} style={input} /></label>
      </div>
      <label style={{ display: 'flex', alignItems: 'center', gap: 7, fontSize: 11, marginTop: 9 }}><input type="checkbox" name="requires_member_card" defaultChecked={value?.requires_member_card ?? false} />{fr ? 'Carte de membre obligatoire' : 'Member card required'}</label>
      <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 7, marginTop: 10 }}><button type="button" style={button} onClick={() => { setShowPlanForm(false); setEditingPlan(null) }}>{fr ? 'Annuler' : 'Cancel'}</button><button disabled={pending} type="submit" style={primary}>{value ? (fr ? 'Enregistrer' : 'Save changes') : (fr ? 'Ajouter le plan' : 'Add plan')}</button></div>
    </form>
  }

  function RuleForm() {
    return <form action={fd => run(() => saveInsuranceRuleAction(selected!.id, fd))} style={{ ...panel, marginTop: 10 }}>
      <strong style={{ fontSize: 12 }}>{fr ? 'Ajouter une règle de couverture' : 'Add a coverage rule'}</strong>
      <p style={{ fontSize: 11, color: 'var(--color-text-secondary)', margin: '5px 0 10px' }}>{fr ? 'Une règle peut s’appliquer à tout le contrat, à un plan, à une catégorie ou à un code de service précis.' : 'A rule can apply to the whole contract, a specific plan, a service category or an exact service code.'}</p>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(150px,1fr))', gap: 8 }}>
        <label><span style={label}>{fr ? 'Nom de la règle' : 'Rule name'} *</span><input name="rule_name" required style={input} placeholder="e.g. ECG coverage" /></label>
        <label><span style={label}>{fr ? 'Plan' : 'Plan'}</span><select name="plan_id" style={input} defaultValue=""><option value="">{fr ? 'Tous les plans' : 'All plans'}</option>{contractPlans.map(p => <option key={p.id} value={p.id}>{p.plan_code} — {p.name}</option>)}</select></label>
        <label><span style={label}>{fr ? 'Catégorie de service' : 'Service category'} *</span><select name="service_category" required style={input}>{categories.map(([v,l]) => <option key={v} value={v}>{l}</option>)}</select></label>
        <label><span style={label}>{fr ? 'Code exact du service (optionnel)' : 'Exact service code (optional)'}</span><input name="service_code" style={input} placeholder="e.g. ECG_12_LEAD" /></label>
        <label><span style={label}>{fr ? 'Priorité (plus petit = prioritaire)' : 'Priority (lower = earlier)'}</span><input name="priority" type="number" min="1" step="1" defaultValue="100" style={input} /></label>
        <label><span style={label}>{fr ? 'Couverture (%)' : 'Coverage (%)'}</span><input name="coverage_percentage" type="number" min="0" max="100" step="0.01" style={input} /></label>
        <label><span style={label}>{fr ? 'Ticket modérateur (%)' : 'Co-pay (%)'}</span><input name="copay_percentage" type="number" min="0" max="100" step="0.01" placeholder={fr ? "Hériter du plan" : "Inherit from plan"} style={input} /></label>
        <label><span style={label}>{fr ? 'Ticket fixe (XAF)' : 'Fixed co-pay (XAF)'}</span><input name="copay_fixed_xaf" type="number" min="0" step="1" placeholder={fr ? "Hériter du plan" : "Inherit from plan"} style={input} /></label>
        <label><span style={label}>{fr ? 'Franchise (XAF)' : 'Deductible (XAF)'}</span><input name="deductible_xaf" type="number" min="0" step="1" placeholder={fr ? "Hériter du plan" : "Inherit from plan"} style={input} /></label>
        <label><span style={label}>{fr ? 'Plafond / visite (XAF)' : 'Per-visit limit (XAF)'}</span><input name="per_visit_limit_xaf" type="number" min="0" step="1" style={input} /></label>
        <label><span style={label}>{fr ? 'Plafond annuel (XAF)' : 'Annual limit (XAF)'}</span><input name="annual_limit_xaf" type="number" min="0" step="1" style={input} /></label>
        <label><span style={label}>{fr ? 'Début de validité' : 'Effective from'} *</span><input name="effective_from" type="date" required defaultValue={selected!.effective_from} style={input} /></label>
        <label><span style={label}>{fr ? 'Fin de validité' : 'Effective to'}</span><input name="effective_to" type="date" style={input} /></label>
      </div>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 16, marginTop: 10, fontSize: 11 }}>
        <label style={{ display: 'flex', alignItems: 'center', gap: 6 }}><input type="checkbox" name="is_excluded" />{fr ? 'Service exclu' : 'Exclude service'}</label>
        <label style={{ display: 'flex', alignItems: 'center', gap: 6 }}><input type="checkbox" name="preauthorization_required" />{fr ? 'Préautorisation requise' : 'Pre-authorisation required'}</label>
      </div>
      <label style={{ display: 'block', marginTop: 8 }}><span style={label}>{fr ? 'Notes / justificatif' : 'Notes / rationale'}</span><textarea name="notes" rows={2} style={input} /></label>
      <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 7, marginTop: 10 }}><button type="button" style={button} onClick={() => setShowRuleForm(false)}>{fr ? 'Annuler' : 'Cancel'}</button><button disabled={pending} type="submit" style={primary}>{fr ? 'Ajouter la règle' : 'Add rule'}</button></div>
    </form>
  }

  return <div>
    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, marginBottom: 12, flexWrap: 'wrap' }}>
      <div><h2 style={{ fontSize: 16, margin: 0 }}>{fr ? 'Contrats d’assurance' : 'Insurance contracts'}</h2><p style={{ fontSize: 12, color: 'var(--color-text-secondary)', margin: '4px 0 0' }}>{fr ? 'Gérez les accords, les plans et les règles de couverture.' : 'Manage insurer agreements, benefit plans and service coverage rules.'}</p></div>
      <button style={primary} onClick={() => { setEditingContract(null); setShowContractForm(true) }}>+ {fr ? 'Nouveau contrat' : 'New contract'}</button>
    </div>
    {error && <div style={{ padding: 10, marginBottom: 10, borderRadius: 8, background: 'var(--color-critical-bg)', color: 'var(--color-critical-text)', fontSize: 12 }}>{error}</div>}
    {showContractForm && <ContractForm />}
    {editingContract && <ContractForm value={editingContract} />}
    {contracts.length === 0 ? <div style={{ ...panel, textAlign: 'center', color: 'var(--color-text-secondary)', fontSize: 12 }}>{fr ? 'Aucun contrat. Créez un brouillon pour commencer.' : 'No contracts yet. Create a draft to get started.'}</div> : <>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(220px,1fr))', gap: 8, marginBottom: 12 }}>
        {contracts.map(c => <button key={c.id} onClick={() => { setSelectedId(c.id); setShowPlanForm(false); setEditingPlan(null); setShowRuleForm(false); setError(null) }} style={{ ...panel, textAlign: 'left', cursor: 'pointer', margin: 0, borderColor: (selected?.id === c.id) ? 'var(--color-accent)' : 'var(--color-border)' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}><strong style={{ fontSize: 12 }}>{c.name}</strong><span style={{ fontSize: 10, color: c.status === 'active' ? 'var(--color-success-text)' : 'var(--color-text-secondary)' }}>{c.status.toUpperCase()}</span></div>
          <div style={{ fontSize: 11, color: 'var(--color-text-secondary)', marginTop: 5 }}>{insurerNames.get(c.insurer_id) ?? 'Insurer'} · {c.contract_code}</div>
          <div style={{ fontSize: 10, color: 'var(--color-text-secondary)', marginTop: 4 }}>{c.effective_from} → {c.effective_to ?? (fr ? 'Sans date de fin' : 'No end date')}</div>
        </button>)}
      </div>
      {selected && <div style={panel}>
        <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
          <div><h3 style={{ fontSize: 15, margin: 0 }}>{selected.name}</h3><p style={{ fontSize: 11, color: 'var(--color-text-secondary)', margin: '4px 0' }}>{insurerNames.get(selected.insurer_id)} · {selected.contract_code} · {selected.default_coverage_percentage == null ? (fr ? 'Aucune couverture par défaut' : 'No default coverage') : selected.default_coverage_percentage + '% default'}</p><p style={{ fontSize: 11, margin: 0 }}>{fr ? 'Validité' : 'Validity'}: {selected.effective_from} – {selected.effective_to ?? '∞'}</p></div>
          <div style={{ display: 'flex', gap: 7, alignItems: 'flex-start', flexWrap: 'wrap' }}>
            {selected.status === 'draft' && <><button style={button} onClick={() => { setEditingContract(selected); setShowContractForm(false) }}>{fr ? 'Modifier' : 'Edit'}</button><button style={primary} disabled={pending} onClick={() => run(() => activateInsuranceContractAction(selected.id))}>{fr ? 'Vérifier et activer' : 'Review & activate'}</button></>}
            {selected.status === 'active' && <button style={button} disabled={pending} onClick={() => run(() => setInsuranceContractStatusAction(selected.id, 'suspended'))}>{fr ? 'Suspendre' : 'Suspend'}</button>}
            {selected.status === 'suspended' && <span style={{ fontSize: 11, color: 'var(--color-warning-text)' }}>{fr ? 'Contrat suspendu — créez une nouvelle version pour reprendre.' : 'Suspended — create a new version to resume.'}</span>}
          </div>
        </div>
        {selected.status === 'draft' && <div style={{ marginTop: 12, padding: 10, borderRadius: 8, background: 'var(--color-bg)', fontSize: 11, color: 'var(--color-text-secondary)' }}>{fr ? 'Revue avant activation : vérifiez l’assureur, les dates, les plans actifs et les règles. Les contrats actifs deviennent non modifiables ; toute modification future doit être publiée dans une nouvelle version.' : 'Pre-activation review: verify insurer, dates, active plans and rules. Active contracts are locked; future changes must be published as a new version.'}</div>}
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: 16, marginBottom: 8 }}><strong style={{ fontSize: 13 }}>{fr ? 'Plans' : 'Plans'} ({contractPlans.length})</strong>{selected.status === 'draft' && <button style={button} onClick={() => setShowPlanForm(!showPlanForm)}>+ {fr ? 'Ajouter un plan' : 'Add plan'}</button>}</div>
        {showPlanForm && <PlanForm />}{editingPlan && <PlanForm value={editingPlan} />}
        {contractPlans.length === 0 ? <p style={{ fontSize: 11, color: 'var(--color-text-secondary)' }}>{fr ? 'Aucun plan défini.' : 'No plans defined yet.'}</p> : contractPlans.map(p => <div key={p.id} style={{ display: 'flex', justifyContent: 'space-between', gap: 10, padding: '9px 0', borderTop: '1px solid var(--color-border-subtle)', alignItems: 'center' }}>
          <div><strong style={{ fontSize: 12 }}>{p.plan_code} — {p.name}</strong><div style={{ fontSize: 10, color: 'var(--color-text-secondary)', marginTop: 3 }}>{p.default_coverage_percentage == null ? '—' : p.default_coverage_percentage + '%'} · {fr ? 'Franchise' : 'Deductible'}: {money(p.deductible_per_visit_xaf)} · {fr ? 'Plafond annuel' : 'Annual limit'}: {money(p.annual_benefit_limit_xaf)} · {fr ? 'Ticket' : 'Co-pay'}: {p.default_copay_percentage}%</div></div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}><span style={{ fontSize: 10, color: p.status === 'active' ? 'var(--color-success-text)' : 'var(--color-text-secondary)' }}>{p.status}</span>{selected.status === 'draft' && <><button style={button} onClick={() => { setEditingPlan(p); setShowPlanForm(false) }}>{fr ? 'Modifier' : 'Edit'}</button><button style={button} onClick={() => run(() => setInsurancePlanStatusAction(selected.id, p.id, p.status === 'active' ? 'inactive' : 'active'))}>{p.status === 'active' ? (fr ? 'Désactiver' : 'Deactivate') : (fr ? 'Activer' : 'Activate')}</button></>}</div>
        </div>)}
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: 16, marginBottom: 8 }}><strong style={{ fontSize: 13 }}>{fr ? 'Règles de couverture' : 'Coverage rules'} ({contractRules.length})</strong>{selected.status === 'draft' && <button style={button} onClick={() => setShowRuleForm(!showRuleForm)}>+ {fr ? 'Ajouter une règle' : 'Add rule'}</button>}</div>
        {showRuleForm && <RuleForm />}
        {contractRules.length === 0 ? <p style={{ fontSize: 11, color: 'var(--color-text-secondary)' }}>{fr ? 'Aucune règle spécifique. Les valeurs par défaut du plan ou contrat seront utilisées.' : 'No specific rules. Plan or contract defaults will be used.'}</p> : contractRules.map(r => <div key={r.id} style={{ padding: '9px 0', borderTop: '1px solid var(--color-border-subtle)' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', gap: 10, alignItems: 'flex-start' }}><div><strong style={{ fontSize: 12 }}>{r.rule_name}</strong><div style={{ fontSize: 10, color: 'var(--color-text-secondary)', marginTop: 3 }}>{r.plan_id ? contractPlans.find(p => p.id === r.plan_id)?.plan_code : (fr ? 'Tous les plans' : 'All plans')} · {r.service_category}{r.service_code ? ' / ' + r.service_code : ''} · {fr ? 'Priorité' : 'Priority'} {r.priority}</div><div style={{ fontSize: 10, marginTop: 4 }}>{r.is_excluded ? (fr ? 'EXCLU' : 'EXCLUDED') : (r.coverage_percentage == null ? (fr ? 'Couverture héritée' : 'Inherited coverage') : r.coverage_percentage + '% coverage')} · {fr ? 'Ticket' : 'Co-pay'} {r.copay_percentage}% + {money(r.copay_fixed_xaf)} · {r.preauthorization_required ? (fr ? 'Préautorisation requise' : 'Pre-auth required') : (fr ? 'Sans préautorisation' : 'No pre-auth')}</div><div style={{ fontSize: 10, color: 'var(--color-text-secondary)', marginTop: 3 }}>{r.effective_from} → {r.effective_to ?? '∞'} · {fr ? 'Franchise' : 'Deductible'} {money(r.deductible_xaf)} · {fr ? 'Plafond visite' : 'Visit limit'} {money(r.per_visit_limit_xaf)} · {fr ? 'Plafond annuel' : 'Annual limit'} {money(r.annual_limit_xaf)}</div></div>
            {selected.status === 'draft' && !r.effective_to && <div style={{ display: 'flex', gap: 4, alignItems: 'center' }}><input aria-label="Rule end date" type="date" min={r.effective_from} value={endDates[r.id] ?? ''} onChange={e => setEndDates(v => ({ ...v, [r.id]: e.target.value }))} style={{ ...input, width: 125 }} /><button style={button} disabled={!endDates[r.id] || pending} onClick={() => run(() => endInsuranceRuleAction(selected.id, r.id, endDates[r.id]))}>{fr ? 'Terminer' : 'End'}</button></div>}
          </div>
        </div>)}
      </div>}
    </>}
    <div style={{ ...panel, marginTop: 12, background: 'var(--color-bg)' }}>
      <strong style={{ fontSize: 12 }}>{fr ? 'Règles de priorité prévues' : 'Coverage precedence'}</strong>
      <p style={{ fontSize: 11, color: 'var(--color-text-secondary)', margin: '5px 0 0' }}>Exact service code → service category → plan default → contract default → legacy insurer percentage. {fr ? 'Le moteur de calcul sera activé dans une phase séparée après validation.' : 'The calculation engine will be enabled separately after validation.'}</p>
    </div>
  </div>
}
