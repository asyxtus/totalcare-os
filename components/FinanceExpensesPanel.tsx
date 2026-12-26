'use client'

import { useRef, useState, type FormEvent, type CSSProperties } from 'react'
import { useRouter } from 'next/navigation'
import {
  submitExpenseRequestAction,
  approveExpenseRequestAction,
  payExpenseRequestAction,
} from '@/lib/actions/finance'

type ExpensePayment = {
  id: string
  financial_account_id: string
  amount_xaf: number
  payment_date: string
  reference: string | null
  proof_reference: string | null
  paid_by_name?: string | null
  created_by_name?: string | null
  journal_entry_id: string
}

type ExpenseRequest = {
  id: string
  expense_number: string
  expense_account_id: string
  expense_account_code?: string
  expense_account_name?: string
  description: string
  supplier_name: string | null
  supplier_invoice_reference: string | null
  requested_amount_xaf: number
  approved_amount_xaf: number
  paid_amount_xaf: number
  due_date: string | null
  status: string
  requested_by: string
  requested_by_name?: string | null
  approved_by_name?: string | null
  approval_note: string | null
  created_at: string
  payments: ExpensePayment[]
}

type ExpenseCategory = { id: string; account_code: string; account_name: string }
type FinancialAccount = { financial_account_id: string; name: string; account_kind: string; book_balance_xaf: number }
type StaffOption = { id: string; full_name: string }

const STATUS_LABELS: Record<string, { en: string; fr: string }> = {
  submitted: { en: 'Awaiting approval', fr: 'En attente d’approbation' },
  approved: { en: 'Approved', fr: 'Approuvée' },
  rejected: { en: 'Rejected', fr: 'Rejetée' },
  partially_paid: { en: 'Partially paid', fr: 'Partiellement payée' },
  paid: { en: 'Paid', fr: 'Payée' },
  cancelled: { en: 'Cancelled', fr: 'Annulée' },
}

const KIND_LABELS: Record<string, { en: string; fr: string }> = {
  bank: { en: 'Bank', fr: 'Banque' },
  cash_drawer: { en: 'Cashier', fr: 'Caisse' },
  petty_cash: { en: 'Petty cash', fr: 'Petite caisse' },
  mtn_momo: { en: 'MTN MoMo', fr: 'MTN MoMo' },
  orange_money: { en: 'Orange Money', fr: 'Orange Money' },
  other_wallet: { en: 'Wallet', fr: 'Portefeuille' },
}

export default function FinanceExpensesPanel({
  expenses,
  expenseCategories,
  financialAccounts,
  staffOptions,
  currentStaffId,
  lang = 'fr',
  canRequest = false,
  canApprove = false,
  canPay = false,
  canChoosePayer = false,
}: {
  expenses: ExpenseRequest[]
  expenseCategories: ExpenseCategory[]
  financialAccounts: FinancialAccount[]
  staffOptions: StaffOption[]
  currentStaffId: string
  lang?: 'fr' | 'en'
  canRequest?: boolean
  canApprove?: boolean
  canPay?: boolean
  canChoosePayer?: boolean
}) {
  const router = useRouter()
  const fr = lang === 'fr'
  const locale = fr ? 'fr-FR' : 'en-US'
  const [requestOpen, setRequestOpen] = useState(expenses.length === 0 && canRequest)
  const [requestBusy, setRequestBusy] = useState(false)
  const [requestError, setRequestError] = useState<string | null>(null)
  const [decisionValues, setDecisionValues] = useState<Record<string, { amount: string; note: string }>>({})
  const [paymentValues, setPaymentValues] = useState<Record<string, { accountId: string; amount: string; date: string; reference: string; proof: string; paidBy: string }>>({})
  const [busyRequestId, setBusyRequestId] = useState<string | null>(null)
  const [requestErrors, setRequestErrors] = useState<Record<string, string>>({})
  const requestOperationId = useRef<string | null>(null)
  const decisionOperationIds = useRef<Record<string, string>>({})
  const paymentOperationIds = useRef<Record<string, string>>({})

  const money = (amount: number) => `${Number(amount ?? 0).toLocaleString(locale)} FCFA`
  const inputStyle: CSSProperties = {
    width: '100%', boxSizing: 'border-box', padding: '7px 9px',
    border: '1px solid var(--color-border)', borderRadius: 'var(--radius-sm)',
    background: 'var(--color-bg)', color: 'var(--color-text-primary)', font: 'inherit', fontSize: '11px',
  }
  const buttonStyle: CSSProperties = {
    padding: '7px 10px', border: '1px solid var(--color-border)',
    borderRadius: 'var(--radius-sm)', background: 'var(--color-surface)',
    color: 'var(--color-text-primary)', cursor: 'pointer', fontSize: '11px',
  }

  async function submitRequest(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = event.currentTarget
    setRequestError(null)
    if (!requestOperationId.current) requestOperationId.current = crypto.randomUUID()
    setRequestBusy(true)
    const result = await submitExpenseRequestAction(new FormData(form), requestOperationId.current)
    setRequestBusy(false)
    if (result && 'error' in result && result.error) {
      setRequestError(result.error)
      return
    }
    requestOperationId.current = null
    form.reset()
    setRequestOpen(false)
    router.refresh()
  }

  async function decide(expense: ExpenseRequest, decision: 'approve' | 'reject') {
    const values = decisionValues[expense.id] ?? { amount: String(expense.requested_amount_xaf), note: '' }
    if (!decisionOperationIds.current[expense.id]) decisionOperationIds.current[expense.id] = crypto.randomUUID()
    setBusyRequestId(expense.id)
    setRequestErrors(current => ({ ...current, [expense.id]: '' }))
    const result = await approveExpenseRequestAction(
      expense.id,
      decision,
      decision === 'approve' ? Number(values.amount) : 0,
      values.note,
      decisionOperationIds.current[expense.id],
    )
    setBusyRequestId(null)
    if (result && 'error' in result && result.error) {
      setRequestErrors(current => ({ ...current, [expense.id]: result.error! }))
      return
    }
    delete decisionOperationIds.current[expense.id]
    setDecisionValues(current => { const next = { ...current }; delete next[expense.id]; return next })
    setRequestErrors(current => { const next = { ...current }; delete next[expense.id]; return next })
    router.refresh()
  }

  async function pay(expense: ExpenseRequest) {
    const defaultPayer = staffOptions.find(person => person.id !== expense.requested_by)?.id ?? ''
    const values = paymentValues[expense.id] ?? {
      accountId: financialAccounts[0]?.financial_account_id ?? '',
      amount: String(Math.max(0, Number(expense.approved_amount_xaf) - Number(expense.paid_amount_xaf))),
      date: '',
      reference: '',
      proof: '',
      paidBy: canChoosePayer ? defaultPayer : currentStaffId,
    }
    if (!values.accountId || !values.paidBy) {
      setRequestErrors(current => ({ ...current, [expense.id]: fr ? 'Choisissez un compte et un payeur.' : 'Choose a payment account and payer.' }))
      return
    }
    if (!paymentOperationIds.current[expense.id]) paymentOperationIds.current[expense.id] = crypto.randomUUID()
    const form = new FormData()
    form.set('expense_request_id', expense.id)
    form.set('financial_account_id', values.accountId)
    form.set('amount_xaf', values.amount)
    form.set('payment_date', values.date)
    form.set('reference', values.reference)
    form.set('proof_reference', values.proof)
    form.set('paid_by', values.paidBy)
    setBusyRequestId(expense.id)
    setRequestErrors(current => ({ ...current, [expense.id]: '' }))
    const result = await payExpenseRequestAction(form, paymentOperationIds.current[expense.id])
    setBusyRequestId(null)
    if (result && 'error' in result && result.error) {
      setRequestErrors(current => ({ ...current, [expense.id]: result.error! }))
      return
    }
    delete paymentOperationIds.current[expense.id]
    setPaymentValues(current => { const next = { ...current }; delete next[expense.id]; return next })
    setRequestErrors(current => { const next = { ...current }; delete next[expense.id]; return next })
    router.refresh()
  }

  return (
    <section style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '10px' }}>
        <div>
          <h3 style={{ margin: 0, fontSize: '14px' }}>{fr ? 'Demandes et paiements de dépenses' : 'Expense requests and payments'}</h3>
          <p style={{ margin: '3px 0 0', fontSize: '11px', color: 'var(--color-text-secondary)' }}>{fr ? 'Demande → approbation indépendante → paiement depuis une caisse ou directement depuis la banque.' : 'Request → independent approval → payment from a cash drawer or directly from a bank account.'}</p>
        </div>
        {canRequest && <button type="button" onClick={() => setRequestOpen(!requestOpen)} style={buttonStyle}>{requestOpen ? (fr ? 'Fermer' : 'Close') : (fr ? 'Nouvelle demande' : 'New request')}</button>}
      </div>

      {canRequest && requestOpen && (
        <form onSubmit={submitRequest} style={{ padding: '13px', border: '1px solid var(--color-border)', borderRadius: 'var(--radius-md)', background: 'var(--color-surface)', display: 'flex', flexDirection: 'column', gap: '9px' }}>
          <strong style={{ fontSize: '12px' }}>{fr ? 'Créer une demande de dépense' : 'Create an expense request'}</strong>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(180px,1fr))', gap: '9px' }}>
            <label style={{ fontSize: '10px', color: 'var(--color-text-secondary)' }}>
              {fr ? 'Catégorie comptable *' : 'Expense category *'}
              <select name="expense_account_id" required defaultValue="" style={inputStyle}>
                <option value="" disabled>{fr ? 'Choisir une catégorie' : 'Select category'}</option>
                {expenseCategories.map(category => <option key={category.id} value={category.id}>{category.account_code} · {category.account_name}</option>)}
              </select>
            </label>
            <label style={{ fontSize: '10px', color: 'var(--color-text-secondary)' }}>
              {fr ? 'Montant demandé (FCFA) *' : 'Requested amount (FCFA) *'}
              <input name="requested_amount_xaf" type="number" min="1" step="1" required style={inputStyle} />
            </label>
            <label style={{ fontSize: '10px', color: 'var(--color-text-secondary)' }}>
              {fr ? 'Fournisseur' : 'Supplier'}
              <input name="supplier_name" maxLength={120} style={inputStyle} />
            </label>
            <label style={{ fontSize: '10px', color: 'var(--color-text-secondary)' }}>
              {fr ? 'N° facture fournisseur' : 'Supplier invoice reference'}
              <input name="supplier_invoice_reference" maxLength={120} style={inputStyle} />
            </label>
            <label style={{ fontSize: '10px', color: 'var(--color-text-secondary)' }}>
              {fr ? 'Date d’échéance' : 'Due date'}
              <input name="due_date" type="date" style={inputStyle} />
            </label>
          </div>
          <label style={{ fontSize: '10px', color: 'var(--color-text-secondary)' }}>
            {fr ? 'Motif / description *' : 'Purpose / description *'}
            <textarea name="description" required minLength={5} maxLength={500} rows={2} style={inputStyle} />
          </label>
          {requestError && <p role="alert" style={{ margin: 0, color: 'var(--color-critical-text)', fontSize: '11px' }}>{requestError}</p>}
          <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
            <button type="submit" disabled={requestBusy || expenseCategories.length === 0} style={{ ...buttonStyle, background: 'var(--color-accent)', color: 'var(--color-accent-text-on)', opacity: requestBusy || expenseCategories.length === 0 ? 0.55 : 1 }}>{requestBusy ? '…' : (fr ? 'Soumettre la demande' : 'Submit request')}</button>
          </div>
        </form>
      )}

      {expenses.length === 0 ? (
        <div style={{ padding: '22px', textAlign: 'center', border: '1px dashed var(--color-border)', borderRadius: 'var(--radius-md)', color: 'var(--color-text-secondary)', fontSize: '12px' }}>{fr ? 'Aucune demande de dépense.' : 'No expense requests yet.'}</div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
          {expenses.map(expense => {
            const remaining = Math.max(0, Number(expense.approved_amount_xaf) - Number(expense.paid_amount_xaf))
            const values = paymentValues[expense.id] ?? {
              accountId: financialAccounts[0]?.financial_account_id ?? '',
              amount: String(remaining),
              date: '',
              reference: '',
              proof: '',
              paidBy: canChoosePayer ? (staffOptions.find(person => person.id !== expense.requested_by)?.id ?? '') : currentStaffId,
            }
            const decision = decisionValues[expense.id] ?? { amount: String(expense.requested_amount_xaf), note: '' }
            const canDecideThis = canApprove && expense.status === 'submitted' && expense.requested_by !== currentStaffId
            const canPayThis = canPay && ['approved','partially_paid'].includes(expense.status) && expense.requested_by !== currentStaffId && remaining > 0
            return (
              <details key={expense.id} style={{ border: '1px solid var(--color-border)', borderRadius: 'var(--radius-md)', background: 'var(--color-surface)', overflow: 'hidden' }}>
                <summary style={{ display: 'grid', gridTemplateColumns: 'minmax(150px,1.5fr) minmax(100px,1fr) auto', gap: '10px', alignItems: 'center', padding: '11px 12px', cursor: 'pointer', listStyle: 'none' }}>
                  <span>
                    <strong style={{ display: 'block', fontSize: '12px' }}>{expense.description}</strong>
                    <span style={{ display: 'block', marginTop: 3, fontSize: '10px', color: 'var(--color-text-secondary)' }}>{expense.expense_number} · {expense.expense_account_code} {expense.expense_account_name ?? ''} · {expense.requested_by_name ?? '—'}</span>
                  </span>
                  <span style={{ textAlign: 'right', fontSize: '11px', color: 'var(--color-text-secondary)' }}>
                    <strong style={{ display: 'block', color: 'var(--color-text-primary)', fontFamily: 'var(--font-mono)' }}>{money(Number(expense.paid_amount_xaf))} / {money(Number(expense.approved_amount_xaf || expense.requested_amount_xaf))}</strong>
                    {STATUS_LABELS[expense.status]?.[lang] ?? expense.status}
                  </span>
                  <span style={{ fontSize: '10px', color: 'var(--color-accent)' }}>⌄</span>
                </summary>
                <div style={{ padding: '12px', borderTop: '1px solid var(--color-border-subtle)', background: 'var(--color-bg)', display: 'flex', flexDirection: 'column', gap: '11px' }}>
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(160px,1fr))', gap: '8px', fontSize: '10px' }}>
                    <div><span style={{ color: 'var(--color-text-secondary)' }}>{fr ? 'Demandé' : 'Requested'}</span><strong style={{ display: 'block' }}>{money(Number(expense.requested_amount_xaf))}</strong></div>
                    <div><span style={{ color: 'var(--color-text-secondary)' }}>{fr ? 'Approuvé' : 'Approved'}</span><strong style={{ display: 'block' }}>{money(Number(expense.approved_amount_xaf))}</strong></div>
                    <div><span style={{ color: 'var(--color-text-secondary)' }}>{fr ? 'Payé' : 'Paid'}</span><strong style={{ display: 'block' }}>{money(Number(expense.paid_amount_xaf))}</strong></div>
                    <div><span style={{ color: 'var(--color-text-secondary)' }}>{fr ? 'Reste à payer' : 'Outstanding'}</span><strong style={{ display: 'block' }}>{money(remaining)}</strong></div>
                    <div><span style={{ color: 'var(--color-text-secondary)' }}>{fr ? 'Fournisseur' : 'Supplier'}</span><strong style={{ display: 'block' }}>{expense.supplier_name ?? '—'}</strong></div>
                    <div><span style={{ color: 'var(--color-text-secondary)' }}>{fr ? 'Facture fournisseur' : 'Supplier invoice'}</span><strong style={{ display: 'block' }}>{expense.supplier_invoice_reference ?? '—'}</strong></div>
                    <div><span style={{ color: 'var(--color-text-secondary)' }}>{fr ? 'Approuvé par' : 'Approved by'}</span><strong style={{ display: 'block' }}>{expense.approved_by_name ?? '—'}</strong></div>
                    <div><span style={{ color: 'var(--color-text-secondary)' }}>{fr ? 'Échéance' : 'Due date'}</span><strong style={{ display: 'block' }}>{expense.due_date ?? '—'}</strong></div>
                  </div>
                  {expense.approval_note && <p style={{ margin: 0, fontSize: '10px', color: 'var(--color-text-secondary)' }}>{fr ? 'Note d’approbation' : 'Approval note'}: {expense.approval_note}</p>}

                  {canDecideThis && (
                    <div style={{ padding: '10px', border: '1px solid var(--color-border)', borderRadius: 'var(--radius-sm)', background: 'var(--color-surface)', display: 'flex', flexDirection: 'column', gap: '8px' }}>
                      <strong style={{ fontSize: '11px' }}>{fr ? 'Décision du responsable' : 'Management decision'}</strong>
                      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(160px,1fr))', gap: '8px' }}>
                        <label style={{ fontSize: '10px', color: 'var(--color-text-secondary)' }}>{fr ? 'Montant approuvé (FCFA)' : 'Approved amount (FCFA)'}
                          <input type="number" min="1" step="1" value={decision.amount} onChange={e => setDecisionValues(current => ({ ...current, [expense.id]: { ...decision, amount: e.target.value } }))} style={inputStyle} />
                        </label>
                        <label style={{ fontSize: '10px', color: 'var(--color-text-secondary)' }}>{fr ? 'Commentaire / motif de rejet' : 'Note / rejection reason'}
                          <input value={decision.note} onChange={e => setDecisionValues(current => ({ ...current, [expense.id]: { ...decision, note: e.target.value } }))} maxLength={300} style={inputStyle} />
                        </label>
                      </div>
                      <div style={{ display: 'flex', gap: '7px', justifyContent: 'flex-end' }}>
                        <button type="button" disabled={busyRequestId === expense.id} onClick={() => decide(expense,'reject')} style={buttonStyle}>{fr ? 'Rejeter' : 'Reject'}</button>
                        <button type="button" disabled={busyRequestId === expense.id} onClick={() => decide(expense,'approve')} style={{ ...buttonStyle, background: 'var(--color-accent)', color: 'var(--color-accent-text-on)' }}>{fr ? 'Approuver' : 'Approve'}</button>
                      </div>
                    </div>
                  )}

                  {canPayThis && (
                    <div style={{ padding: '10px', border: '1px solid var(--color-border)', borderRadius: 'var(--radius-sm)', background: 'var(--color-surface)', display: 'flex', flexDirection: 'column', gap: '8px' }}>
                      <strong style={{ fontSize: '11px' }}>{fr ? 'Effectuer un paiement' : 'Make a payment'}</strong>
                      <p style={{ margin: 0, fontSize: '10px', color: 'var(--color-text-secondary)' }}>{fr ? 'Vous pouvez payer une partie depuis la caisse puis le solde directement depuis la banque, ou fractionner entre plusieurs comptes.' : 'Pay part from the cash drawer and the balance directly from the bank, or split across multiple accounts.'}</p>
                      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(160px,1fr))', gap: '8px' }}>
                        <label style={{ fontSize: '10px', color: 'var(--color-text-secondary)' }}>{fr ? 'Compte source *' : 'Payment source *'}
                          <select value={values.accountId} onChange={e => setPaymentValues(current => ({ ...current, [expense.id]: { ...values, accountId: e.target.value } }))} style={inputStyle}>
                            <option value="">{fr ? 'Choisir un compte' : 'Select account'}</option>
                            {financialAccounts.map(account => <option key={account.financial_account_id} value={account.financial_account_id}>{account.name} · {KIND_LABELS[account.account_kind]?.[lang] ?? account.account_kind} · {money(Number(account.book_balance_xaf))}</option>)}
                          </select>
                        </label>
                        <label style={{ fontSize: '10px', color: 'var(--color-text-secondary)' }}>{fr ? 'Montant à payer (FCFA) *' : 'Payment amount (FCFA) *'}
                          <input type="number" min="1" max={remaining} step="1" value={values.amount} onChange={e => setPaymentValues(current => ({ ...current, [expense.id]: { ...values, amount: e.target.value } }))} style={inputStyle} />
                        </label>
                        <label style={{ fontSize: '10px', color: 'var(--color-text-secondary)' }}>{fr ? 'Date de paiement *' : 'Payment date *'}
                          <input type="date" value={values.date} onChange={e => setPaymentValues(current => ({ ...current, [expense.id]: { ...values, date: e.target.value } }))} style={inputStyle} />
                        </label>
                        {canChoosePayer ? (
                          <label style={{ fontSize: '10px', color: 'var(--color-text-secondary)' }}>{fr ? 'Payé par *' : 'Paid by *'}
                            <select value={values.paidBy} onChange={e => setPaymentValues(current => ({ ...current, [expense.id]: { ...values, paidBy: e.target.value } }))} style={inputStyle}>
                              <option value="">{fr ? 'Choisir un payeur' : 'Select payer'}</option>
                              {staffOptions.filter(person => person.id !== expense.requested_by).map(person => <option key={person.id} value={person.id}>{person.full_name}</option>)}
                            </select>
                          </label>
                        ) : (
                          <div style={{ fontSize: '10px', color: 'var(--color-text-secondary)' }}>{fr ? 'Payé par (vous)' : 'Paid by (you)'}<strong style={{ display: 'block', color: 'var(--color-text-primary)' }}>{staffOptions.find(person => person.id === currentStaffId)?.full_name ?? '—'}</strong></div>
                        )}
                        <label style={{ fontSize: '10px', color: 'var(--color-text-secondary)' }}>{fr ? 'Référence paiement' : 'Payment reference'}
                          <input value={values.reference} onChange={e => setPaymentValues(current => ({ ...current, [expense.id]: { ...values, reference: e.target.value } }))} maxLength={120} style={inputStyle} />
                        </label>
                        <label style={{ fontSize: '10px', color: 'var(--color-text-secondary)' }}>{fr ? 'Référence preuve / reçu' : 'Proof / receipt reference'}
                          <input value={values.proof} onChange={e => setPaymentValues(current => ({ ...current, [expense.id]: { ...values, proof: e.target.value } }))} maxLength={180} style={inputStyle} />
                        </label>
                      </div>
                      <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
                        <button type="button" disabled={busyRequestId === expense.id || financialAccounts.length === 0} onClick={() => pay(expense)} style={{ ...buttonStyle, background: 'var(--color-accent)', color: 'var(--color-accent-text-on)', opacity: busyRequestId === expense.id || financialAccounts.length === 0 ? 0.55 : 1 }}>{busyRequestId === expense.id ? '…' : (fr ? 'Enregistrer le paiement' : 'Record payment')}</button>
                      </div>
                    </div>
                  )}

                  {requestErrors[expense.id] && <p role="alert" style={{ margin: 0, color: 'var(--color-critical-text)', fontSize: '10px' }}>{requestErrors[expense.id]}</p>}

                  <div>
                    <strong style={{ display: 'block', marginBottom: '6px', fontSize: '11px' }}>{fr ? 'Historique des paiements' : 'Payment history'}</strong>
                    {expense.payments.length === 0 ? (
                      <p style={{ margin: 0, fontSize: '10px', color: 'var(--color-text-secondary)' }}>{fr ? 'Aucun paiement enregistré.' : 'No payments recorded.'}</p>
                    ) : (
                      <div style={{ border: '1px solid var(--color-border)', borderRadius: 'var(--radius-sm)', overflow: 'hidden' }}>
                        {expense.payments.map((payment,index) => (
                          <div key={payment.id} style={{ display: 'grid', gridTemplateColumns: 'minmax(150px,1fr) auto', gap: '10px', padding: '8px 9px', borderBottom: index < expense.payments.length - 1 ? '1px solid var(--color-border-subtle)' : 'none', fontSize: '10px' }}>
                            <div>
                              <strong>{financialAccounts.find(a => a.financial_account_id === payment.financial_account_id)?.name ?? '—'} · {payment.payment_date}</strong>
                              <span style={{ display: 'block', color: 'var(--color-text-secondary)', marginTop: 2 }}>{fr ? 'Payé par' : 'Paid by'}: {payment.paid_by_name ?? '—'} · {fr ? 'Saisi par' : 'Recorded by'}: {payment.created_by_name ?? '—'} · {payment.reference ?? payment.proof_reference ?? '—'}</span>
                              <span style={{ display: 'block', color: 'var(--color-text-secondary)', marginTop: 2, fontFamily: 'var(--font-mono)' }}>{fr ? 'Écriture' : 'Journal'}: {payment.journal_entry_id}</span>
                            </div>
                            <strong style={{ fontFamily: 'var(--font-mono)' }}>{money(Number(payment.amount_xaf))}</strong>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              </details>
            )
          })}
        </div>
      )}
    </section>
  )
}
