'use client'

import { useRef, useState, type FormEvent, type CSSProperties } from 'react'
import { useRouter } from 'next/navigation'
import { createFinancialAccountAction, transferFinancialFundsAction, setFinancialAccountDefaultAction, processPendingFinancePostingsAction } from '@/lib/actions/finance'

type FinancialAccount = {
  financial_account_id: string
  name: string
  account_kind: string
  institution_name: string | null
  masked_identifier: string | null
  book_balance_xaf: number
  allow_negative_balance: boolean
  is_default: boolean
}

type LedgerAccount = { id: string; account_code: string; account_name: string; system_key: string }
type FinancialTransfer = { id: string; transfer_number: string; from_financial_account_id: string; to_financial_account_id: string; amount_xaf: number; transfer_date: string; reference: string | null; description: string; journal_entry_id: string; created_at: string; created_by_name?: string | null }
type PostingQueueItem = { id: string; status: string; reason: string | null; payment_id: string; operation_type: string; created_at: string }

const KIND_LABELS: Record<string, { en: string; fr: string }> = {
  bank: { en: 'Bank account', fr: 'Compte bancaire' },
  cash_drawer: { en: 'Cash drawer', fr: 'Caisse' },
  petty_cash: { en: 'Petty cash', fr: 'Petite caisse' },
  mtn_momo: { en: 'MTN Mobile Money', fr: 'MTN Mobile Money' },
  orange_money: { en: 'Orange Money', fr: 'Orange Money' },
  other_wallet: { en: 'Other wallet', fr: 'Autre portefeuille' },
}

export default function FinanceAccountsPanel({
  accounts,
  ledgerAccounts,
  transfers,
  postingQueue,
  lang = 'fr',
  canManage = false,
}: {
  accounts: FinancialAccount[]
  ledgerAccounts: LedgerAccount[]
  transfers: FinancialTransfer[]
  postingQueue: PostingQueueItem[]
  lang?: 'fr' | 'en'
  canManage?: boolean
}) {
  const router = useRouter()
  const [formOpen, setFormOpen] = useState(accounts.length === 0 && canManage)
  const [transferOpen, setTransferOpen] = useState(false)
  const [transferBusy, setTransferBusy] = useState(false)
  const [transferError, setTransferError] = useState<string | null>(null)
  const [expandedTransferId, setExpandedTransferId] = useState<string | null>(null)
  const [defaultBusyId, setDefaultBusyId] = useState<string | null>(null)
  const [postingBusy, setPostingBusy] = useState(false)
  const [postingMessage, setPostingMessage] = useState<string | null>(null)
  const [postingError, setPostingError] = useState<string | null>(null)
  const [accountKind, setAccountKind] = useState('bank')
  const [openingBalance, setOpeningBalance] = useState('0')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const operationId = useRef<string | null>(null)
  const transferOperationId = useRef<string | null>(null)
  const fr = lang === 'fr'
  const locale = fr ? 'fr-FR' : 'en-US'

  const ledgerKeyByKind: Record<string, string> = {
    cash_drawer: 'cash_on_hand',
    petty_cash: 'cash_on_hand',
    bank: 'bank_accounts',
    mtn_momo: 'mtn_momo',
    orange_money: 'orange_money',
    other_wallet: 'other_wallets',
  }
  const selectedLedger = ledgerAccounts.find(account => account.system_key === ledgerKeyByKind[accountKind])

  const bankTotal = accounts.filter(a => a.account_kind === 'bank').reduce((sum, a) => sum + Number(a.book_balance_xaf ?? 0), 0)
  const cashTotal = accounts.filter(a => ['cash_drawer', 'petty_cash'].includes(a.account_kind)).reduce((sum, a) => sum + Number(a.book_balance_xaf ?? 0), 0)
  const mobileTotal = accounts.filter(a => ['mtn_momo', 'orange_money', 'other_wallet'].includes(a.account_kind)).reduce((sum, a) => sum + Number(a.book_balance_xaf ?? 0), 0)
  const total = bankTotal + cashTotal + mobileTotal
  const money = (amount: number) => `${amount.toLocaleString(locale)} FCFA`

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = event.currentTarget
    setError(null)
    if (!selectedLedger) {
      setError(fr ? 'Le compte du grand livre correspondant est introuvable.' : 'The matching general-ledger account is unavailable.')
      return
    }
    if (!operationId.current) operationId.current = crypto.randomUUID()
    setBusy(true)
    const result = await createFinancialAccountAction(new FormData(form), operationId.current)
    setBusy(false)
    if (result && 'error' in result && result.error) {
      setError(result.error)
      return
    }
    operationId.current = null
    form.reset()
    setOpeningBalance('0')
    setAccountKind('bank')
    setFormOpen(false)
    router.refresh()
  }

  async function submitTransfer(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = event.currentTarget
    setTransferError(null)
    if (accounts.length < 2) {
      setTransferError(fr ? 'Ajoutez au moins deux comptes financiers.' : 'Add at least two financial accounts first.')
      return
    }
    if (!transferOperationId.current) transferOperationId.current = crypto.randomUUID()
    setTransferBusy(true)
    const result = await transferFinancialFundsAction(new FormData(form), transferOperationId.current)
    setTransferBusy(false)
    if (result && 'error' in result && result.error) {
      setTransferError(result.error)
      return
    }
    transferOperationId.current = null
    form.reset()
    setTransferOpen(false)
    router.refresh()
  }

  const accountNameById = new Map(accounts.map(account => [account.financial_account_id, account.name]))

  async function setDefaultAccount(accountId: string) {
    setDefaultBusyId(accountId)
    setPostingError(null)
    const result = await setFinancialAccountDefaultAction(accountId)
    setDefaultBusyId(null)
    if (result && 'error' in result && result.error) {
      setPostingError(result.error)
      return
    }
    router.refresh()
  }

  async function retryPendingPostings() {
    setPostingBusy(true)
    setPostingError(null)
    setPostingMessage(null)
    const result = await processPendingFinancePostingsAction()
    setPostingBusy(false)
    if (result && 'error' in result && result.error) {
      setPostingError(result.error)
      return
    }
    if (result && 'processedCount' in result) {
      setPostingMessage(fr
        ? `${result.processedCount} écritures traitées ; ${result.stillPendingCount} encore en attente.`
        : `${result.processedCount} postings processed; ${result.stillPendingCount} still pending.`)
    }
    router.refresh()
  }

  const inputStyle: CSSProperties = {
    width: '100%', boxSizing: 'border-box', padding: '8px 10px',
    border: '1px solid var(--color-border)', borderRadius: 'var(--radius-sm)',
    background: 'var(--color-bg)', color: 'var(--color-text-primary)', font: 'inherit', fontSize: '12px',
  }
  const buttonStyle: CSSProperties = {
    padding: '7px 10px', border: '1px solid var(--color-border)',
    borderRadius: 'var(--radius-sm)', background: 'var(--color-surface)',
    color: 'var(--color-text-primary)', cursor: 'pointer', fontSize: '11px',
  }

  return (
    <section style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(145px,1fr))', gap: '9px' }}>
        {[
          { label: fr ? 'Banques' : 'Bank book balance', value: bankTotal },
          { label: fr ? 'Caisses' : 'Cash book balance', value: cashTotal },
          { label: fr ? 'Mobile Money' : 'Mobile money balance', value: mobileTotal },
          { label: fr ? 'Total des comptes' : 'Total book balance', value: total },
        ].map((item, index) => (
          <div key={item.label} style={{ padding: '12px', border: '1px solid var(--color-border)', borderRadius: 'var(--radius-md)', background: 'var(--color-surface)' }}>
            <p style={{ margin: 0, fontSize: '10px', color: 'var(--color-text-secondary)' }}>{item.label}</p>
            <p style={{ margin: '5px 0 0', fontSize: '17px', fontWeight: 700, fontFamily: 'var(--font-mono)' }}>{money(item.value)}</p>
          </div>
        ))}
      </div>

      <div style={{ padding: '10px 12px', borderRadius: 'var(--radius-sm)', background: 'var(--color-bg)', color: 'var(--color-text-secondary)', fontSize: '11px' }}>
        {fr
          ? 'Soldes comptables issus des écritures validées, pas encore rapprochés des relevés bancaires. Les paiements historiques antérieurs à l’activation du grand livre ne sont pas recréés automatiquement : le solde initial doit refléter les fonds réels à la date de bascule. Les nouvelles collectes sont comptabilisées automatiquement lorsqu’un compte par défaut est configuré.'
          : 'Book balances from posted journal entries; they are not yet reconciled to bank statements. Historical payments before ledger activation are not automatically back-posted: opening balances must reflect actual funds on the cutover date. New collections post automatically once a default account is configured.'}
      </div>

      {(postingQueue.length > 0 || postingMessage || postingError) && (
        <div style={{ padding: '11px 12px', border: '1px solid var(--color-border)', borderRadius: 'var(--radius-md)', background: 'var(--color-surface)', display: 'flex', flexDirection: 'column', gap: '7px' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px' }}>
            <strong style={{ fontSize: '11px' }}>{fr ? 'Collectes à comptabiliser / à vérifier' : 'Collections awaiting ledger posting / review'}</strong>
            {canManage && postingQueue.some(item => item.status === 'pending') && <button type="button" onClick={retryPendingPostings} disabled={postingBusy} style={{ ...buttonStyle, opacity: postingBusy ? 0.55 : 1 }}>{postingBusy ? '…' : (fr ? 'Réessayer' : 'Retry pending')}</button>}
          </div>
          <p style={{ margin: 0, fontSize: '10px', color: 'var(--color-text-secondary)' }}>
            {fr
              ? `${postingQueue.filter(item => item.status === 'pending').length} en attente · ${postingQueue.filter(item => item.status === 'held').length} bloquées pour vérification.`
              : `${postingQueue.filter(item => item.status === 'pending').length} pending · ${postingQueue.filter(item => item.status === 'held').length} held for review.`}
          </p>
          {postingQueue.slice(0,5).map(item => (
            <div key={item.id} style={{ fontSize: '10px', borderTop: '1px solid var(--color-border-subtle)', paddingTop: '6px' }}>
              <strong>{item.status.toUpperCase()} · {item.operation_type}</strong>
              <span style={{ display: 'block', color: 'var(--color-text-secondary)', overflowWrap: 'anywhere' }}>{item.reason ?? item.payment_id}</span>
            </div>
          ))}
          {postingMessage && <p style={{ margin: 0, fontSize: '10px', color: 'var(--color-text-secondary)' }}>{postingMessage}</p>}
          {postingError && <p role="alert" style={{ margin: 0, fontSize: '10px', color: 'var(--color-critical-text)' }}>{postingError}</p>}
        </div>
      )}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '10px' }}>
        <div>
          <h3 style={{ margin: 0, fontSize: '14px' }}>{fr ? 'Comptes financiers' : 'Financial accounts'}</h3>
          <p style={{ margin: '3px 0 0', fontSize: '11px', color: 'var(--color-text-secondary)' }}>{fr ? 'Banques, caisses et portefeuilles mobiles.' : 'Bank accounts, cash drawers and mobile wallets.'}</p>
        </div>
        {canManage && <button type="button" onClick={() => setFormOpen(!formOpen)} style={{ padding: '7px 11px', border: '1px solid var(--color-border)', borderRadius: 'var(--radius-sm)', background: 'var(--color-surface)', color: 'var(--color-text-primary)', cursor: 'pointer', fontSize: '11px' }}>{formOpen ? (fr ? 'Fermer' : 'Close') : (fr ? 'Ajouter un compte' : 'Add account')}</button>}
      </div>

      {formOpen && canManage && (
        <form onSubmit={submit} style={{ padding: '13px', border: '1px solid var(--color-border)', borderRadius: 'var(--radius-md)', background: 'var(--color-surface)', display: 'flex', flexDirection: 'column', gap: '10px' }}>
          <strong style={{ fontSize: '13px' }}>{fr ? 'Nouveau compte financier' : 'New financial account'}</strong>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(190px,1fr))', gap: '9px' }}>
            <label style={{ fontSize: '11px', color: 'var(--color-text-secondary)' }}>
              {fr ? 'Nom du compte *' : 'Account name *'}
              <input name="name" required minLength={2} maxLength={100} placeholder={fr ? 'Ex. Compte bancaire principal' : 'e.g. Main bank account'} style={inputStyle} />
            </label>
            <label style={{ fontSize: '11px', color: 'var(--color-text-secondary)' }}>
              {fr ? 'Type de compte *' : 'Account type *'}
              <select name="account_kind" value={accountKind} onChange={e => setAccountKind(e.target.value)} style={inputStyle}>
                <option value="bank">{fr ? 'Compte bancaire' : 'Bank account'}</option>
                <option value="cash_drawer">{fr ? 'Caisse' : 'Cash drawer'}</option>
                <option value="petty_cash">{fr ? 'Petite caisse' : 'Petty cash'}</option>
                <option value="mtn_momo">MTN Mobile Money</option>
                <option value="orange_money">Orange Money</option>
                <option value="other_wallet">{fr ? 'Autre portefeuille' : 'Other wallet'}</option>
              </select>
            </label>
            {accountKind === 'bank' && (
              <label style={{ fontSize: '11px', color: 'var(--color-text-secondary)' }}>
                {fr ? 'Banque *' : 'Bank *'}
                <input name="institution_name" required maxLength={100} placeholder="Ex. Afriland First Bank" style={inputStyle} />
              </label>
            )}
            <label style={{ fontSize: '11px', color: 'var(--color-text-secondary)' }}>
              {fr ? 'Titulaire du compte' : 'Account holder'}
              <input name="account_holder_name" maxLength={100} style={inputStyle} />
            </label>
            <label style={{ fontSize: '11px', color: 'var(--color-text-secondary)' }}>
              {fr ? 'Identifiant masqué (4 derniers chiffres)' : 'Masked identifier (last 4 digits)'}
              <input name="masked_identifier" maxLength={40} placeholder="••••1234" style={inputStyle} />
            </label>
            <label style={{ fontSize: '11px', color: 'var(--color-text-secondary)' }}>
              {fr ? 'Solde initial (FCFA)' : 'Opening balance (FCFA)'}
              <input name="opening_balance_xaf" type="number" min="0" step="1" value={openingBalance} onChange={e => setOpeningBalance(e.target.value)} required style={inputStyle} />
            </label>
            {Number(openingBalance) > 0 && (
              <>
                <label style={{ fontSize: '11px', color: 'var(--color-text-secondary)' }}>
                  {fr ? 'Date du solde initial *' : 'Opening balance date *'}
                  <input name="opening_balance_date" type="date" required style={inputStyle} />
                </label>
                <label style={{ fontSize: '11px', color: 'var(--color-text-secondary)' }}>
                  {fr ? 'Référence / preuve *' : 'Statement / evidence reference *'}
                  <input name="opening_balance_reference" required maxLength={180} placeholder={fr ? 'Référence du relevé bancaire' : 'Bank statement reference'} style={inputStyle} />
                </label>
              </>
            )}
          </div>
          <label style={{ fontSize: '11px', color: 'var(--color-text-secondary)' }}>
            {fr ? 'Notes' : 'Notes'}
            <textarea name="notes" rows={2} maxLength={500} style={inputStyle} />
          </label>
          <p style={{ margin: 0, fontSize: '10px', color: 'var(--color-text-secondary)' }}>
            {fr ? 'Seuls les quatre derniers chiffres de l’identifiant seront conservés. Le solde initial génère une écriture d’ouverture traçable.' : 'Only the last four identifier digits are stored. An opening balance creates a traceable opening journal entry.'}
          </p>
          {error && <p role="alert" style={{ margin: 0, color: 'var(--color-critical-text)', fontSize: '11px' }}>{error}</p>}
          <div style={{ display: 'flex', gap: '8px', justifyContent: 'flex-end' }}>
            <button type="button" onClick={() => { setFormOpen(false); setError(null) }} disabled={busy} style={{ padding: '8px 12px', border: '1px solid var(--color-border)', borderRadius: 'var(--radius-sm)', background: 'transparent', color: 'var(--color-text-primary)', cursor: 'pointer', fontSize: '11px' }}>{fr ? 'Annuler' : 'Cancel'}</button>
            <button type="submit" disabled={busy || !selectedLedger} style={{ padding: '8px 12px', border: 0, borderRadius: 'var(--radius-sm)', background: 'var(--color-accent)', color: 'var(--color-accent-text-on)', cursor: 'pointer', opacity: busy || !selectedLedger ? 0.55 : 1, fontSize: '11px' }}>{busy ? '…' : (fr ? 'Créer le compte' : 'Create account')}</button>
          </div>
        </form>
      )}

      {accounts.length === 0 ? (
        <div style={{ padding: '22px', textAlign: 'center', border: '1px dashed var(--color-border)', borderRadius: 'var(--radius-md)', color: 'var(--color-text-secondary)', fontSize: '12px' }}>
          {fr ? 'Aucun compte financier configuré. Ajoutez les comptes réels du centre et vérifiez chaque solde initial.' : 'No financial accounts configured. Add the clinic’s actual accounts and verify each opening balance.'}
        </div>
      ) : (
        <div style={{ border: '1px solid var(--color-border)', borderRadius: 'var(--radius-md)', overflow: 'hidden', background: 'var(--color-surface)' }}>
          {accounts.map((account, index) => (
            <div key={account.financial_account_id} style={{ display: 'grid', gridTemplateColumns: 'minmax(150px,1.4fr) minmax(100px,1fr) auto auto', gap: '10px', alignItems: 'center', padding: '11px 13px', borderBottom: index < accounts.length - 1 ? '1px solid var(--color-border-subtle)' : 'none' }}>
              <div>
                <strong style={{ display: 'block', fontSize: '12px' }}>{account.name} {account.is_default && <span style={{ color: 'var(--color-accent)', fontSize: '9px' }}>· {fr ? 'PAR DÉFAUT' : 'DEFAULT'}</span>}</strong>
                <span style={{ display: 'block', marginTop: '3px', fontSize: '10px', color: 'var(--color-text-secondary)' }}>
                  {KIND_LABELS[account.account_kind]?.[lang] ?? account.account_kind}
                  {account.institution_name ? ` · ${account.institution_name}` : ''}
                  {account.masked_identifier ? ` · ${account.masked_identifier}` : ''}
                </span>
              </div>
              <span style={{ textAlign: 'right', fontSize: '12px', fontFamily: 'var(--font-mono)', fontWeight: 650 }}>{money(Number(account.book_balance_xaf ?? 0))}</span>
              <span style={{ fontSize: '10px', color: 'var(--color-text-secondary)' }}>{fr ? 'Solde comptable' : 'Book balance'}</span>
              {canManage && !account.is_default && <button type="button" disabled={defaultBusyId === account.financial_account_id} onClick={() => setDefaultAccount(account.financial_account_id)} style={{ ...buttonStyle, padding: '5px 7px', opacity: defaultBusyId === account.financial_account_id ? 0.55 : 1 }}>{fr ? 'Définir par défaut' : 'Set default'}</button>}
            </div>
          ))}
        </div>
      )}

      {accounts.length >= 2 && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '10px' }}>
            <div>
              <h3 style={{ margin: 0, fontSize: '14px' }}>{fr ? 'Transferts entre comptes' : 'Transfers between accounts'}</h3>
              <p style={{ margin: '3px 0 0', fontSize: '11px', color: 'var(--color-text-secondary)' }}>{fr ? 'Dépôts en banque, retraits vers la caisse et transferts Mobile Money.' : 'Bank deposits, withdrawals to cashiers and mobile-money transfers.'}</p>
            </div>
            {canManage && <button type="button" onClick={() => setTransferOpen(!transferOpen)} style={{ padding: '7px 11px', border: '1px solid var(--color-border)', borderRadius: 'var(--radius-sm)', background: 'var(--color-surface)', color: 'var(--color-text-primary)', cursor: 'pointer', fontSize: '11px' }}>
              {transferOpen ? (fr ? 'Fermer' : 'Close') : (fr ? 'Nouveau transfert' : 'New transfer')}
            </button>}
          </div>

          {canManage && transferOpen && (
            <form onSubmit={submitTransfer} style={{ padding: '13px', border: '1px solid var(--color-border)', borderRadius: 'var(--radius-md)', background: 'var(--color-surface)', display: 'flex', flexDirection: 'column', gap: '10px' }}>
              <strong style={{ fontSize: '13px' }}>{fr ? 'Enregistrer un mouvement de fonds' : 'Record a funds movement'}</strong>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(190px,1fr))', gap: '9px' }}>
                <label style={{ fontSize: '11px', color: 'var(--color-text-secondary)' }}>
                  {fr ? 'Compte source *' : 'From account *'}
                  <select name="from_financial_account_id" required style={inputStyle} defaultValue="">
                    <option value="" disabled>{fr ? 'Choisir le compte source' : 'Select source account'}</option>
                    {accounts.map(account => <option key={account.financial_account_id} value={account.financial_account_id}>{account.name} · {KIND_LABELS[account.account_kind]?.[lang] ?? account.account_kind}</option>)}
                  </select>
                </label>
                <label style={{ fontSize: '11px', color: 'var(--color-text-secondary)' }}>
                  {fr ? 'Compte destinataire *' : 'To account *'}
                  <select name="to_financial_account_id" required style={inputStyle} defaultValue="">
                    <option value="" disabled>{fr ? 'Choisir le compte destinataire' : 'Select destination account'}</option>
                    {accounts.map(account => <option key={account.financial_account_id} value={account.financial_account_id}>{account.name} · {KIND_LABELS[account.account_kind]?.[lang] ?? account.account_kind}</option>)}
                  </select>
                </label>
                <label style={{ fontSize: '11px', color: 'var(--color-text-secondary)' }}>
                  {fr ? 'Montant (FCFA) *' : 'Amount (FCFA) *'}
                  <input name="amount_xaf" type="number" min="1" step="1" required style={inputStyle} />
                </label>
                <label style={{ fontSize: '11px', color: 'var(--color-text-secondary)' }}>
                  {fr ? 'Date du transfert *' : 'Transfer date *'}
                  <input name="transfer_date" type="date" required style={inputStyle} />
                </label>
                <label style={{ fontSize: '11px', color: 'var(--color-text-secondary)' }}>
                  {fr ? 'Référence (bordereau / reçu)' : 'Reference (deposit slip / receipt)'}
                  <input name="reference" maxLength={120} style={inputStyle} />
                </label>
              </div>
              <label style={{ fontSize: '11px', color: 'var(--color-text-secondary)' }}>
                {fr ? 'Motif du transfert *' : 'Transfer description *'}
                <input name="description" required minLength={5} maxLength={300} placeholder={fr ? 'Ex. Dépôt des recettes du 23/12' : 'e.g. Deposit of 23 Dec collections'} style={inputStyle} />
              </label>
              <p style={{ margin: 0, fontSize: '10px', color: 'var(--color-text-secondary)' }}>
                {fr ? 'Le compte source doit disposer du solde nécessaire. Le transfert débite un compte et crédite l’autre sans créer de recette ni de dépense.' : 'The source account must have sufficient funds. A transfer debits one account and credits the other; it does not create income or an expense.'}
              </p>
              {transferError && <p role="alert" style={{ margin: 0, color: 'var(--color-critical-text)', fontSize: '11px' }}>{transferError}</p>}
              <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
                <button type="submit" disabled={transferBusy} style={{ padding: '8px 12px', border: 0, borderRadius: 'var(--radius-sm)', background: 'var(--color-accent)', color: 'var(--color-accent-text-on)', cursor: 'pointer', fontSize: '11px', opacity: transferBusy ? 0.55 : 1 }}>
                  {transferBusy ? '…' : (fr ? 'Enregistrer le transfert' : 'Record transfer')}
                </button>
              </div>
            </form>
          )}

          {transfers.length > 0 && (
            <div style={{ border: '1px solid var(--color-border)', borderRadius: 'var(--radius-md)', overflow: 'hidden', background: 'var(--color-surface)' }}>
              <div style={{ padding: '8px 12px', fontSize: '10px', textTransform: 'uppercase', color: 'var(--color-text-secondary)', borderBottom: '1px solid var(--color-border-subtle)' }}>{fr ? 'Transferts récents' : 'Recent transfers'}</div>
              {transfers.map((transfer, index) => {
                const expanded = expandedTransferId === transfer.id
                return (
                  <div key={transfer.id} style={{ borderBottom: index < transfers.length - 1 ? '1px solid var(--color-border-subtle)' : 'none' }}>
                    <button type="button" aria-expanded={expanded} onClick={() => setExpandedTransferId(expanded ? null : transfer.id)} style={{ width: '100%', display: 'grid', gridTemplateColumns: 'minmax(150px,1.5fr) auto', gap: '10px', padding: '9px 12px', alignItems: 'center', border: 0, background: expanded ? 'var(--color-bg)' : 'transparent', color: 'var(--color-text-primary)', textAlign: 'left', cursor: 'pointer', font: 'inherit' }}>
                      <div>
                        <strong style={{ display: 'block', fontSize: '11px' }}>{accountNameById.get(transfer.from_financial_account_id) ?? '—'} → {accountNameById.get(transfer.to_financial_account_id) ?? '—'}</strong>
                        <span style={{ display: 'block', marginTop: 2, fontSize: '10px', color: 'var(--color-text-secondary)' }}>{transfer.transfer_date} · {transfer.description} · {transfer.transfer_number}</span>
                      </div>
                      <strong style={{ fontSize: '12px', fontFamily: 'var(--font-mono)' }}>{money(Number(transfer.amount_xaf))} <span style={{ color: 'var(--color-accent)', fontSize: '10px' }}>{expanded ? '↑' : '↓'}</span></strong>
                    </button>
                    {expanded && (
                      <div style={{ padding: '9px 12px 12px', background: 'var(--color-bg)', fontSize: '10px', display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(180px,1fr))', gap: '8px' }}>
                        <div><span style={{ color: 'var(--color-text-secondary)' }}>{fr ? 'Identifiant du transfert' : 'Transfer ID'}</span><strong style={{ display: 'block', fontFamily: 'var(--font-mono)', overflowWrap: 'anywhere' }}>{transfer.id}</strong></div>
                        <div><span style={{ color: 'var(--color-text-secondary)' }}>{fr ? 'Enregistré par' : 'Recorded by'}</span><strong style={{ display: 'block' }}>{transfer.created_by_name ?? '—'}</strong></div>
                        <div><span style={{ color: 'var(--color-text-secondary)' }}>{fr ? 'Écriture comptable' : 'Journal entry'}</span><strong style={{ display: 'block', fontFamily: 'var(--font-mono)', overflowWrap: 'anywhere' }}>{transfer.journal_entry_id}</strong></div>
                        <div><span style={{ color: 'var(--color-text-secondary)' }}>{fr ? 'Référence bancaire / reçu' : 'Bank / receipt reference'}</span><strong style={{ display: 'block' }}>{transfer.reference ?? '—'}</strong></div>
                        <div><span style={{ color: 'var(--color-text-secondary)' }}>{fr ? 'Date et heure de saisie' : 'Recorded at'}</span><strong style={{ display: 'block' }}>{new Date(transfer.created_at).toLocaleString(locale)}</strong></div>
                      </div>
                    )}
                  </div>
                )
              })}
            </div>
          )}
        </div>
      )}
    </section>
  )
}
