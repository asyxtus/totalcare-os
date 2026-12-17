// components/inpatient/InpatientRunningAccount.tsx
interface AccountRow {
  service_charge_id: string
  service_date: string
  created_at: string
  category: string
  description: string
  amount_xaf: number | string
  patient_paid_xaf: number | string
  insurer_paid_xaf: number | string
  outstanding_xaf: number | string
  status: string
}

function money(value: number | string, lang: 'fr' | 'en') {
  return new Intl.NumberFormat(lang === 'fr' ? 'fr-FR' : 'en-US', {
    maximumFractionDigits: 0,
  }).format(Number(value ?? 0)) + ' XAF'
}

export default function InpatientRunningAccount({
  rows, lang,
}: { rows: AccountRow[]; lang: 'fr' | 'en' }) {
  const fr = lang === 'fr'
  const total = (key: 'amount_xaf' | 'patient_paid_xaf' | 'insurer_paid_xaf' | 'outstanding_xaf') =>
    rows.reduce((sum, row) => sum + Number(row[key] ?? 0), 0)

  return (
    <section style={{ margin: '14px 0 18px', border: '1px solid var(--color-border)', borderRadius: 'var(--radius-md)', background: 'var(--color-surface)', overflow: 'hidden' }}>
      <div style={{ padding: '12px 14px', borderBottom: '1px solid var(--color-border)' }}>
        <h2 style={{ fontSize: '15px', fontWeight: 600, margin: 0 }}>{fr ? 'Compte hospitalier détaillé' : 'Itemized inpatient account'}</h2>
        <p style={{ fontSize: '11px', color: 'var(--color-text-secondary)', margin: '3px 0 0' }}>
          {fr ? 'Frais, paiements patient/assureur et solde restant.' : 'Charges, patient/insurer receipts and remaining balance.'}
        </p>
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4,minmax(0,1fr))', gap: '8px', padding: '12px 14px', borderBottom: '1px solid var(--color-border)' }}>
        {[
          [fr ? 'Total facturé' : 'Total billed', total('amount_xaf')],
          [fr ? 'Payé patient' : 'Patient paid', total('patient_paid_xaf')],
          [fr ? 'Payé assureur' : 'Insurer paid', total('insurer_paid_xaf')],
          [fr ? 'Solde dû' : 'Outstanding', total('outstanding_xaf')],
        ].map(([label, value], index) => (
          <div key={String(label)} style={{ minWidth: 0 }}>
            <div style={{ fontSize: '10px', color: 'var(--color-text-secondary)' }}>{label}</div>
            <div style={{ fontSize: '13px', fontWeight: 600, color: index === 3 && Number(value) > 0 ? 'var(--color-warning-text)' : 'var(--color-text-primary)', overflowWrap: 'anywhere' }}>{money(value as number, lang)}</div>
          </div>
        ))}
      </div>
      {rows.length === 0 ? (
        <p style={{ padding: '14px', margin: 0, fontSize: '12px', color: 'var(--color-text-secondary)' }}>
          {fr ? 'Aucun frais hospitalier enregistré pour le moment.' : 'No inpatient charges recorded yet.'}
        </p>
      ) : (
        <div style={{ overflowX: 'auto' }}>
          <table style={{ width: '100%', borderCollapse: 'collapse', minWidth: '650px', fontSize: '12px' }}>
            <thead>
              <tr style={{ color: 'var(--color-text-secondary)', textAlign: 'left', borderBottom: '1px solid var(--color-border)' }}>
                {[fr ? 'Date' : 'Date', fr ? 'Désignation' : 'Description', fr ? 'Montant' : 'Amount', fr ? 'Patient payé' : 'Patient paid', fr ? 'Assureur payé' : 'Insurer paid', fr ? 'Solde' : 'Balance'].map((heading) => (
                  <th key={heading} style={{ padding: '8px 10px', fontWeight: 500, whiteSpace: 'nowrap' }}>{heading}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.service_charge_id} style={{ borderBottom: '1px solid var(--color-border-subtle)' }}>
                  <td style={{ padding: '9px 10px', whiteSpace: 'nowrap' }}>{new Date(row.service_date + 'T12:00:00').toLocaleDateString(fr ? 'fr-FR' : 'en-US')}</td>
                  <td style={{ padding: '9px 10px', minWidth: '210px' }}>
                    <div>{row.description}</div>
                    <div style={{ color: 'var(--color-text-secondary)', fontSize: '10px' }}>{row.category}</div>
                  </td>
                  <td style={{ padding: '9px 10px', whiteSpace: 'nowrap' }}>{money(row.amount_xaf, lang)}</td>
                  <td style={{ padding: '9px 10px', whiteSpace: 'nowrap' }}>{money(row.patient_paid_xaf, lang)}</td>
                  <td style={{ padding: '9px 10px', whiteSpace: 'nowrap' }}>{money(row.insurer_paid_xaf, lang)}</td>
                  <td style={{ padding: '9px 10px', whiteSpace: 'nowrap', fontWeight: 600 }}>{money(row.outstanding_xaf, lang)}</td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr style={{ borderTop: '1px solid var(--color-border)', fontWeight: 600 }}>
                <td colSpan={2} style={{ padding: '9px 10px' }}>{fr ? 'TOTAL' : 'TOTAL'}</td>
                <td style={{ padding: '9px 10px', whiteSpace: 'nowrap' }}>{money(total('amount_xaf'), lang)}</td>
                <td style={{ padding: '9px 10px', whiteSpace: 'nowrap' }}>{money(total('patient_paid_xaf'), lang)}</td>
                <td style={{ padding: '9px 10px', whiteSpace: 'nowrap' }}>{money(total('insurer_paid_xaf'), lang)}</td>
                <td style={{ padding: '9px 10px', whiteSpace: 'nowrap' }}>{money(total('outstanding_xaf'), lang)}</td>
              </tr>
            </tfoot>
          </table>
        </div>
      )}
    </section>
  )
}
