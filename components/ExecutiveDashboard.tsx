'use client'

// Pure display component — all data pre-fetched server-side.
// Audit fixes applied here: (1) period-over-period comparison, since a
// raw number alone tells an owner nothing about whether today is good
// or bad; (2) routine vs overdue unpaid balances get genuinely different
// visual treatment, since alarming on every normal in-progress payment
// trains the eye to ignore the color entirely; (3) alert cards move to
// the top and get a summary banner when anything is actually active,
// so attention goes where it's needed instead of wherever happened to
// be first in the layout.

import { Bar, DeltaBadge, Card } from '@/components/dashboard/DashboardWidgets'
import { useLang } from '@/lib/i18n/LangContext'

const STAGE_LABELS: Record<string, { fr: string; en: string }> = {
  registered:           { fr: 'Enregistrement → triage',  en: 'Registration → triage' },
  triage:               { fr: 'Triage → médecin',          en: 'Triage → doctor' },
  waiting_consultation: { fr: 'Attente médecin',           en: 'Waiting for doctor' },
  in_consultation:      { fr: 'Consultation',              en: 'Consultation' },
  waiting_lab:          { fr: 'Attente laboratoire',       en: 'Waiting for lab' },
  waiting_pharmacy:     { fr: 'Attente pharmacie',         en: 'Waiting for pharmacy' },
  billing:              { fr: 'Attente caisse',            en: 'Waiting for cashier' },
}

// Format minutes into a readable "Xh Ym" or "Ym" string
function formatMinutes(min: number, lang: 'fr' | 'en'): string {
  if (min < 1) return lang === 'fr' ? '< 1 min' : '< 1 min'
  const h = Math.floor(min / 60)
  const m = Math.round(min % 60)
  if (h > 0) return `${h}h ${m}min`
  return `${m} min`
}

interface DayValue { date: string; value: number }
interface StaffProductivity { name: string; count: number }

interface ExecutiveDashboardProps {
  lang: 'fr' | 'en'
  revenueTrend: DayValue[]
  revenueDeltaPct: number | null
  todayRevenueByMethod: { method: string; total: number }[]
  visitTrend: DayValue[]
  visitDeltaPct: number | null
  doctorProductivityToday: StaffProductivity[]
  labProductivityToday: StaffProductivity[]
  outstanding: {
    totalOutstandingXaf: number
    unpaidChargeCount: number
    emergencyUnpaidCount: number
    overdueOutstandingXaf: number
    overdueChargeCount: number
  }
  compliance: { pendingPrescriptionReviews: number; pendingShiftVarianceReviews: number; pendingDiscountApprovals: number }
  inventory: { expiringSoonCount: number; lowStockProductCount: number }
  hasActiveAlerts: boolean
  margin: {
    totalRevenueXaf: number
    totalCostXaf: number
    totalProfitXaf: number
    marginPct: number | null
    dataCoveragePct: number | null
  }
  waitByStage?: { stage: string; avgMinutes: number; medianMinutes: number; maxMinutes: number; visitCount: number }[]
  waitByDoctor?: { doctorName: string; avgWaitToDoctorMin: number; avgConsultMin: number; patientsSeen: number }[]
  executiveKpis?: {
    patient_experience?: { responses: number; average_rating: number | null; positive_rate_pct: number | null; eligible_completed_visits: number; response_coverage_pct: number | null }
    documentation?: { completed_consultations: number; complete_consultations: number; completeness_pct: number | null }
    follow_up?: { eligible: number; completed: number; completion_pct: number | null }
    hypertension?: { active_patients: number; assessed_90d: number; controlled: number; control_pct: number | null; assessment_coverage_pct: number | null }
    diabetes?: { active_patients: number; assessed_180d: number; controlled: number; control_pct: number | null; assessment_coverage_pct: number | null }
    retention?: { eligible_appointments: number; arrived_appointments: number; kept_rate_pct: number | null }
    laboratory?: { completed_items_with_results: number; average_turnaround_minutes: number | null }
    service_revenue?: { service: string; revenue_xaf: number; cash_collected_xaf: number; known_cost_revenue_xaf: number; known_cost_xaf: number; contribution_xaf: number | null; cost_coverage_pct: number | null; margin_pct: number | null }[]
    outstanding_balances?: { patient_outstanding_xaf: number; insurer_outstanding_xaf: number; unclassified_outstanding_xaf: number; unclassified_charge_count: number }
    clinician_productivity?: { clinician: string; consultations: number }[]
  } | null
}


export default function ExecutiveDashboard({
  revenueTrend, revenueDeltaPct, todayRevenueByMethod, visitTrend, visitDeltaPct,
  doctorProductivityToday, labProductivityToday, outstanding, compliance, inventory, hasActiveAlerts, margin,
  waitByStage = [], waitByDoctor = [], executiveKpis = null,
}: ExecutiveDashboardProps) {
  const lang = useLang()
  const METHOD_LABELS: Record<string, string> = {
    cash: lang === 'fr' ? 'Comptant' : 'Cash',
    momo: 'MTN MoMo',
    orange_money: 'Orange Money',
    mixed: lang === 'fr' ? 'Mixte' : 'Mixed',
  }
  const maxRevenue = Math.max(...revenueTrend.map((d) => d.value), 1)
  const maxVisits = Math.max(...visitTrend.map((d) => d.value), 1)
  const todayTotal = todayRevenueByMethod.reduce((sum, m) => sum + m.total, 0)

  const hasComplianceAlerts = compliance.pendingPrescriptionReviews + compliance.pendingShiftVarianceReviews + compliance.pendingDiscountApprovals > 0
  const hasInventoryAlerts = inventory.expiringSoonCount + inventory.lowStockProductCount > 0
  const hasOverdue = outstanding.overdueChargeCount > 0

  const alertCards = (
    <>
      <Card title={lang==='fr'?'Conformité':'Compliance'}>
        {!hasComplianceAlerts && <p style={{ fontSize: '13px', color: 'var(--color-success-text)' }}>{lang==='fr'?'Rien en attente':'Nothing pending'}</p>}
        {compliance.pendingPrescriptionReviews > 0 && (
          <p style={{ fontSize: '13px', margin: '4px 0' }}>{compliance.pendingPrescriptionReviews} {lang==='fr'?'ordonnance(s) en attente de révision':'prescription(s) awaiting review'}</p>
        )}
        {compliance.pendingShiftVarianceReviews > 0 && (
          <p style={{ fontSize: '13px', margin: '4px 0' }}>{compliance.pendingShiftVarianceReviews} {lang==='fr'?'écart(s) de caisse à examiner':'cash variance(s) to review'}</p>
        )}
        {compliance.pendingDiscountApprovals > 0 && (
          <p style={{ fontSize: '13px', margin: '4px 0' }}>{compliance.pendingDiscountApprovals} {lang==='fr'?"remise(s) en attente d'approbation":'discount(s) awaiting approval'}</p>
        )}
      </Card>

      <Card title={lang==='fr'?'Stock':'Inventory'}>
        {!hasInventoryAlerts && <p style={{ fontSize: '13px', color: 'var(--color-success-text)' }}>{lang==='fr'?'Rien à signaler':'Nothing to report'}</p>}
        {inventory.expiringSoonCount > 0 && (
          <p style={{ fontSize: '13px', margin: '4px 0' }}>{inventory.expiringSoonCount} {lang==='fr'?'lot(s) expirant sous 30 jours':'batch(es) expiring within 30 days'}</p>
        )}
        {inventory.lowStockProductCount > 0 && (
          <p style={{ fontSize: '13px', margin: '4px 0' }}>{inventory.lowStockProductCount} {lang==='fr'?'produit(s) sous le seuil de réapprovisionnement':'product(s) below reorder threshold'}</p>
        )}
      </Card>

      <Card title={lang==='fr'?'Argent en attente':'Outstanding balance'}>
        <p style={{
          fontSize: '20px', fontWeight: 500, margin: '0 0 4px', fontFamily: 'var(--font-mono)',
          color: hasOverdue ? 'var(--color-warning-text)' : 'var(--color-text-primary)',
        }}>
          {outstanding.totalOutstandingXaf.toLocaleString(lang==='fr'?'fr-FR':'en-US')} FCFA
        </p>
        <p style={{ fontSize: '12px', color: 'var(--color-text-secondary)', margin: '0 0 8px' }}>
          {outstanding.unpaidChargeCount} {lang==='fr'?'frais en cours — normal pour des paiements récents/partiels':'charge(s) in progress — normal for recent/partial payments'}
        </p>
        {hasOverdue && (
          <p style={{ fontSize: '12px', color: 'var(--color-warning-text)', background: 'var(--color-warning-bg)', padding: '6px 10px', borderRadius: 'var(--radius-sm)', margin: '0 0 6px' }}>
            {outstanding.overdueChargeCount} {lang==='fr'?'frais impayé(s) depuis plus de 3 jours —':'overdue charges —'} {outstanding.overdueOutstandingXaf.toLocaleString(lang==='fr'?'fr-FR':'en-US')} FCFA
          </p>
        )}
        {outstanding.emergencyUnpaidCount > 0 && (
          <p style={{ fontSize: '12px', color: 'var(--color-critical-text)', background: 'var(--color-critical-bg)', padding: '6px 10px', borderRadius: 'var(--radius-sm)' }}>
            ⚠ {outstanding.emergencyUnpaidCount} {lang==='fr'?"visite(s) d'urgence encore impayée(s)":'unpaid emergency visit(s)'}
          </p>
        )}
      </Card>
    </>
  )

  return (
    <div className="executive-dashboard">
      {hasActiveAlerts && (
        <div style={{
          background: 'var(--color-warning-bg)', color: 'var(--color-warning-text)',
          padding: '10px 14px', borderRadius: 'var(--radius-sm)', marginBottom: '12px', fontSize: '13px', fontWeight: 500,
        }}>
          ⚠ {lang==='fr'?'Des éléments ci-dessous nécessitent votre attention':'Some items below need your attention'}
        </div>
      )}

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))', gap: '12px', marginBottom: hasActiveAlerts ? '12px' : 0 }}>
        {hasActiveAlerts && alertCards}
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))', gap: '12px', marginTop: hasActiveAlerts ? '12px' : 0 }}>
        <Card title={lang==='fr'?'Recettes — 7 derniers jours':'Revenue — last 7 days'}>
          <p style={{ fontSize: '20px', fontWeight: 500, margin: '0 0 4px', fontFamily: 'var(--font-mono)' }}>
            {todayTotal.toLocaleString(lang==='fr'?'fr-FR':'en-US')} FCFA <span style={{ fontSize: '11px', color: 'var(--color-text-secondary)', fontFamily: 'var(--font-ui)' }}>{lang==='fr'?"aujourd'hui":'today'}</span>
          </p>
          <div style={{ marginBottom: '10px' }}><DeltaBadge pct={revenueDeltaPct} lang={lang} /></div>
          {revenueTrend.map((d) => (
            <Bar key={d.date} label={d.date.slice(5)} value={d.value} max={maxRevenue} lang={lang} />
          ))}
          {todayRevenueByMethod.length > 0 && (
            <div style={{ marginTop: '10px', display: 'flex', gap: '10px', flexWrap: 'wrap' }}>
              {todayRevenueByMethod.map((m) => (
                <span key={m.method} style={{ fontSize: '11px', color: 'var(--color-text-secondary)' }}>
                  {METHOD_LABELS[m.method] ?? m.method}: <strong style={{ color: 'var(--color-text-primary)' }}>{m.total.toLocaleString(lang==='fr'?'fr-FR':'en-US')}</strong>
                </span>
              ))}
            </div>
          )}
        </Card>

        <Card title={lang==='fr'?'Volume de patients — 7 derniers jours':'Patient volume — last 7 days'}>
          <div style={{ marginBottom: '10px' }}><DeltaBadge pct={visitDeltaPct} lang={lang} /></div>
          {visitTrend.map((d) => (
            <Bar key={d.date} label={d.date.slice(5)} value={d.value} max={maxVisits} lang={lang} />
          ))}
        </Card>

        <Card title={lang==='fr'?"Productivité — aujourd'hui":"Productivity — today"}>
          <p style={{ fontSize: '11px', color: 'var(--color-text-secondary)', margin: '0 0 6px' }}>{lang==='fr'?'Consultations par médecin':'Consultations by doctor'}</p>
          {doctorProductivityToday.length === 0 && <p style={{ fontSize: '12px', color: 'var(--color-text-secondary)' }}>{lang==='fr'?"Aucune consultation terminée aujourd'hui.":'No consultations completed today.'}</p>}
          {doctorProductivityToday.map((d) => (
            <div key={d.name} style={{ display: 'flex', justifyContent: 'space-between', fontSize: '13px', padding: '3px 0' }}>
              <span>{d.name}</span><span style={{ fontFamily: 'var(--font-mono)' }}>{d.count}</span>
            </div>
          ))}
          <p style={{ fontSize: '11px', color: 'var(--color-text-secondary)', margin: '10px 0 6px' }}>{lang==='fr'?'Résultats saisis par technicien':'Results entered by technician'}</p>
          {labProductivityToday.length === 0 && <p style={{ fontSize: '12px', color: 'var(--color-text-secondary)' }}>{lang==='fr'?"Aucun résultat saisi aujourd'hui.":'No results recorded today.'}</p>}
          {labProductivityToday.map((d) => (
            <div key={d.name} style={{ display: 'flex', justifyContent: 'space-between', fontSize: '13px', padding: '3px 0' }}>
              <span>{d.name}</span><span style={{ fontFamily: 'var(--font-mono)' }}>{d.count}</span>
            </div>
          ))}
        </Card>

        <Card title={lang==='fr'?'Marge bénéficiaire — 30 jours':'Profit margin — 30 days'}>
          {margin.totalRevenueXaf === 0 ? (
            <p style={{ fontSize: '13px', color: 'var(--color-text-secondary)' }}>{lang==='fr'?'Aucune vente sur cette période.':'No sales in this period.'}</p>
          ) : margin.marginPct === null ? (
            <p style={{ fontSize: '13px', color: 'var(--color-text-secondary)' }}>
              {lang==='fr'?'Aucun coût de revient renseigné sur les produits vendus — impossible de calculer la marge.':'No cost data entered for sold products — cannot calculate margin.'}
            </p>
          ) : (
            <>
              <p style={{ fontSize: '20px', fontWeight: 500, margin: '0 0 4px', fontFamily: 'var(--font-mono)' }}>
                {margin.marginPct}%
                <span style={{ fontSize: '11px', color: 'var(--color-text-secondary)', fontFamily: 'var(--font-ui)', marginLeft: '8px' }}>
                  marge
                </span>
              </p>
              <p style={{ fontSize: '12px', color: 'var(--color-text-secondary)', margin: '0 0 8px' }}>
                {lang==='fr'?'Profit':'Profit'} : {margin.totalProfitXaf.toLocaleString(lang==='fr'?'fr-FR':'en-US')} FCFA
                {' · '}{lang==='fr'?'Coût':'Cost'} : {margin.totalCostXaf.toLocaleString(lang==='fr'?'fr-FR':'en-US')} FCFA
              </p>
              {margin.dataCoveragePct !== null && margin.dataCoveragePct < 100 && (
                <p style={{ fontSize: '11px', color: 'var(--color-warning-text)', background: 'var(--color-warning-bg)', padding: '5px 8px', borderRadius: 'var(--radius-sm)' }}>
                  Calculé sur {margin.dataCoveragePct}% des ventes — coût de revient manquant pour le reste
                </p>
              )}
            </>
          )}
        </Card>


        {!hasActiveAlerts && alertCards}
      </div>

      {executiveKpis && (
        <section style={{ marginTop: '22px' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', flexWrap: 'wrap', gap: 8, marginBottom: 10 }}>
            <div>
              <p style={{ fontSize: 14, fontWeight: 600, margin: 0 }}>{lang === 'fr' ? 'Qualité, continuité et performance — 30 jours' : 'Quality, continuity & performance — 30 days'}</p>
              <p style={{ fontSize: 11, color: 'var(--color-text-secondary)', margin: '3px 0 0' }}>{lang === 'fr' ? 'Les indicateurs affichent aussi la couverture des données lorsque cela est pertinent.' : 'Data coverage is shown alongside rates wherever relevant.'}</p>
            </div>
            <a href="/clinical-followups" style={{ fontSize: 11, color: 'var(--color-accent)', textDecoration: 'none' }}>{lang === 'fr' ? 'File des suivis →' : 'Follow-up queue →'}</a>
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(220px,1fr))', gap: 12 }}>
            <Card title={lang === 'fr' ? 'Satisfaction des patients' : 'Patient satisfaction'}>
              <p style={{ fontSize: 22, fontWeight: 600, margin: '0 0 3px', fontFamily: 'var(--font-mono)' }}>
                {executiveKpis.patient_experience?.average_rating == null ? '—' : Number(executiveKpis.patient_experience.average_rating).toFixed(1) + '/5'}
              </p>
              <p style={{ fontSize: 11, color: 'var(--color-text-secondary)', margin: 0 }}>
                {executiveKpis.patient_experience?.responses ?? 0} {lang === 'fr' ? 'réponses' : 'responses'} · {executiveKpis.patient_experience?.positive_rate_pct == null ? (lang === 'fr' ? 'Taux positif : —' : 'Positive rate: —') : executiveKpis.patient_experience.positive_rate_pct + '% ' + (lang === 'fr' ? 'notes 4–5/5' : 'rated 4–5/5')} · {executiveKpis.patient_experience?.response_coverage_pct == null ? (lang === 'fr' ? 'Couverture : —' : 'Coverage: —') : (lang === 'fr' ? 'Couverture : ' : 'Coverage: ') + executiveKpis.patient_experience.response_coverage_pct + '%'}
              </p>
            </Card>
            <Card title={lang === 'fr' ? 'Complétude des dossiers' : 'Documentation completeness'}>
              <p style={{ fontSize: 22, fontWeight: 600, margin: '0 0 3px', fontFamily: 'var(--font-mono)' }}>{executiveKpis.documentation?.completeness_pct == null ? '—' : executiveKpis.documentation.completeness_pct + '%'}</p>
              <p style={{ fontSize: 11, color: 'var(--color-text-secondary)', margin: 0 }}>{executiveKpis.documentation?.complete_consultations ?? 0}/{executiveKpis.documentation?.completed_consultations ?? 0} {lang === 'fr' ? 'consultations complètes et signées' : 'complete, signed consultations'}</p>
            </Card>
            <Card title={lang === 'fr' ? 'Suivis cliniques réalisés' : 'Follow-up completion'}>
              <p style={{ fontSize: 22, fontWeight: 600, margin: '0 0 3px', fontFamily: 'var(--font-mono)' }}>{executiveKpis.follow_up?.completion_pct == null ? '—' : executiveKpis.follow_up.completion_pct + '%'}</p>
              <p style={{ fontSize: 11, color: 'var(--color-text-secondary)', margin: 0 }}>{executiveKpis.follow_up?.completed ?? 0}/{executiveKpis.follow_up?.eligible ?? 0} {lang === 'fr' ? 'suivis arrivés à échéance' : 'matured follow-up obligations'}</p>
            </Card>
            <Card title={lang === 'fr' ? 'Contrôle de l’HTA' : 'Hypertension control'}>
              <p style={{ fontSize: 22, fontWeight: 600, margin: '0 0 3px', fontFamily: 'var(--font-mono)' }}>{executiveKpis.hypertension?.control_pct == null ? '—' : executiveKpis.hypertension.control_pct + '%'}</p>
              <p style={{ fontSize: 11, color: 'var(--color-text-secondary)', margin: 0 }}>{executiveKpis.hypertension?.controlled ?? 0}/{executiveKpis.hypertension?.active_patients ?? 0} {lang === 'fr' ? 'patients contrôlés' : 'patients controlled'} · {executiveKpis.hypertension?.assessment_coverage_pct == null ? '—' : executiveKpis.hypertension.assessment_coverage_pct + '%'} {lang === 'fr' ? 'évalués en 90 j' : 'assessed in 90 days'}</p>
            </Card>
            <Card title={lang === 'fr' ? 'Contrôle du diabète' : 'Diabetes control'}>
              <p style={{ fontSize: 22, fontWeight: 600, margin: '0 0 3px', fontFamily: 'var(--font-mono)' }}>{executiveKpis.diabetes?.control_pct == null ? '—' : executiveKpis.diabetes.control_pct + '%'}</p>
              <p style={{ fontSize: 11, color: 'var(--color-text-secondary)', margin: 0 }}>{executiveKpis.diabetes?.controlled ?? 0}/{executiveKpis.diabetes?.active_patients ?? 0} {lang === 'fr' ? 'patients contrôlés' : 'patients controlled'} · {executiveKpis.diabetes?.assessment_coverage_pct == null ? '—' : executiveKpis.diabetes.assessment_coverage_pct + '%'} {lang === 'fr' ? 'HbA1c en 180 j' : 'HbA1c in 180 days'}</p>
            </Card>
            <Card title={lang === 'fr' ? 'Rendez-vous honorés' : 'Kept appointment rate'}>
              <p style={{ fontSize: 22, fontWeight: 600, margin: '0 0 3px', fontFamily: 'var(--font-mono)' }}>{executiveKpis.retention?.kept_rate_pct == null ? '—' : executiveKpis.retention.kept_rate_pct + '%'}</p>
              <p style={{ fontSize: 11, color: 'var(--color-text-secondary)', margin: 0 }}>{executiveKpis.retention?.arrived_appointments ?? 0}/{executiveKpis.retention?.eligible_appointments ?? 0} {lang === 'fr' ? 'rendez-vous passés (annulations exclues)' : 'past appointments (cancellations excluded)'}</p>
            </Card>
            <Card title={lang === 'fr' ? 'Délai de rendu du laboratoire' : 'Laboratory turnaround time'}>
              <p style={{ fontSize: 22, fontWeight: 600, margin: '0 0 3px', fontFamily: 'var(--font-mono)' }}>{executiveKpis.laboratory?.average_turnaround_minutes == null ? '—' : formatMinutes(executiveKpis.laboratory.average_turnaround_minutes, lang)}</p>
              <p style={{ fontSize: 11, color: 'var(--color-text-secondary)', margin: 0 }}>{executiveKpis.laboratory?.completed_items_with_results ?? 0} {lang === 'fr' ? 'examens terminés avec horodatage de résultat' : 'completed tests with a result timestamp'}</p>
            </Card>
            <Card title={lang === 'fr' ? 'Soldes patients / assureurs' : 'Patient / insurer balances'}>
              <p style={{ fontSize: 17, fontWeight: 600, margin: '0 0 3px', fontFamily: 'var(--font-mono)' }}>{Number(executiveKpis.outstanding_balances?.patient_outstanding_xaf ?? 0).toLocaleString(lang === 'fr' ? 'fr-FR' : 'en-US')} FCFA</p>
              <p style={{ fontSize: 10, color: 'var(--color-text-secondary)', margin: 0 }}>{lang === 'fr' ? 'Patients' : 'Patients'} · {Number(executiveKpis.outstanding_balances?.insurer_outstanding_xaf ?? 0).toLocaleString(lang === 'fr' ? 'fr-FR' : 'en-US')} FCFA {lang === 'fr' ? 'assureurs' : 'insurers'}</p>
              <p style={{ fontSize: 10, color: 'var(--color-text-secondary)', margin: '3px 0 0' }}>{Number(executiveKpis.outstanding_balances?.unclassified_outstanding_xaf ?? 0).toLocaleString(lang === 'fr' ? 'fr-FR' : 'en-US')} FCFA {lang === 'fr' ? 'à classifier' : 'unclassified'} · {executiveKpis.outstanding_balances?.unclassified_charge_count ?? 0} {lang === 'fr' ? 'frais' : 'charges'}</p>
            </Card>
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(280px,1fr))', gap: 12, marginTop: 12 }}>
            <Card title={lang === 'fr' ? 'Chiffre d’affaires facturé, encaissé et marge par service' : 'Billed revenue, cash collected & margin by service'}>
              {(executiveKpis.service_revenue ?? []).length === 0 && <p style={{ fontSize: 12, color: 'var(--color-text-secondary)' }}>{lang === 'fr' ? 'Aucune recette sur cette période.' : 'No service revenue in this period.'}</p>}
              {(executiveKpis.service_revenue ?? []).map((row) => (
                <div key={row.service} style={{ display: 'grid', gridTemplateColumns: '1fr auto', gap: 8, padding: '7px 0', borderBottom: '1px solid var(--color-border-subtle)' }}>
                  <div>
                    <p style={{ fontSize: 12, margin: 0, fontWeight: 500 }}>{row.service.replaceAll('_', ' ')}</p>
                    <p style={{ fontSize: 10, color: 'var(--color-text-secondary)', margin: '2px 0 0' }}>{lang === 'fr' ? 'Couverture des coûts' : 'Cost coverage'}: {row.cost_coverage_pct == null ? '—' : row.cost_coverage_pct + '%'}</p>
                  </div>
                  <div style={{ textAlign: 'right' }}>
                    <p style={{ fontSize: 12, margin: 0, fontFamily: 'var(--font-mono)' }}>{lang === 'fr' ? 'Facturé' : 'Billed'}: {Number(row.revenue_xaf ?? 0).toLocaleString(lang === 'fr' ? 'fr-FR' : 'en-US')} FCFA</p>
                    <p style={{ fontSize: 10, color: 'var(--color-text-secondary)', margin: '2px 0 0' }}>{lang === 'fr' ? 'Encaissé sur la période' : 'Cash collected in period'}: {Number(row.cash_collected_xaf ?? 0).toLocaleString(lang === 'fr' ? 'fr-FR' : 'en-US')} FCFA</p>
                    <p style={{ fontSize: 10, color: 'var(--color-text-secondary)', margin: '2px 0 0' }}>{lang === 'fr' ? 'Marge sur coûts connus' : 'Margin on cost-covered revenue'}: {row.margin_pct == null ? '—' : row.margin_pct + '%'}{row.contribution_xaf == null ? '' : ' · ' + Number(row.contribution_xaf).toLocaleString(lang === 'fr' ? 'fr-FR' : 'en-US') + ' FCFA'}</p>
                  </div>
                </div>
              ))}
              <p style={{ fontSize: 10, color: 'var(--color-text-secondary)', margin: '8px 0 0' }}>{lang === 'fr' ? 'La marge n’est affichée que sur la part du chiffre d’affaires dont le coût direct est renseigné. Les lignes sans coût ne sont pas supposées rentables.' : 'Cash collected is grouped by payment date and may relate to charges from an earlier period. Margin is calculated only on billed revenue with a recorded direct cost; missing costs are not assumed to be zero.'}</p>
            </Card>
            <Card title={lang === 'fr' ? 'Consultations par clinicien — 30 jours' : 'Consultations by clinician — 30 days'}>
              {(executiveKpis.clinician_productivity ?? []).length === 0 && <p style={{ fontSize: 12, color: 'var(--color-text-secondary)' }}>{lang === 'fr' ? 'Aucune consultation terminée.' : 'No completed consultations.'}</p>}
              {(executiveKpis.clinician_productivity ?? []).map((row) => (
                <div key={row.clinician} style={{ display: 'flex', justifyContent: 'space-between', gap: 8, padding: '6px 0', borderBottom: '1px solid var(--color-border-subtle)', fontSize: 12 }}>
                  <span>{row.clinician}</span><strong style={{ fontFamily: 'var(--font-mono)' }}>{row.consultations}</strong>
                </div>
              ))}
            </Card>
          </div>
        </section>
      )}

      {/* Wait-time analytics — the number patients complain about */}
      {(waitByStage.length > 0 || waitByDoctor.length > 0) && (
        <div style={{ marginTop: '20px' }}>
          <p style={{ fontSize: '13px', fontWeight: 600, margin: '0 0 4px' }}>
            {lang === 'fr' ? "Temps d'attente (7 derniers jours)" : 'Wait times (last 7 days)'}
          </p>
          <p style={{ fontSize: '11px', color: 'var(--color-text-secondary)', margin: '0 0 12px' }}>
            {lang === 'fr'
              ? "Temps moyen passé à chaque étape avant de passer à la suivante."
              : 'Average time spent at each stage before moving to the next.'}
          </p>

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))', gap: '12px' }}>
            {/* By stage */}
            {waitByStage.length > 0 && (
              <div style={{ background: 'var(--color-surface)', border: '1px solid var(--color-border)', borderRadius: 'var(--radius-md)', padding: '14px' }}>
                <p style={{ fontSize: '12px', color: 'var(--color-text-secondary)', margin: '0 0 10px', textTransform: 'uppercase', letterSpacing: '0.03em' }}>
                  {lang === 'fr' ? 'Par étape' : 'By stage'}
                </p>
                {waitByStage.map((w) => {
                  const label = STAGE_LABELS[w.stage]?.[lang] ?? w.stage
                  // Flag stages averaging over 30 min as slow
                  const slow = w.avgMinutes > 30
                  return (
                    <div key={w.stage} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '6px 0', borderBottom: '1px solid var(--color-border-subtle)' }}>
                      <span style={{ fontSize: '13px' }}>{label}</span>
                      <div style={{ textAlign: 'right' }}>
                        <span style={{ fontSize: '14px', fontWeight: 600, fontFamily: 'var(--font-mono)', color: slow ? 'var(--color-warning-text)' : 'var(--color-text-primary)' }}>
                          {formatMinutes(w.avgMinutes, lang)}
                        </span>
                        <div style={{ fontSize: '10px', color: 'var(--color-text-secondary)' }}>
                          {lang === 'fr' ? 'médian' : 'median'} {formatMinutes(w.medianMinutes, lang)} · max {formatMinutes(w.maxMinutes, lang)}
                        </div>
                      </div>
                    </div>
                  )
                })}
              </div>
            )}

            {/* By doctor */}
            {waitByDoctor.length > 0 && (
              <div style={{ background: 'var(--color-surface)', border: '1px solid var(--color-border)', borderRadius: 'var(--radius-md)', padding: '14px' }}>
                <p style={{ fontSize: '12px', color: 'var(--color-text-secondary)', margin: '0 0 10px', textTransform: 'uppercase', letterSpacing: '0.03em' }}>
                  {lang === 'fr' ? 'Par médecin' : 'By doctor'}
                </p>
                {waitByDoctor.map((w) => (
                  <div key={w.doctorName} style={{ padding: '6px 0', borderBottom: '1px solid var(--color-border-subtle)' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                      <span style={{ fontSize: '13px', fontWeight: 500 }}>{w.doctorName}</span>
                      <span style={{ fontSize: '11px', color: 'var(--color-text-secondary)' }}>
                        {w.patientsSeen} {lang === 'fr' ? 'patient(s)' : 'patient(s)'}
                      </span>
                    </div>
                    <div style={{ fontSize: '11px', color: 'var(--color-text-secondary)', marginTop: '2px' }}>
                      {lang === 'fr' ? "Attente avant médecin" : 'Wait before doctor'}: <strong style={{ fontFamily: 'var(--font-mono)' }}>{formatMinutes(w.avgWaitToDoctorMin, lang)}</strong>
                      {' · '}
                      {lang === 'fr' ? 'Durée consultation' : 'Consult length'}: <strong style={{ fontFamily: 'var(--font-mono)' }}>{formatMinutes(w.avgConsultMin, lang)}</strong>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  )
}
