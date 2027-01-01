// app/(authenticated)/billing/page.tsx
import Link from 'next/link'
import { createClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { getCurrentStaff } from '@/lib/auth/getCurrentStaff'
import { StatCard, StatCardRow } from '@/components/dashboard/StatCard'
import OpenShiftForm from '@/components/OpenShiftForm'
import CloseShiftForm from '@/components/CloseShiftForm'
import BillingTabs from '@/components/BillingTabs'
import InvestigationBillingQueue from '@/components/InvestigationBillingQueue'
import CashierCollectForm from '@/components/CashierCollectForm'
import DiscountApprovalRow from '@/components/DiscountApprovalRow'
import ShiftVarianceRow from '@/components/ShiftVarianceRow'
import PatientAccountTab from '@/components/PatientAccountTab'
import InsuranceTab from '@/components/InsuranceTab'
import InsuranceAgingReport from '@/components/InsuranceAgingReport'
import LegacyPaymentReconciliation from '@/components/LegacyPaymentReconciliation'
import BusinessDayClosePanel from '@/components/BusinessDayClosePanel'
import PaymentTransactionList from '@/components/PaymentTransactionList'
import PaymentCorrectionControls from '@/components/PaymentCorrectionControls'
import FinanceAccountsPanel from '@/components/FinanceAccountsPanel'
import FinanceExpensesPanel from '@/components/FinanceExpensesPanel'
import BankReconciliationPanel from '@/components/BankReconciliationPanel'

export default async function BillingPage() {
  const staff = await getCurrentStaff()
  const lang = staff.preferredLanguage
  const locale = lang === 'fr' ? 'fr-FR' : 'en-US'
  const supabase = await createClient()

  const rpcErrors: string[] = []

  const { data: queueRows, error: queueError } = await supabase.rpc('cashier_queue_summary', { p_clinic_id: staff.clinicId })
  if (queueError) rpcErrors.push(`cashier_queue_summary: ${queueError.message}`)

  // Confirmed via create_payment's actual source: cashier_shifts uses a
  // status column ('open'/closed), not a closed_at timestamp — my
  // earlier guess was wrong, fixed now that the real function body
  // revealed the actual column.
  const { data: currentShift, error: shiftError } = await supabase
    .from('cashier_shifts')
    .select('id, opening_cash_xaf, opened_at')
    .eq('clinic_id', staff.clinicId)
    .eq('staff_id', staff.staffId)
    .eq('status', 'open')
    .maybeSingle()
  if (shiftError) rpcErrors.push(`cashier_shifts lookup: ${shiftError.message}`)

  // Doctor-ordered investigations awaiting a cashier's selection and bill preparation.
  // Keep this queue clinic-scoped and exclude completed/cancelled items.
  const { data: pendingLabItems, error: pendingLabItemsError } = await supabase
    .from('lab_order_items')
    .select('id,item_type,status,billing_status,service_charge_id,lab_panel_id,lab_test_catalog_id,external_test_name,service_charges(amount_xaf,patient_portion_xaf,patient_paid_xaf,payment_reconciliation_required),lab_panels(name_fr,name_en),lab_test_catalog(name_fr,name_en),lab_orders!inner(id,visit_id,clinic_id,billing_mode,ordered_at,visits!inner(id,is_emergency,patients!inner(id,full_name,patient_code)))')
    .eq('clinic_id', staff.clinicId)
    .eq('status', 'pending')
    .in('billing_status', ['pending_payment', 'deferred'])
    .order('created_at', { ascending: true })
  if (pendingLabItemsError) rpcErrors.push(`pending investigation billing queue: ${pendingLabItemsError.message}`)

  const pendingLabChargeIds = [...new Set((pendingLabItems ?? []).map((item: any) => item.service_charge_id).filter(Boolean))]
  const { data: preparedLabInvoiceItems, error: preparedLabInvoiceItemsError } = pendingLabChargeIds.length
    ? await supabase.from('invoice_items').select('service_charge_id,invoices!inner(status)').in('service_charge_id', pendingLabChargeIds).in('invoices.status', ['unpaid', 'partial'])
    : { data: [], error: null }
  if (preparedLabInvoiceItemsError) rpcErrors.push(`prepared investigation invoice lookup: ${preparedLabInvoiceItemsError.message}`)
  const alreadyInvoicedLabChargeIds = new Set((preparedLabInvoiceItems ?? []).map((item: any) => item.service_charge_id))

  const [{ data: labTestPrices }, { data: labPanelPrices }] = await Promise.all([
    supabase.from('clinic_lab_tests').select('id,price_xaf').eq('clinic_id', staff.clinicId).eq('is_active', true),
    supabase.from('clinic_lab_panels').select('id,price_xaf').eq('clinic_id', staff.clinicId).eq('is_active', true),
  ])
  const labTestPriceById = new Map((labTestPrices ?? []).map((row: any) => [row.id, Number(row.price_xaf ?? 0)]))
  const labPanelPriceById = new Map((labPanelPrices ?? []).map((row: any) => [row.id, Number(row.price_xaf ?? 0)]))
  const investigationRowsByVisit = new Map<string, any>()
  for (const item of (pendingLabItems ?? []) as any[]) {
    const order = Array.isArray(item.lab_orders) ? item.lab_orders[0] : item.lab_orders
    const visit = Array.isArray(order?.visits) ? order.visits[0] : order?.visits
    const patient = Array.isArray(visit?.patients) ? visit.patients[0] : visit?.patients
    if (!order?.visit_id || !patient?.id) continue
    // Once invoiced, the investigation leaves this preparation queue and is collected through the existing cashier payment queue.
    if (item.service_charge_id && alreadyInvoicedLabChargeIds.has(item.service_charge_id)) continue
    const row = investigationRowsByVisit.get(order.visit_id) ?? {
      visitId: order.visit_id,
      patientId: patient.id,
      patientName: patient.full_name,
      patientCode: patient.patient_code,
      isEmergency: Boolean(visit.is_emergency),
      items: [],
    }
    const charge = Array.isArray(item.service_charges) ? item.service_charges[0] : item.service_charges
    const catalogPrice = item.item_type === 'panel'
      ? labPanelPriceById.get(item.lab_panel_id)
      : labTestPriceById.get(item.lab_test_catalog_id)
    const grossPrice = Number(charge?.amount_xaf ?? catalogPrice ?? 0)
    const patientPortion = Number(charge?.patient_portion_xaf ?? grossPrice)
    const paid = Number(charge?.patient_paid_xaf ?? 0)
    const name = item.external_test_name
      || (item.item_type === 'panel' ? item.lab_panels?.name_fr || item.lab_panels?.name_en : item.lab_test_catalog?.name_fr || item.lab_test_catalog?.name_en)
      || (lang === 'fr' ? 'Examen de laboratoire' : 'Laboratory investigation')
    row.items.push({
      id: item.id,
      status: item.status,
      billing_status: item.billing_status,
      item_type: item.item_type,
      price_xaf: Math.max(0, patientPortion - paid),
      payment_reconciliation_required: Boolean(charge?.payment_reconciliation_required),
      name,
    })
    investigationRowsByVisit.set(order.visit_id, row)
  }
  const investigationBillingRows = [...investigationRowsByVisit.values()]

  // Expected amounts are calculated from completed payment splits, not from
  // the payment header's method (which may be mixed or funded by a deposit).
  const expectedTenders = {
    cash: Number(currentShift?.opening_cash_xaf ?? 0),
    momo: 0,
    orange_money: 0,
  }
  if (currentShift) {
    const { data: shiftPayments, error: shiftPaymentsError } = await supabase
      .from('payments')
      .select('payment_splits(method, amount_xaf)')
      .eq('clinic_id', staff.clinicId)
      .eq('cashier_shift_id', currentShift.id)
      .eq('status', 'completed')
    if (shiftPaymentsError) rpcErrors.push(`shift tender totals: ${shiftPaymentsError.message}`)
    for (const payment of shiftPayments ?? []) {
      for (const split of (payment as any).payment_splits ?? []) {
        const amount = Number(split.amount_xaf ?? 0)
        if (split.method === 'cash') expectedTenders.cash += amount
        else if (split.method === 'momo') expectedTenders.momo += amount
        else if (split.method === 'orange_money') expectedTenders.orange_money += amount
      }
    }
  }

  const businessDate = new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Douala' }).format(new Date())
  const [businessYear, businessMonth, businessDay] = businessDate.split('-').map(Number)
  const businessDayStart = new Date(Date.UTC(businessYear, businessMonth - 1, businessDay) - 60 * 60 * 1000)
  const businessDayEnd = new Date(businessDayStart.getTime() + 24 * 60 * 60 * 1000)
  const [businessCloseResult, openShiftResult, varianceResult, posSalesResult, posReconciliationResult, unassignedPaymentsResult] = staff.role === 'admin'
    ? await Promise.all([
        supabase.from('business_day_closings')
          .select('status, closed_at, summary')
          .eq('clinic_id', staff.clinicId)
          .eq('business_date', businessDate)
          .maybeSingle(),
        supabase.from('cashier_shifts')
          .select('id')
          .eq('clinic_id', staff.clinicId)
          .eq('status', 'open'),
        supabase.from('cashier_shifts')
          .select('id')
          .eq('clinic_id', staff.clinicId)
          .eq('status', 'closed')
          .eq('requires_review', true)
          .is('reviewed_at', null)
          .gte('closed_at', businessDayStart.toISOString())
          .lt('closed_at', businessDayEnd.toISOString()),
        supabase.from('pos_sales')
          .select('payment_method, total_amount_xaf')
          .eq('clinic_id', staff.clinicId)
          .eq('status', 'completed')
          .gte('created_at', businessDayStart.toISOString())
          .lt('created_at', businessDayEnd.toISOString()),
        supabase.from('pos_daily_reconciliations')
          .select('expected_cash_xaf, expected_momo_xaf, expected_orange_money_xaf, cash_variance_xaf, momo_variance_xaf, orange_money_variance_xaf, requires_review, notes')
          .eq('clinic_id', staff.clinicId)
          .eq('reconciliation_date', businessDate)
          .maybeSingle(),
        supabase.from('payments')
          .select('id, payment_splits!inner(method)')
          .eq('clinic_id', staff.clinicId)
          .eq('payer_type', 'patient')
          .eq('status', 'completed')
          .is('cashier_shift_id', null)
          .gte('created_at', businessDayStart.toISOString())
          .lt('created_at', businessDayEnd.toISOString()),
      ])
    : [{ data: null }, { data: [] }, { data: [] }, { data: [] }, { data: null }, { data: [] }]
  const businessClose = businessCloseResult.data
  const openShiftCount = openShiftResult.data?.length ?? 0
  const unreviewedVarianceCount = varianceResult.data?.length ?? 0
  const posSales = posSalesResult.data ?? []
  const posExpected = { cash: 0, momo: 0, orange_money: 0 }
  for (const sale of posSales as any[]) {
    const amount = Number(sale.total_amount_xaf ?? 0)
    if (sale.payment_method === 'cash') posExpected.cash += amount
    else if (sale.payment_method === 'momo') posExpected.momo += amount
    else if (sale.payment_method === 'orange_money') posExpected.orange_money += amount
  }
  const posReconciliation = posReconciliationResult.data
  const unassignedReceiptRows = (unassignedPaymentsResult.data ?? []) as any[]
  const unassignedReceiptCount = new Set(
    unassignedReceiptRows
      .filter(row => (row.payment_splits ?? []).some((split: any) => ['cash','momo','orange_money'].includes(split.method)))
      .map(row => row.id)
  ).size
  const posReconciliationComplete = posSales.length === 0 || Boolean(
    posReconciliation
    && posReconciliation.expected_cash_xaf !== null
    && posReconciliation.expected_momo_xaf !== null
    && posReconciliation.expected_orange_money_xaf !== null
    && Number(posReconciliation.expected_cash_xaf) === posExpected.cash
    && Number(posReconciliation.expected_momo_xaf) === posExpected.momo
    && Number(posReconciliation.expected_orange_money_xaf) === posExpected.orange_money
    && !posReconciliation.requires_review
    && (
      (Number(posReconciliation.cash_variance_xaf ?? 0) === 0
        && Number(posReconciliation.momo_variance_xaf ?? 0) === 0
        && Number(posReconciliation.orange_money_variance_xaf ?? 0) === 0)
      || Boolean(posReconciliation.notes?.trim())
    )
  )

  const todayStart = new Date()
  todayStart.setUTCHours(-1, 0, 0, 0)

  const { data: todayPayments } = await supabase
    .from('payments')
    .select('total_amount_xaf, payment_splits(method, amount_xaf)')
    .eq('clinic_id', staff.clinicId)
    .eq('status', 'completed')
    .gte('created_at', todayStart.toISOString())

  const totalRevenueToday = (todayPayments ?? []).reduce((sum, payment: any) => {
    const splits = payment.payment_splits ?? []
    // Applying a previously funded deposit is an internal transfer, not new revenue.
    return sum + (splits.length
      ? splits.filter((split: any) => split.method !== 'deposit').reduce((subtotal: number, split: any) => subtotal + Number(split.amount_xaf), 0)
      : Number(payment.total_amount_xaf))
  }, 0)

  const totalOutstanding = (queueRows ?? []).reduce((sum: number, r: any) => sum + Number(r.balance_xaf), 0)
  const patientsInQueue = (queueRows ?? []).length
  const emergencyRows = (queueRows ?? []).filter((r: any) => r.has_emergency)

  // Approvals: pending discounts — neither approved nor rejected yet.
  // discounts has TWO foreign keys to staff (requested_by, approved_by),
  // which makes Supabase's nested join syntax genuinely ambiguous
  // without knowing the real constraint name — fetching the raw IDs and
  // resolving names separately avoids guessing at that name.
  const { data: pendingDiscounts, error: discountsError } = await supabase
    .from('discounts')
    .select('id, discount_amount_xaf, reason, created_at, service_charge_id, requested_by, service_charges(description)')
    .is('approved_at', null)
    .is('rejected_reason', null)
    .order('created_at', { ascending: true })
  if (discountsError) rpcErrors.push(`discounts (approvals): ${discountsError.message}`)

  const requesterIds = [...new Set((pendingDiscounts ?? []).map((d) => d.requested_by))]
  const { data: requesters } = requesterIds.length > 0
    ? await supabase.from('staff').select('id, full_name').in('id', requesterIds)
    : { data: [] }
  const requesterNameById = new Map((requesters ?? []).map((s) => [s.id, s.full_name]))

  // Reconciliation: closed shifts flagged for review. Same ambiguous-FK
  // concern as discounts (staff_id and reviewed_by both reference
  // staff) — resolving names separately rather than guessing a
  // constraint name.
  const { data: shiftsNeedingReview, error: shiftsError } = await supabase
    .from('cashier_shifts')
    .select('id, staff_id, opening_cash_xaf, closing_cash_xaf, expected_cash_xaf, variance_xaf, closed_at, notes')
    .eq('requires_review', true)
    .is('reviewed_at', null)
    .order('closed_at', { ascending: false })
  if (shiftsError) rpcErrors.push(`cashier_shifts (reconciliation): ${shiftsError.message}`)

  const shiftStaffIds = [...new Set((shiftsNeedingReview ?? []).map((s) => s.staff_id))]
  const { data: shiftStaff } = shiftStaffIds.length > 0
    ? await supabase.from('staff').select('id, full_name').in('id', shiftStaffIds)
    : { data: [] }
  const shiftStaffNameById = new Map((shiftStaff ?? []).map((s) => [s.id, s.full_name]))

  // Revenue: clinic-wide daily revenue, 30 days.
  const { data: dailyRevenue, error: revenueError } = await supabase.rpc('clinic_daily_revenue', { p_clinic_id: staff.clinicId, p_days: 30 })
  if (revenueError) rpcErrors.push(`clinic_daily_revenue: ${revenueError.message}`)

  // Receipts: recent payments, printable.
  const { data: recentPayments, error: paymentsListError } = await supabase
    .from('payments')
    .select('id, total_amount_xaf, status, created_at, received_by, cashier_shift_id, payer_type, insurer_id, reversed_reason, reversed_at, patients(full_name, patient_code), payment_splits(method, amount_xaf, provider_transaction_ref), payment_allocations(amount_xaf, payer_type, service_charges(description, service_date, patients(full_name, patient_code)))')
    .eq('clinic_id', staff.clinicId)
    .order('created_at', { ascending: false })
    .limit(100)
  if (paymentsListError) rpcErrors.push(`payments (receipts): ${paymentsListError.message}`)

  const receiverIds = [...new Set((recentPayments ?? []).map((p: any) => p.received_by).filter(Boolean))]
  const { data: paymentReceivers } = receiverIds.length
    ? await supabase.from('staff').select('id, full_name').eq('clinic_id', staff.clinicId).in('id', receiverIds)
    : { data: [] }
  const receiverNameById = new Map((paymentReceivers ?? []).map((person: any) => [person.id, person.full_name]))

  const insurerIds = [...new Set((recentPayments ?? []).map((p: any) => p.insurer_id).filter(Boolean))]
  const { data: paymentInsurers } = insurerIds.length
    ? await supabase.from('insurers').select('id, name').eq('clinic_id', staff.clinicId).in('id', insurerIds)
    : { data: [] }
  const insurerNameById = new Map((paymentInsurers ?? []).map((insurer: any) => [insurer.id, insurer.name]))

  const paymentTransactions = (recentPayments ?? []).map((payment: any) => ({
    ...payment,
    received_by_name: receiverNameById.get(payment.received_by) ?? null,
    insurer_name: insurerNameById.get(payment.insurer_id) ?? null,
  }))

  // Bank, cash and mobile-money book balances are derived from posted ledger lines.
  const canViewFinance = ['admin', 'billing_clerk', 'auditor'].includes(staff.role)
  const { data: financialAccountRows, error: financialAccountsError } = canViewFinance
    ? await supabase.from('financial_account_balances')
        .select('financial_account_id, name, account_kind, institution_name, masked_identifier, book_balance_xaf, allow_negative_balance, opening_balance_journal_entry_id, is_active, is_default')
        .eq('clinic_id', staff.clinicId)
        .eq('is_active', true)
        .order('name')
    : { data: [], error: null }
  if (financialAccountsError) rpcErrors.push(`financial accounts: ${financialAccountsError.message}`)

  const { data: financeLedgerRows, error: financeLedgerError } = canViewFinance
    ? await supabase.from('chart_of_accounts')
        .select('id, account_code, account_name, system_key')
        .eq('clinic_id', staff.clinicId)
        .eq('is_active', true)
        .eq('is_postable', true)
        .eq('requires_financial_account', true)
        .order('account_code')
    : { data: [], error: null }
  if (financeLedgerError) rpcErrors.push(`finance chart of accounts: ${financeLedgerError.message}`)

  const { data: financialTransferRows, error: financialTransfersError } = canViewFinance
    ? await supabase.from('financial_transfers')
        .select('id, transfer_number, from_financial_account_id, to_financial_account_id, amount_xaf, transfer_date, reference, description, journal_entry_id, created_by, created_at')
        .eq('clinic_id', staff.clinicId)
        .order('transfer_date', { ascending: false })
        .limit(20)
    : { data: [], error: null }
  if (financialTransfersError) rpcErrors.push(`financial transfers: ${financialTransfersError.message}`)

  const { data: financePostingRows, error: financePostingError } = canViewFinance
    ? await supabase.from('finance_posting_queue')
        .select('id, status, reason, payment_id, operation_type, created_at')
        .eq('clinic_id', staff.clinicId)
        .in('status', ['pending', 'held'])
        .order('created_at', { ascending: false })
        .limit(50)
    : { data: [], error: null }
  if (financePostingError) rpcErrors.push(`finance posting queue: ${financePostingError.message}`)

  const transferStaffIds = [...new Set((financialTransferRows ?? []).map((transfer: any) => transfer.created_by).filter(Boolean))]
  const { data: transferStaffRows } = transferStaffIds.length
    ? await supabase.from('staff').select('id, full_name').eq('clinic_id', staff.clinicId).in('id', transferStaffIds)
    : { data: [] }
  const transferStaffNameById = new Map((transferStaffRows ?? []).map((person: any) => [person.id, person.full_name]))
  const financialTransfers = (financialTransferRows ?? []).map((transfer: any) => ({
    ...transfer,
    created_by_name: transferStaffNameById.get(transfer.created_by) ?? null,
  }))

  const bankAccountIds = (financialAccountRows ?? []).filter((a: any) => a.account_kind === 'bank').map((a: any) => a.financial_account_id)
  const { data: bankStatementRows, error: bankStatementsError } = canViewFinance
    ? await supabase.from('bank_statements').select('id, financial_account_id, statement_number, period_start, period_end, opening_balance_xaf, closing_balance_xaf, ledger_closing_balance_xaf, reconciliation_difference_xaf, approval_note, status, line_count, imported_at').eq('clinic_id', staff.clinicId).order('period_start', { ascending: false }).limit(12)
    : { data: [], error: null }
  if (bankStatementsError) rpcErrors.push(`bank statements: ${bankStatementsError.message}`)
  const bankStatementIds = (bankStatementRows ?? []).map((s: any) => s.id)
  const { data: bankStatementLineRows, error: bankStatementLinesError } = canViewFinance && bankStatementIds.length
    ? await supabase.from('bank_statement_lines').select('id, statement_id, line_number, transaction_date, description, bank_reference, amount_xaf, status, match_note').eq('clinic_id', staff.clinicId).in('statement_id', bankStatementIds).order('line_number').limit(3000)
    : { data: [], error: null }
  if (bankStatementLinesError) rpcErrors.push(`bank statement lines: ${bankStatementLinesError.message}`)
  const { data: bankJournalLineRows, error: bankJournalLinesError } = canViewFinance && bankAccountIds.length
    ? await supabase.from('journal_lines').select('id, financial_account_id, debit_xaf, credit_xaf, journal_entries!inner(entry_date, description, status)').eq('clinic_id', staff.clinicId).in('financial_account_id', bankAccountIds).eq('journal_entries.status', 'posted').limit(500)
    : { data: [], error: null }
  if (bankJournalLinesError) rpcErrors.push(`bank matching candidates: ${bankJournalLinesError.message}`)

  const { data: matchedBankJournalRows, error: matchedBankJournalError } = canViewFinance
    ? await supabase.from('bank_statement_lines').select('matched_journal_line_id').eq('clinic_id', staff.clinicId).not('matched_journal_line_id', 'is', null)
    : { data: [], error: null }
  if (matchedBankJournalError) rpcErrors.push(`matched bank ledger lines: ${matchedBankJournalError.message}`)
  const { data: timingItemRows, error: timingItemsError } = canViewFinance
    ? await supabase.from('bank_reconciliation_timing_items')
        .select('id, financial_account_id, originating_statement_id, journal_line_id, item_type, amount_xaf, expected_clear_date, note, status, cleared_statement_line_id, journal_lines!inner(description, journal_entry_id, journal_entries!inner(entry_date, description))')
        .eq('clinic_id', staff.clinicId)
        .order('created_at', { ascending: false })
    : { data: [], error: null }
  if (timingItemsError) rpcErrors.push(`bank reconciliation timing items: ${timingItemsError.message}`)
  const bankTimingItems = (timingItemRows ?? []).map((row: any) => {
    const journalLine = Array.isArray(row.journal_lines) ? row.journal_lines[0] : row.journal_lines
    const journalEntry = Array.isArray(journalLine?.journal_entries) ? journalLine.journal_entries[0] : journalLine?.journal_entries
    return { ...row, journal_date: journalEntry?.entry_date ?? '', journal_description: journalEntry?.description ?? journalLine?.description ?? 'Ledger transaction' }
  })
  const matchedJournalLineIds = new Set((matchedBankJournalRows ?? []).map((row: any) => row.matched_journal_line_id))
  const timingJournalLineIds = new Set(bankTimingItems.map((row: any) => row.journal_line_id))
  const bankAccountNameById = new Map((financialAccountRows ?? []).map((a: any) => [a.financial_account_id, a.name]))
  const recentBankMatchCandidates = (bankJournalLineRows ?? []).map((line: any) => {
    const entry = Array.isArray(line.journal_entries) ? line.journal_entries[0] : line.journal_entries
    return { id: line.id, financial_account_id: line.financial_account_id, transaction_date: entry?.entry_date, description: entry?.description ?? 'Ledger posting', amount_xaf: Number(line.debit_xaf ?? 0) - Number(line.credit_xaf ?? 0), account_name: bankAccountNameById.get(line.financial_account_id) ?? '' }
  }).filter((line: any) => line.transaction_date)
  const carriedForwardMatchCandidates = bankTimingItems.filter((item: any) => item.status === 'open').map((item: any) => ({
    id: item.journal_line_id,
    financial_account_id: item.financial_account_id,
    transaction_date: item.journal_date,
    description: item.journal_description ?? 'Carried-forward timing item',
    amount_xaf: item.item_type === 'deposit_in_transit' ? Number(item.amount_xaf) : -Number(item.amount_xaf),
    account_name: bankAccountNameById.get(item.financial_account_id) ?? '',
  }))
  const bankMatchCandidateById = new Map<string, any>()
  for (const candidate of [...recentBankMatchCandidates, ...carriedForwardMatchCandidates]) {
    bankMatchCandidateById.set(candidate.id, candidate)
  }
  const bankMatchCandidates = [...bankMatchCandidateById.values()]
    .filter((line: any) => line.transaction_date && !matchedJournalLineIds.has(line.id) && Number(line.amount_xaf) !== 0)
  const bankTimingCandidates = bankMatchCandidates.filter((line: any) => !timingJournalLineIds.has(line.id))
  const bankPreviewResults = canViewFinance
    ? await Promise.all((bankStatementRows ?? []).filter((statement: any) => statement.status === 'review').map(async (statement: any) => {
        const { data, error } = await supabase.rpc('get_bank_reconciliation_preview', { p_statement_id: statement.id })
        if (error) { rpcErrors.push(`bank reconciliation preview: ${error.message}`); return [statement.id, null] as const }
        const row = Array.isArray(data) ? data[0] : data
        return [statement.id, row ? {
          ledger_closing_balance_xaf: Number(row.ledger_closing_balance_xaf ?? 0),
          deposits_in_transit_xaf: Number(row.deposits_in_transit_xaf ?? 0),
          outstanding_cheques_xaf: Number(row.outstanding_cheques_xaf ?? 0),
          adjusted_statement_balance_xaf: Number(row.adjusted_statement_balance_xaf ?? 0),
          reconciliation_difference_xaf: Number(row.reconciliation_difference_xaf ?? 0),
        } : null] as const
      }))
    : []
  const bankReconciliationPreviews = Object.fromEntries(bankPreviewResults.filter((entry: any) => entry[1]).map((entry: any) => entry))
  const bankReconciliationContent = (
    <BankReconciliationPanel
      accounts={(financialAccountRows ?? []) as any[]}
      statements={(bankStatementRows ?? []) as any[]}
      lines={(bankStatementLineRows ?? []) as any[]}
      candidates={bankMatchCandidates as any[]}
      timingCandidates={bankTimingCandidates as any[]}
      timingItems={bankTimingItems as any[]}
      previews={bankReconciliationPreviews}
      lang={lang}
      canApprove={staff.role === 'admin'}
    />
  )

  const financialAccountsContent = (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '18px' }}>
      {bankReconciliationContent}
      <FinanceAccountsPanel
      accounts={(financialAccountRows ?? []) as any[]}
      ledgerAccounts={(financeLedgerRows ?? []) as any[]}
      transfers={financialTransfers as any[]}
      postingQueue={(financePostingRows ?? []) as any[]}
      lang={lang}
      canManage={staff.role === 'admin'}
      />
    </div>
  )

  const { data: expenseRequestRows, error: expenseRequestsError } = canViewFinance
    ? await supabase.from('expense_requests')
        .select('id, expense_number, expense_account_id, description, supplier_name, supplier_invoice_reference, requested_amount_xaf, approved_amount_xaf, paid_amount_xaf, due_date, status, requested_by, approved_by, approval_note, created_at')
        .eq('clinic_id', staff.clinicId)
        .order('created_at', { ascending: false })
        .limit(100)
    : { data: [], error: null }
  if (expenseRequestsError) rpcErrors.push(`expense requests: ${expenseRequestsError.message}`)

  const expenseRequestIds = (expenseRequestRows ?? []).map((request: any) => request.id)
  const { data: expensePaymentRows, error: expensePaymentsError } = canViewFinance && expenseRequestIds.length
    ? await supabase.from('expense_payments')
        .select('id, expense_request_id, financial_account_id, amount_xaf, payment_date, reference, proof_reference, paid_by, created_by, journal_entry_id')
        .eq('clinic_id', staff.clinicId)
        .in('expense_request_id', expenseRequestIds)
        .order('payment_date', { ascending: false })
    : { data: [], error: null }
  if (expensePaymentsError) rpcErrors.push(`expense payments: ${expensePaymentsError.message}`)

  const { data: expenseCategoryRows, error: expenseCategoriesError } = canViewFinance
    ? await supabase.from('chart_of_accounts')
        .select('id, account_code, account_name')
        .eq('clinic_id', staff.clinicId)
        .eq('account_type', 'expense')
        .eq('is_active', true)
        .eq('is_postable', true)
        .order('account_code')
    : { data: [], error: null }
  if (expenseCategoriesError) rpcErrors.push(`expense categories: ${expenseCategoriesError.message}`)

  const { data: financeStaffRows } = canViewFinance
    ? await supabase.from('staff').select('id, full_name').eq('clinic_id', staff.clinicId).eq('is_active', true).order('full_name')
    : { data: [] }
  const financeStaffNameById = new Map((financeStaffRows ?? []).map((person: any) => [person.id, person.full_name]))
  const expenseCategoryById = new Map((expenseCategoryRows ?? []).map((account: any) => [account.id, account]))
  const expensePaymentsByRequestId = new Map<string, any[]>()
  for (const payment of expensePaymentRows ?? []) {
    const existing = expensePaymentsByRequestId.get((payment as any).expense_request_id) ?? []
    existing.push({
      ...payment,
      paid_by_name: financeStaffNameById.get((payment as any).paid_by) ?? null,
      created_by_name: financeStaffNameById.get((payment as any).created_by) ?? null,
    })
    expensePaymentsByRequestId.set((payment as any).expense_request_id, existing)
  }

  const expenseRequests = (expenseRequestRows ?? []).map((request: any) => {
    const category: any = expenseCategoryById.get(request.expense_account_id)
    return {
      ...request,
      expense_account_code: category?.account_code ?? '',
      expense_account_name: category?.account_name ?? '',
      requested_by_name: financeStaffNameById.get(request.requested_by) ?? null,
      approved_by_name: financeStaffNameById.get(request.approved_by) ?? null,
      payments: expensePaymentsByRequestId.get(request.id) ?? [],
    }
  })

  const expensesContent = (
    <FinanceExpensesPanel
      expenses={expenseRequests as any[]}
      expenseCategories={(expenseCategoryRows ?? []) as any[]}
      financialAccounts={(financialAccountRows ?? []) as any[]}
      staffOptions={(financeStaffRows ?? []) as any[]}
      currentStaffId={staff.staffId}
      lang={lang}
      canRequest={['admin', 'billing_clerk'].includes(staff.role)}
      canApprove={staff.role === 'admin'}
      canPay={['admin', 'billing_clerk'].includes(staff.role)}
      canChoosePayer={staff.role === 'admin'}
    />
  )

  const approvalsContent = (
    <div>
      {(!pendingDiscounts || pendingDiscounts.length === 0) ? (
        <p style={{ fontSize: '13px', color: 'var(--color-success-text)' }}>{lang === 'fr' ? 'Aucune remise en attente.' : 'No discounts pending.'}</p>
      ) : (
        pendingDiscounts.map((d: any) => (
          <DiscountApprovalRow
            key={d.id}
            discount={{
              id: d.id,
              discount_amount_xaf: d.discount_amount_xaf,
              reason: d.reason,
              created_at: d.created_at,
              requester_name: requesterNameById.get(d.requested_by) ?? '—',
              charge_description: d.service_charges?.description ?? '—',
            }}
          />
        ))
      )}
    </div>
  )

  // Legacy payment holds are intentionally visible only to clinic administrators.
  // The screen is separate from cashier-shift reconciliation.
  const showLegacyReconciliation = staff.role === 'admin'
  // The reconciliation snapshot table is intentionally not readable by
  // authenticated clients. Fetch this admin-only report server-side with
  // the service-role client after verifying the caller's admin role above.
  // Keep the clinic predicate mandatory to prevent cross-clinic disclosure.
  const { data: legacyHeldCharges, error: legacyHoldsError } = showLegacyReconciliation
    ? await createAdminClient()
        .from('service_charges')
        .select('id, description, amount_xaf, patient_portion_xaf, insurer_portion_xaf, payment_reconciliation_reason, service_date, patients(full_name, patient_code), payment_reconciliation_snapshots(original_amount_paid_xaf, traceable_completed_allocations_xaf, discrepancy_xaf, original_status, reconciliation_reason), legacy_payment_reconciliation_events(id, decision, reason, evidence_reference, created_at)')
        .eq('clinic_id', staff.clinicId)
        .eq('payment_reconciliation_required', true)
        .order('service_date', { ascending: true })
    : { data: [], error: null }
  if (legacyHoldsError) rpcErrors.push(`legacy payment holds: ${legacyHoldsError.message}`)

  const legacyReconciliationContent = showLegacyReconciliation
    ? <LegacyPaymentReconciliation charges={(legacyHeldCharges ?? []) as any} lang={lang} />
    : null

  const reconciliationContent = (
    <div>
      {(!shiftsNeedingReview || shiftsNeedingReview.length === 0) ? (
        <p style={{ fontSize: '13px', color: 'var(--color-success-text)' }}>{lang==='fr'?'Aucun écart de caisse à examiner.':'No cash variances to review.'}</p>
      ) : (
        shiftsNeedingReview.map((s: any) => (
          <ShiftVarianceRow
            key={s.id}
            shift={{
              id: s.id,
              staff_name: shiftStaffNameById.get(s.staff_id) ?? '—',
              opening_cash_xaf: s.opening_cash_xaf,
              closing_cash_xaf: s.closing_cash_xaf,
              expected_cash_xaf: s.expected_cash_xaf,
              variance_xaf: s.variance_xaf,
              closed_at: s.closed_at,
              notes: s.notes,
            }}
          />
        ))
      )}
    </div>
  )

  const revenueContent = (
    <div style={{ background: 'var(--color-surface)', border: '1px solid var(--color-border)', borderRadius: 'var(--radius-md)' }}>
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', padding: '8px 14px', fontSize: '11px', color: 'var(--color-text-secondary)', textTransform: 'uppercase', borderBottom: '1px solid var(--color-border)' }}>
        <span>Date</span><span style={{ textAlign: 'right' }}>{lang==='fr'?'Encaissements':'Collections'}</span><span style={{ textAlign: 'right' }}>Transactions</span>
      </div>
      {(dailyRevenue ?? []).map((d: any, i: number) => (
        <div key={d.report_date} style={{
          display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', padding: '8px 14px', fontSize: '13px',
          borderBottom: i < (dailyRevenue?.length ?? 0) - 1 ? '1px solid var(--color-border-subtle)' : 'none',
          opacity: Number(d.revenue_xaf) === 0 ? 0.5 : 1,
        }}>
          <Link href={`/billing/finance/collections/${d.report_date}`} style={{ color: 'var(--color-accent)', textDecoration: 'none' }}>{d.report_date} <span style={{ fontSize: '10px' }}>→</span></Link>
          <span style={{ textAlign: 'right', fontFamily: 'var(--font-mono)' }}>{Number(d.revenue_xaf).toLocaleString(locale)} FCFA</span>
          <span style={{ textAlign: 'right', fontFamily: 'var(--font-mono)' }}>{d.transaction_count}</span>
        </div>
      ))}
    </div>
  )

  const { data: refundRows, error: refundRowsError } = canViewFinance
    ? await supabase.from('payment_refund_requests')
        .select('id, payment_id, amount_xaf, reason, evidence_reference, status, requested_at, approval_note, payout_reference, proof_reference, journal_entry_id, financial_account_id')
        .eq('clinic_id', staff.clinicId)
        .order('created_at', { ascending: false })
        .limit(200)
    : { data: [], error: null }
  if (refundRowsError) rpcErrors.push(`payment refunds: ${refundRowsError.message}`)
  const refundsByPayment = new Map<string, any[]>()
  for (const refund of refundRows ?? []) {
    const existing = refundsByPayment.get((refund as any).payment_id) ?? []
    existing.push(refund)
    refundsByPayment.set((refund as any).payment_id, existing)
  }
  const paymentTransactionsWithRefunds = paymentTransactions.map((payment: any) => ({
    ...payment,
    refunds: refundsByPayment.get(payment.id) ?? [],
  }))

  const { data: correctionRows, error: correctionRowsError } = canViewFinance
    ? await supabase.from('payment_correction_requests')
        .select('id, payment_id, correction_type, proposed_payload, reason, evidence_reference, status, requested_at, requested_by, decision_note, compensating_journal_entry_id, corrected_journal_entry_id')
        .eq('clinic_id', staff.clinicId)
        .order('requested_at', { ascending: false })
        .limit(200)
    : { data: [], error: null }
  if (correctionRowsError) rpcErrors.push(`payment corrections: ${correctionRowsError.message}`)
  const correctionsByPayment: Record<string, any[]> = {}
  for (const correction of correctionRows ?? []) {
    const key = (correction as any).payment_id
    correctionsByPayment[key] = [...(correctionsByPayment[key] ?? []), correction]
  }
  const { data: correctionPatientRows } = canViewFinance
    ? await supabase.from('patients').select('id, full_name, patient_code')
        .eq('clinic_id', staff.clinicId).eq('status', 'active').order('full_name').limit(500)
    : { data: [] }

  const pendingCorrectionRows = (correctionRows ?? []).filter((row: any) => ['requested','approved'].includes(row.status))
  const receiptsContent = (
    <div style={{ display: 'grid', gap: '14px' }}>
      {pendingCorrectionRows.length > 0 && (
        <section style={{ border: '1px solid var(--color-border)', borderRadius: 'var(--radius-md)', padding: '12px' }}>
          <h3 style={{ margin: '0 0 8px', fontSize: '13px' }}>
            {lang === 'fr' ? 'File de validation des corrections de paiement' : 'Payment correction review queue'}
          </h3>
          <p style={{ margin: '0 0 8px', fontSize: '11px', color: 'var(--color-text-secondary)' }}>
            {lang === 'fr'
              ? 'Les demandes restent visibles ici jusqu’à leur décision et leur exécution.'
              : 'Requests remain here until they are decided and executed.'}
          </p>
          {pendingCorrectionRows.map((correction: any) => (
            <PaymentCorrectionControls
              key={correction.id}
              paymentId={correction.payment_id}
              corrections={[correction]}
              patients={[]}
              accounts={(financialAccountRows ?? []).map((account: any) => ({
                financial_account_id: account.financial_account_id,
                name: account.name,
                account_kind: account.account_kind,
              }))}
              lang={lang}
              canRequest={false}
              canApprove={staff.role === 'admin'}
            />
          ))}
        </section>
      )}
      <PaymentTransactionList
      payments={paymentTransactionsWithRefunds as any[]}
      lang={lang}
      financialAccounts={(financialAccountRows ?? []).map((account: any) => ({
        financial_account_id: account.financial_account_id,
        name: account.name,
        account_kind: account.account_kind,
        book_balance_xaf: account.book_balance_xaf,
      }))}
      canRequestRefund={['admin', 'billing_clerk'].includes(staff.role)}
      canApproveRefund={staff.role === 'admin'}
      canExecuteRefund={['admin', 'billing_clerk'].includes(staff.role)}
      correctionsByPayment={correctionsByPayment}
      patients={(correctionPatientRows ?? []) as any[]}
      canRequestCorrection={['admin','billing_clerk'].includes(staff.role)}
      canApproveCorrection={staff.role === 'admin'}
      />
    </div>
  )

  // For the cashier queue: find which patients have active insurance
  // so we can show the split (patient portion vs insurer portion) clearly.
  const queuePatientIds = (queueRows ?? []).map((r: any) => r.patient_id)
  const { data: patientInsuranceData } = queuePatientIds.length > 0
    ? await supabase
        .from('patient_insurance')
        .select('patient_id, policy_number, policyholder_name, insurers(name, coverage_percentage)')
        .in('patient_id', queuePatientIds)
        .eq('is_active', true)
    : { data: [] }

  const insuranceByPatient = new Map(
    (patientInsuranceData ?? []).map((pi: any) => [pi.patient_id, pi])
  )

  // Outstanding insurer totals — charges with insurer_portion_xaf that
  // haven't been bundled into a claim yet. Shown on the Insurance tab
  // as a call-to-action rather than buried in claim history.
  const { data: outstandingByInsurer } = await supabase
    .from('service_charges')
    .select('id, insurer_id, insurer_portion_xaf, insurer_paid_xaf, payment_reconciliation_required, insurers(name)')
    .eq('clinic_id', staff.clinicId)
    .in('status', ['pending', 'partial', 'paid'])
    .not('insurer_id', 'is', null)
    .not('insurer_portion_xaf', 'is', null)

  // Only charges not already attached to a claim belong in the "create claim" queue.
  const { data: claimedChargeRows } = await supabase
    .from('insurance_claim_items')
    .select('service_charge_id')
  const claimedChargeIds = new Set((claimedChargeRows ?? []).map((row: any) => row.service_charge_id))

  // Group by insurer: sum unclaimed portions
  const outstandingMap = new Map<string, { name: string; total: number }>()
  for (const sc of outstandingByInsurer ?? []) {
    if ((sc as any).payment_reconciliation_required || claimedChargeIds.has((sc as any).id)) continue
    const key = (sc as any).insurer_id
    const existing = outstandingMap.get(key) ?? { name: (sc as any).insurers?.name ?? '—', total: 0 }
    existing.total += Math.max(0, Number((sc as any).insurer_portion_xaf ?? 0) - Number((sc as any).insurer_paid_xaf ?? 0))
    outstandingMap.set(key, existing)
  }
  const outstandingInsurers = Array.from(outstandingMap.entries()).map(([id, v]) => ({ insurer_id: id, ...v }))
  const totalOutstandingInsurer = outstandingInsurers.reduce((s, r) => s + r.total, 0)

  const { data: insurersData } = await supabase
    .from('insurers')
    .select('id, name, payer_type, coverage_percentage, is_active')
    .eq('clinic_id', staff.clinicId)
    .eq('is_active', true)
    .order('name')

  // insurance_claims has a single FK to insurers — safe direct join,
  // no ambiguity risk like the staff-table cases found earlier.
  const { data: claimsData } = await supabase
    .from('insurance_claims')
    .select('id, claim_number, status, total_claimed_xaf, total_approved_xaf, submitted_at, created_at, insurers(name)')
    .eq('clinic_id', staff.clinicId)
    .order('created_at', { ascending: false })

  const claimIds = (claimsData ?? []).map((claim: any) => claim.id)
  const { data: claimItems } = claimIds.length
    ? await supabase.from('insurance_claim_items')
        .select('claim_id, service_charge_id, service_charges(patients(full_name, patient_code))')
        .in('claim_id', claimIds)
    : { data: [] }
  const claimIdByCharge = new Map((claimItems ?? []).map((item: any) => [item.service_charge_id, item.claim_id]))
  const patientsByClaim = new Map<string, Map<string, { full_name: string; patient_code: string }>>()
  for (const item of claimItems ?? []) {
    const serviceCharge = Array.isArray((item as any).service_charges)
      ? (item as any).service_charges[0]
      : (item as any).service_charges
    const patient = Array.isArray(serviceCharge?.patients) ? serviceCharge.patients[0] : serviceCharge?.patients
    if (!patient) continue
    const claimPatients = patientsByClaim.get((item as any).claim_id) ?? new Map()
    claimPatients.set(patient.patient_code ?? patient.full_name, {
      full_name: patient.full_name,
      patient_code: patient.patient_code,
    })
    patientsByClaim.set((item as any).claim_id, claimPatients)
  }
  const claimChargeIds = [...claimIdByCharge.keys()]
  const { data: claimAllocations } = claimChargeIds.length
    ? await supabase.from('payment_allocations')
        .select('service_charge_id, amount_xaf, payer_type, payments(status)')
        .eq('payer_type', 'insurer')
        .in('service_charge_id', claimChargeIds)
    : { data: [] }
  const receivedByClaim = new Map<string, number>()
  for (const allocation of claimAllocations ?? []) {
    const payment = Array.isArray((allocation as any).payments) ? (allocation as any).payments[0] : (allocation as any).payments
    const claimId = claimIdByCharge.get((allocation as any).service_charge_id)
    if (payment?.status === 'completed' && claimId) {
      receivedByClaim.set(claimId, (receivedByClaim.get(claimId) ?? 0) + Number((allocation as any).amount_xaf))
    }
  }

  // Pre-authorisation requests are held outside insurer receivables until resolved.
  const { data: pendingAuthorizationRows, error: authorizationQueueError } = await supabase
    .from('insurance_authorizations')
    .select('id, service_charge_id, insurer_id, policy_id, requested_amount_xaf')
    .eq('clinic_id', staff.clinicId).eq('status', 'pending')
    .order('requested_at', { ascending: true })
  if (authorizationQueueError) rpcErrors.push(`insurance_authorizations: ${authorizationQueueError.message}`)
  const authorizationChargeIds = (pendingAuthorizationRows ?? []).map(a => a.service_charge_id)
  const authorizationPatientIds = new Set<string>()
  const authorizationInsurerIds = [...new Set((pendingAuthorizationRows ?? []).map(a => a.insurer_id))]
  const authorizationPolicyIds = [...new Set((pendingAuthorizationRows ?? []).map(a => a.policy_id).filter(Boolean))]
  const { data: authorizationCharges } = authorizationChargeIds.length
    ? await supabase.from('service_charges').select('id, description, patient_id').eq('clinic_id', staff.clinicId).in('id', authorizationChargeIds)
    : { data: [] as any[] }
  for (const charge of authorizationCharges ?? []) authorizationPatientIds.add(charge.patient_id)
  const { data: authorizationPatients } = authorizationPatientIds.size
    ? await supabase.from('patients').select('id, full_name, patient_code').eq('clinic_id', staff.clinicId).in('id', [...authorizationPatientIds])
    : { data: [] as any[] }
  const { data: authorizationInsurers } = authorizationInsurerIds.length
    ? await supabase.from('insurers').select('id, name').eq('clinic_id', staff.clinicId).in('id', authorizationInsurerIds)
    : { data: [] as any[] }
  const { data: authorizationPolicies } = authorizationPolicyIds.length
    ? await supabase.from('patient_insurance').select('id, policy_number').eq('clinic_id', staff.clinicId).in('id', authorizationPolicyIds as string[])
    : { data: [] as any[] }
  const pendingAuthorizations = (pendingAuthorizationRows ?? []).map(a => {
    const charge = (authorizationCharges ?? []).find(c => c.id === a.service_charge_id)
    const patient = (authorizationPatients ?? []).find(p => p.id === charge?.patient_id)
    const insurer = (authorizationInsurers ?? []).find(i => i.id === a.insurer_id)
    const policy = (authorizationPolicies ?? []).find(p => p.id === a.policy_id)
    return {
      id: a.id, service_charge_id: a.service_charge_id, requested_amount_xaf: Number(a.requested_amount_xaf),
      insurer_name: insurer?.name ?? '—', description: charge?.description ?? '—',
      patient_name: patient?.full_name ?? '—', patient_code: patient?.patient_code ?? '—',
      policy_number: policy?.policy_number ?? null,
    }
  })

  const insuranceContent = (
    <InsuranceTab
      insurers={insurersData ?? []}
      outstandingInsurers={outstandingInsurers}
      claims={(claimsData ?? []).map((c: any) => ({
        id: c.id,
        claim_number: c.claim_number,
        status: c.status,
        total_claimed_xaf: c.total_claimed_xaf,
        total_approved_xaf: c.total_approved_xaf,
        received_xaf: receivedByClaim.get(c.id) ?? 0,
        submitted_at: c.submitted_at,
        created_at: c.created_at,
        insurer_name: c.insurers?.name ?? '—',
        patients: Array.from(patientsByClaim.get(c.id)?.values() ?? []),
      }))}
    />
  )

  // ── Insurance aging report ──────────────────────────────────────────────
  const { data: agingRows } = await supabase.rpc('insurance_aging_summary', { p_clinic_id: staff.clinicId })
  // Fetch detail for each insurer that has receivables
  const detailByInsurer: Record<string, any[]> = {}
  for (const row of (agingRows ?? [])) {
    const { data: detail } = await supabase.rpc('insurance_aging_detail', {
      p_clinic_id: staff.clinicId,
      p_insurer_id: row.insurer_id,
    })
    detailByInsurer[row.insurer_id] = detail ?? []
  }
  const agingContent = <InsuranceAgingReport rows={agingRows ?? []} detailByInsurer={detailByInsurer} />

  return (
    <div className="page-stack billing-workspace">
      <div className="page-heading-row">
        <h1 className="page-title">{lang==='fr'?'Facturation & Caisse':'Billing & Cashier'}</h1>
        <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
          <a
            href={`/print/end-of-day/${new Date(Date.now() + 60 * 60 * 1000).toISOString().slice(0, 10)}`}
            target="_blank"
            rel="noopener noreferrer"
            style={{
              fontSize: '12px', padding: '6px 14px', borderRadius: 'var(--radius-sm)',
              border: '1px solid var(--color-border)', color: 'var(--color-text-primary)',
              textDecoration: 'none', background: 'var(--color-surface)',
            }}
          >
            📄 {lang==='fr'?'Rapport de fin de journée':'End-of-day report'}
          </a>
          {currentShift ? (
            <CloseShiftForm shiftId={currentShift.id} openingCash={currentShift.opening_cash_xaf} expectedTenders={expectedTenders} />
          ) : (
            <OpenShiftForm />
          )}
        </div>
      </div>
      <p style={{ fontSize: '13px', color: 'var(--color-text-secondary)', margin: '0 0 1.25rem' }}>
        {lang==='fr'?"Encaisser les patients, gérer les réclamations d'assurance, contrôler la caisse et suivre les encaissements dans un seul espace.":'Collect patient payments, manage insurer claims, control cash and monitor collections in one workspace.'}
      </p>

      {rpcErrors.length > 0 && (
        <div style={{
          background: 'var(--color-critical-bg)', color: 'var(--color-critical-text)',
          padding: '10px 14px', borderRadius: 'var(--radius-sm)', marginBottom: '1rem', fontSize: '12px',
        }}>
          <strong>{lang==='fr'?"Certaines données n'ont pas pu être chargées":'Some data could not be loaded'}</strong> — {lang==='fr'?'probablement une migration SQL non exécutée ou un nom de colonne à vérifier :':'likely a missing SQL migration or column name issue:'}
          <ul style={{ margin: '6px 0 0', paddingLeft: '18px' }}>
            {rpcErrors.map((e, i) => <li key={i} style={{ fontFamily: 'var(--font-mono)' }}>{e}</li>)}
          </ul>
        </div>
      )}

      <StatCardRow>
        <StatCard label={lang==='fr'?'En attente (file)':'Queue balance'} value={`${totalOutstanding.toLocaleString(locale)} FCFA`} accent={totalOutstanding > 0 ? 'warning' : undefined} />
        <StatCard label={lang==='fr'?'Patients en file':'Patients in queue'} value={patientsInQueue} />
        <StatCard label={lang==='fr'?"Paiements reçus aujourd'hui":'Payments received today'} value={`${totalRevenueToday.toLocaleString(locale)} FCFA`} />
        <StatCard label={lang==='fr'?'Caisse (session)':'Shift cash'} value={currentShift ? `${Number(currentShift.opening_cash_xaf).toLocaleString(locale)} FCFA` : '—'} />
        <StatCard label={lang==='fr'?'Dû par assureurs':'Insurer balances'} value={`${totalOutstandingInsurer.toLocaleString(locale)} FCFA`} accent={totalOutstandingInsurer > 0 ? 'warning' : undefined} />
      </StatCardRow>

      {staff.role === 'admin' && (
        <BusinessDayClosePanel
          businessDate={businessDate}
          isAdmin
          openShiftCount={openShiftCount}
          unreviewedVarianceCount={unreviewedVarianceCount}
          posSalesCount={posSales.length}
          posReconciliationComplete={posReconciliationComplete}
          unassignedReceiptCount={unassignedReceiptCount}
          existingClose={businessClose as any}
        />
      )}
      <BillingTabs
        lang={staff.preferredLanguage}
        queueContent={<QueueTable rows={queueRows ?? []} insuranceByPatient={insuranceByPatient} lang={lang} cashierShiftOpen={Boolean(currentShift)} />}
        investigationsContent={<InvestigationBillingQueue rows={investigationBillingRows} lang={lang} canPrepare={['admin', 'billing_clerk'].includes(staff.role)} />}
        canPrepareInvestigations={['admin', 'billing_clerk'].includes(staff.role)}
        emergencyContent={<QueueTable rows={emergencyRows} emptyLabel={lang==='fr'?"Aucune visite d'urgence impayée.":'No unpaid emergency visits.'} insuranceByPatient={insuranceByPatient} lang={lang} cashierShiftOpen={Boolean(currentShift)} />}
        accountContent={<PatientAccountTab />}
        insuranceContent={insuranceContent}
        agingContent={agingContent}
        approvalsContent={approvalsContent}
        reconciliationContent={reconciliationContent}
        legacyReconciliationContent={legacyReconciliationContent}
        showLegacyReconciliation={showLegacyReconciliation}
        financialAccountsContent={financialAccountsContent}
        expensesContent={expensesContent}
        revenueContent={revenueContent}
        receiptsContent={receiptsContent}
      />
    </div>
  )
}

function QueueTable({ rows, emptyLabel, insuranceByPatient, lang = 'fr', cashierShiftOpen }: { rows: any[]; emptyLabel?: string; insuranceByPatient?: Map<string, any>; lang?: 'fr' | 'en'; cashierShiftOpen: boolean }) {
  const locale = lang === 'fr' ? 'fr-FR' : 'en-US'
  const resolvedEmptyLabel = emptyLabel ?? (lang === 'fr' ? 'Aucun patient en attente de paiement.' : 'No patients waiting for payment.')
  if (rows.length === 0) {
    return <p style={{ fontSize: '13px', color: 'var(--color-success-text)' }}>{resolvedEmptyLabel}</p>
  }

  const CATEGORY_COLOR: Record<string, { bg: string; text: string; label: { fr: string; en: string } }> = {
    consultation: { bg: 'var(--color-bg)',          text: 'var(--color-text-secondary)',  label: { fr: 'Consultation', en: 'Consultation' } },
    lab:          { bg: 'color-mix(in srgb, #3b82f6 10%, transparent)', text: '#1d4ed8', label: { fr: 'Laboratoire',  en: 'Laboratory' } },
    pharmacy:     { bg: 'color-mix(in srgb, #16a34a 10%, transparent)', text: '#15803d', label: { fr: 'Pharmacie',    en: 'Pharmacy' } },
    admission:    { bg: 'color-mix(in srgb, #9333ea 10%, transparent)', text: '#7e22ce', label: { fr: 'Hospitalisation', en: 'Inpatient' } },
    procedure:    { bg: 'color-mix(in srgb, #f59e0b 10%, transparent)', text: '#b45309', label: { fr: 'Acte',         en: 'Procedure' } },
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
      {rows.map((r: any) => {
        const ins = insuranceByPatient?.get(r.patient_id)
        const insurer = ins?.insurers
        const charges: any[] = r.charges_json ?? []
        const balance = Number(r.balance_xaf)

        return (
          <div key={r.patient_id} style={{
            background: 'var(--color-surface)', border: '1px solid var(--color-border)',
            borderRadius: 'var(--radius-md)', overflow: 'hidden',
          }}>
            {/* Patient header */}
            <div style={{ padding: '12px 14px', display: 'flex', justifyContent: 'space-between', alignItems: 'center', borderBottom: '1px solid var(--color-border-subtle)' }}>
              <div>
                <span style={{ fontWeight: 600, fontSize: '14px' }}>{r.patient_name}</span>
                {r.has_emergency && (
                  <span style={{ marginLeft: '8px', fontSize: '10px', padding: '2px 7px', borderRadius: '999px', background: 'var(--color-critical-bg)', color: 'var(--color-critical-text)', fontWeight: 700 }}>
                    {lang === 'fr' ? 'URGENCE' : 'EMERGENCY'}
                  </span>
                )}
                <div style={{ fontSize: '11px', color: 'var(--color-text-secondary)', marginTop: '1px', fontFamily: 'var(--font-mono)' }}>
                  {r.patient_code}
                  {insurer && <span style={{ marginLeft: '8px', color: 'var(--color-accent)' }}>🛡 {insurer.name} · {insurer.coverage_percentage}%</span>}
                </div>
              </div>
              <div style={{ textAlign: 'right' }}>
                <div style={{ fontSize: '18px', fontWeight: 700, fontFamily: 'var(--font-mono)', color: 'var(--color-critical-text)' }}>
                  {balance.toLocaleString(locale)} FCFA
                </div>
                <div style={{ fontSize: '11px', color: 'var(--color-text-secondary)' }}>
                  {lang === 'fr' ? 'à encaisser' : 'to collect'}
                </div>
              </div>
            </div>

            {/* Charge breakdown */}
            <div style={{ padding: '8px 14px' }}>
              {charges.filter(c => Number(c.balance) > 0).map((c: any, ci: number) => {
                const cat = CATEGORY_COLOR[c.category] ?? CATEGORY_COLOR.consultation
                const visitDate = c.visit_date ? new Date(c.visit_date).toLocaleDateString(locale, { day: '2-digit', month: 'short' }) : null
                return (
                  <div key={c.id} style={{
                    display: 'flex', justifyContent: 'space-between', alignItems: 'center',
                    padding: '5px 0',
                    borderBottom: ci < charges.filter(x => Number(x.balance) > 0).length - 1 ? '1px solid var(--color-border-subtle)' : 'none',
                  }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flex: 1, minWidth: 0 }}>
                      <span style={{
                        fontSize: '10px', padding: '1px 7px', borderRadius: '999px', whiteSpace: 'nowrap',
                        background: cat.bg, color: cat.text, fontWeight: 600,
                      }}>
                        {cat.label[lang]}
                      </span>
                      <span style={{ fontSize: '13px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                        {c.description}
                      </span>
                      {!c.invoiced && (
                        <span style={{ fontSize: '10px', padding: '1px 6px', borderRadius: '999px', background: 'var(--color-warning-bg)', color: 'var(--color-warning-text)', whiteSpace: 'nowrap', flexShrink: 0 }}>
                          ⚠ {lang === 'fr' ? 'Non facturé' : 'Uninvoiced'}
                        </span>
                      )}
                      {visitDate && (
                        <span style={{ fontSize: '10px', color: 'var(--color-text-secondary)', whiteSpace: 'nowrap', flexShrink: 0 }}>
                          {visitDate}{c.visit_status === 'admitted' ? ` · ${lang === 'fr' ? 'Hospitalisé' : 'Admitted'}` : ''}
                        </span>
                      )}
                    </div>
                    <div style={{ textAlign: 'right', flexShrink: 0, marginLeft: '12px' }}>
                      <span style={{ fontFamily: 'var(--font-mono)', fontSize: '13px', fontWeight: 500 }}>
                        {Number(c.balance).toLocaleString(locale)} FCFA
                      </span>
                      {Number(c.insurer_owes) > 0 && (
                        <div style={{ fontSize: '10px', color: 'var(--color-text-secondary)' }}>
                          + {Number(c.insurer_owes).toLocaleString(locale)} {lang === 'fr' ? 'assureur' : 'insurer'}
                        </div>
                      )}
                    </div>
                  </div>
                )
              })}
            </div>

            {/* Insurance split summary + Collect button */}
            <div style={{ padding: '10px 14px', borderTop: '1px solid var(--color-border-subtle)', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '12px', flexWrap: 'wrap' }}>
              {insurer ? (
                <div style={{ fontSize: '12px', color: 'var(--color-text-secondary)' }}>
                  <span style={{ color: 'var(--color-accent)', fontWeight: 500 }}>🛡 {insurer.name}</span>
                  {lang === 'fr' ? ' prend en charge ' : ' covers '}
                  <strong>{insurer.coverage_percentage}%</strong>
                  {' · '}
                  {lang === 'fr' ? 'Patient : ' : 'Patient: '}
                  <strong style={{ color: 'var(--color-accent)' }}>{balance.toLocaleString(locale)} FCFA</strong>
                </div>
              ) : (
                <div style={{ fontSize: '12px', color: 'var(--color-text-secondary)' }}>
                  {charges.filter(c => !c.invoiced && Number(c.balance) > 0).length > 0 && (
                    <span style={{ color: 'var(--color-warning-text)' }}>
                      ⚠ {lang === 'fr'
                        ? `${charges.filter(c => !c.invoiced && Number(c.balance) > 0).length} frais hors facture`
                        : `${charges.filter(c => !c.invoiced && Number(c.balance) > 0).length} uninvoiced charge(s)`}
                    </span>
                  )}
                </div>
              )}
              <CashierCollectForm
                invoiceIds={(r.invoice_ids ?? []).filter(Boolean)}
                chargeIds={(r.charges_json ?? []).map((c: any) => c.id).filter(Boolean)}
                charges={(r.charges_json ?? [])
                  .filter((c: any) => Number(c.balance) > 0)
                  .map((c: any) => ({ id: c.id, invoice_id: c.invoice_id ?? null, balance: Number(c.balance) }))}
                balanceXaf={balance}
                patientId={r.patient_id}
                cashierShiftOpen={cashierShiftOpen}
              />
            </div>
          </div>
        )
      })}
    </div>
  )
}
