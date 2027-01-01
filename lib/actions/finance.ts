'use server'

import { randomUUID } from 'node:crypto'
import { revalidatePath } from 'next/cache'
import { createClient } from '@/lib/supabase/server'
import { getCurrentStaff } from '@/lib/auth/getCurrentStaff'

export async function createFinancialAccountAction(formData: FormData, operationId: string) {
  const staff = await getCurrentStaff()
  if (staff.role !== 'admin') return { error: 'Only a clinic administrator can create financial accounts.' }

  const name = String(formData.get('name') ?? '').trim()
  const accountKind = String(formData.get('account_kind') ?? '')
  const institutionName = String(formData.get('institution_name') ?? '').trim()
  const accountHolderName = String(formData.get('account_holder_name') ?? '').trim()
  const identifierInput = String(formData.get('masked_identifier') ?? '').trim()
  const notes = String(formData.get('notes') ?? '').trim()
  const openingBalance = Number(formData.get('opening_balance_xaf') ?? 0)
  const openingDate = String(formData.get('opening_balance_date') ?? '').trim()
  const openingReference = String(formData.get('opening_balance_reference') ?? '').trim()

  const ledgerKeyByKind: Record<string, string> = {
    cash_drawer: 'cash_on_hand',
    petty_cash: 'cash_on_hand',
    bank: 'bank_accounts',
    mtn_momo: 'mtn_momo',
    orange_money: 'orange_money',
    other_wallet: 'other_wallets',
  }
  const ledgerKey = ledgerKeyByKind[accountKind]
  if (!name || name.length > 100 || !ledgerKey) return { error: 'Enter an account name and select a supported account type.' }
  if (accountKind === 'bank' && !institutionName) return { error: 'Bank name is required.' }
  if (!Number.isSafeInteger(openingBalance) || openingBalance < 0) return { error: 'Opening balance must be a non-negative whole amount in FCFA.' }
  if (openingBalance > 0 && (!/^\d{4}-\d{2}-\d{2}$/.test(openingDate) || !openingReference)) {
    return { error: 'An opening balance requires its effective date and a statement, receipt or other evidence reference.' }
  }
  if (!operationId || operationId.length > 80) return { error: 'The account operation could not be validated. Please try again.' }

  const supabase = await createClient()
  const { data: ledgerAccount, error: ledgerError } = await supabase
    .from('chart_of_accounts')
    .select('id')
    .eq('clinic_id', staff.clinicId)
    .eq('system_key', ledgerKey)
    .eq('is_active', true)
    .eq('is_postable', true)
    .eq('requires_financial_account', true)
    .maybeSingle()

  if (ledgerError || !ledgerAccount) {
    return { error: 'The matching financial ledger account is not configured. Contact the system administrator.' }
  }

  const digits = identifierInput.replace(/\D/g, '')
  const maskedIdentifier = digits ? `••••${digits.slice(-4)}` : null

  const { data, error } = await supabase.rpc('create_financial_account_with_opening_balance', {
    p_name: name,
    p_account_kind: accountKind,
    p_ledger_account_id: ledgerAccount.id,
    p_institution_name: accountKind === 'bank' ? institutionName : null,
    p_account_holder_name: accountHolderName || null,
    p_masked_identifier: maskedIdentifier,
    p_notes: notes || null,
    p_opening_balance_xaf: openingBalance,
    p_opening_balance_date: openingBalance > 0 ? openingDate : null,
    p_opening_balance_reference: openingBalance > 0 ? openingReference : null,
    p_operation_id: operationId || randomUUID(),
  })

  if (error || !data) {
    console.error('create_financial_account_with_opening_balance failed:', error)
    return { error: process.env.NODE_ENV === 'production' ? 'Unable to create this financial account. Please review the details and try again.' : (error?.message ?? 'Unable to create this financial account.') }
  }

  revalidatePath('/billing')
  return { success: true, accountId: data as string }
}


export async function transferFinancialFundsAction(formData: FormData, operationId: string) {
  const staff = await getCurrentStaff()
  if (staff.role !== 'admin') return { error: 'Only a clinic administrator can transfer hospital funds.' }

  const fromAccountId = String(formData.get('from_financial_account_id') ?? '')
  const toAccountId = String(formData.get('to_financial_account_id') ?? '')
  const amount = Number(formData.get('amount_xaf') ?? 0)
  const transferDate = String(formData.get('transfer_date') ?? '').trim()
  const description = String(formData.get('description') ?? '').trim()
  const reference = String(formData.get('reference') ?? '').trim()

  if (!fromAccountId || !toAccountId || fromAccountId === toAccountId) {
    return { error: 'Choose two different financial accounts.' }
  }
  if (!Number.isSafeInteger(amount) || amount <= 0) {
    return { error: 'Transfer amount must be a positive whole amount in FCFA.' }
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(transferDate) || !description || description.length < 5 || description.length > 300) {
    return { error: 'Enter a valid transfer date and a clear description.' }
  }
  if (reference.length > 120 || !operationId || operationId.length > 80) {
    return { error: 'Transfer reference or operation identifier is invalid.' }
  }

  const supabase = await createClient()
  const { data, error } = await supabase.rpc('transfer_financial_funds', {
    p_from_financial_account_id: fromAccountId,
    p_to_financial_account_id: toAccountId,
    p_amount_xaf: amount,
    p_transfer_date: transferDate,
    p_description: description,
    p_reference: reference || null,
    p_operation_id: operationId || randomUUID(),
  })

  if (error || !data) {
    console.error('transfer_financial_funds failed:', error)
    return { error: process.env.NODE_ENV === 'production' ? 'Transfer could not be completed. Check the source balance and account details.' : (error?.message ?? 'Transfer could not be completed.') }
  }

  revalidatePath('/billing')
  return { success: true, transferId: data as string }
}


export async function submitExpenseRequestAction(formData: FormData, operationId: string) {
  const staff = await getCurrentStaff()
  if (!['admin', 'billing_clerk'].includes(staff.role)) return { error: 'You are not authorized to submit finance expense requests.' }

  const expenseAccountId = String(formData.get('expense_account_id') ?? '')
  const description = String(formData.get('description') ?? '').trim()
  const amount = Number(formData.get('requested_amount_xaf') ?? 0)
  const supplierName = String(formData.get('supplier_name') ?? '').trim()
  const supplierInvoiceReference = String(formData.get('supplier_invoice_reference') ?? '').trim()
  const dueDate = String(formData.get('due_date') ?? '').trim()

  if (!expenseAccountId || description.length < 5 || description.length > 500 || !Number.isSafeInteger(amount) || amount <= 0) {
    return { error: 'Choose an expense category, enter a clear description and a positive whole-XAF amount.' }
  }
  if (supplierName.length > 120 || supplierInvoiceReference.length > 120 || !operationId) {
    return { error: 'Supplier details or operation identifier are invalid.' }
  }
  if (dueDate && !/^\d{4}-\d{2}-\d{2}$/.test(dueDate)) return { error: 'Due date is invalid.' }

  const supabase = await createClient()
  const { data, error } = await supabase.rpc('submit_expense_request', {
    p_expense_account_id: expenseAccountId,
    p_description: description,
    p_requested_amount_xaf: amount,
    p_supplier_name: supplierName || null,
    p_supplier_invoice_reference: supplierInvoiceReference || null,
    p_due_date: dueDate || null,
    p_operation_id: operationId,
  })
  if (error || !data) {
    console.error('submit_expense_request failed:', error)
    return { error: process.env.NODE_ENV === 'production' ? 'Expense request could not be submitted.' : (error?.message ?? 'Expense request could not be submitted.') }
  }
  revalidatePath('/billing')
  return { success: true, expenseRequestId: data as string }
}

export async function approveExpenseRequestAction(
  expenseRequestId: string,
  decision: 'approve' | 'reject',
  approvedAmount: number,
  approvalNote: string,
  operationId: string,
) {
  const staff = await getCurrentStaff()
  if (staff.role !== 'admin') return { error: 'Only a clinic administrator can approve or reject expenses.' }
  if (!expenseRequestId || !operationId || !['approve', 'reject'].includes(decision)) return { error: 'Expense approval details are invalid.' }
  if (decision === 'approve' && (!Number.isSafeInteger(approvedAmount) || approvedAmount <= 0)) return { error: 'Approved amount must be a positive whole amount in FCFA.' }
  if (decision === 'reject' && !approvalNote.trim()) return { error: 'A reason is required when rejecting an expense.' }

  const supabase = await createClient()
  const { data, error } = await supabase.rpc('approve_expense_request', {
    p_expense_request_id: expenseRequestId,
    p_decision: decision,
    p_approved_amount_xaf: decision === 'approve' ? approvedAmount : 0,
    p_approval_note: approvalNote.trim() || null,
    p_operation_id: operationId,
  })
  if (error || !data) {
    console.error('approve_expense_request failed:', error)
    return { error: process.env.NODE_ENV === 'production' ? 'Expense decision could not be saved.' : (error?.message ?? 'Expense decision could not be saved.') }
  }
  revalidatePath('/billing')
  return { success: true }
}

export async function payExpenseRequestAction(formData: FormData, operationId: string) {
  const staff = await getCurrentStaff()
  if (!['admin', 'billing_clerk'].includes(staff.role)) return { error: 'Only the clinic administrator or cashier can execute approved expense payments.' }

  const expenseRequestId = String(formData.get('expense_request_id') ?? '')
  const financialAccountId = String(formData.get('financial_account_id') ?? '')
  const amount = Number(formData.get('amount_xaf') ?? 0)
  const paymentDate = String(formData.get('payment_date') ?? '').trim()
  const reference = String(formData.get('reference') ?? '').trim()
  const proofReference = String(formData.get('proof_reference') ?? '').trim()
  const paidBy = staff.role === 'billing_clerk' ? staff.staffId : String(formData.get('paid_by') ?? '')

  if (!expenseRequestId || !financialAccountId || !paidBy || !Number.isSafeInteger(amount) || amount <= 0) {
    return { error: 'Choose the expense, payment account and paying staff member, then enter a positive whole-XAF amount.' }
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(paymentDate) || (!reference && !proofReference)) {
    return { error: 'Payment date and at least one payment or proof reference are required.' }
  }
  if (reference.length > 120 || proofReference.length > 180 || !operationId) {
    return { error: 'Payment reference or operation identifier is invalid.' }
  }

  const supabase = await createClient()
  const { data, error } = await supabase.rpc('pay_expense_request', {
    p_expense_request_id: expenseRequestId,
    p_financial_account_id: financialAccountId,
    p_amount_xaf: amount,
    p_payment_date: paymentDate,
    p_reference: reference || null,
    p_proof_reference: proofReference || null,
    p_paid_by: paidBy,
    p_operation_id: operationId,
  })
  if (error || !data) {
    console.error('pay_expense_request failed:', error)
    return { error: process.env.NODE_ENV === 'production' ? 'Expense payment could not be posted. Check the approved balance and selected account.' : (error?.message ?? 'Expense payment could not be posted.') }
  }
  revalidatePath('/billing')
  return { success: true, expensePaymentId: data as string }
}


export async function setFinancialAccountDefaultAction(financialAccountId: string) {
  const staff = await getCurrentStaff()
  if (staff.role !== 'admin') return { error: 'Only a clinic administrator can change the default account.' }
  if (!financialAccountId) return { error: 'Select a financial account.' }
  const supabase = await createClient()
  const { error } = await supabase.rpc('set_financial_account_default', {
    p_financial_account_id: financialAccountId,
  })
  if (error) {
    console.error('set_financial_account_default failed:', error)
    return { error: process.env.NODE_ENV === 'production' ? 'Default account could not be changed.' : error.message }
  }
  revalidatePath('/billing')
  return { success: true }
}

export async function processPendingFinancePostingsAction() {
  const staff = await getCurrentStaff()
  if (staff.role !== 'admin') return { error: 'Only a clinic administrator can retry finance postings.' }
  const supabase = await createClient()
  const { data, error } = await supabase.rpc('process_pending_finance_postings', { p_limit: 200 })
  if (error) {
    console.error('process_pending_finance_postings failed:', error)
    return { error: process.env.NODE_ENV === 'production' ? 'Pending finance postings could not be processed.' : error.message }
  }
  revalidatePath('/billing')
  const row = Array.isArray(data) ? data[0] : data
  return {
    success: true,
    processedCount: Number(row?.processed_count ?? 0),
    stillPendingCount: Number(row?.still_pending_count ?? 0),
  }
}


export async function importBankStatementAction(input: {
  financialAccountId: string
  statementNumber: string
  periodStart: string
  periodEnd: string
  openingBalance: number
  closingBalance: number
  fileName: string
  sourceHash: string
  lines: Array<{ transaction_date: string; description: string; bank_reference: string | null; amount_xaf: number }>
}) {
  const staff = await getCurrentStaff()
  if (!['admin', 'billing_clerk'].includes(staff.role)) return { error: 'Not authorized to import bank statements.' }
  if (!input.financialAccountId || !input.statementNumber.trim() || !input.sourceHash || input.lines.length < 1 || input.lines.length > 10000) return { error: 'Statement details or transaction rows are invalid.' }
  if (![input.openingBalance,input.closingBalance].every(v => Number.isSafeInteger(v) && v >= 0)) return { error: 'Opening and closing balances must be whole FCFA amounts.' }
  const total = input.lines.reduce((sum,row) => sum + row.amount_xaf, 0)
  if (input.openingBalance + total !== input.closingBalance) return { error: 'Opening balance plus statement transactions must equal the closing balance.' }
  const supabase = await createClient()
  const { data, error } = await supabase.rpc('import_bank_statement', {
    p_financial_account_id: input.financialAccountId,
    p_statement_number: input.statementNumber.trim(),
    p_period_start: input.periodStart,
    p_period_end: input.periodEnd,
    p_opening_balance_xaf: input.openingBalance,
    p_closing_balance_xaf: input.closingBalance,
    p_source_file_name: input.fileName,
    p_source_hash: input.sourceHash,
    p_lines: input.lines,
  })
  if (error || !data) {
    console.error('import_bank_statement failed:', error)
    return { error: process.env.NODE_ENV === 'production' ? 'Statement import failed. Check the statement and try again.' : (error?.message ?? 'Statement import failed.') }
  }
  revalidatePath('/billing')
  return { success: true, statementId: data as string }
}

export async function classifyBankChargeAction(statementLineId: string, note: string) {
  const staff = await getCurrentStaff()
  if (staff.role !== 'admin') return { error: 'Only an administrator may classify a bank charge.' }
  if (!statementLineId || note.trim().length < 5) return { error: 'A clear explanation is required.' }
  const supabase = await createClient()
  const { error } = await supabase.rpc('classify_bank_charge', { p_statement_line_id: statementLineId, p_note: note.trim() })
  if (error) return { error: process.env.NODE_ENV === 'production' ? 'Bank charge classification failed.' : error.message }
  revalidatePath('/billing')
  return { success: true }
}

export async function matchBankStatementLineAction(statementLineId: string, journalLineId: string, note: string) {
  const staff = await getCurrentStaff()
  if (!['admin','billing_clerk'].includes(staff.role)) return { error: 'Not authorized to match bank transactions.' }
  if (!statementLineId || !journalLineId) return { error: 'Select both transactions.' }
  const supabase = await createClient()
  const { error } = await supabase.rpc('match_bank_statement_line', { p_statement_line_id: statementLineId, p_journal_line_id: journalLineId, p_note: note.trim() || null })
  if (error) return { error: process.env.NODE_ENV === 'production' ? 'Transaction matching failed.' : error.message }
  revalidatePath('/billing')
  return { success: true }
}

export async function registerBankReconciliationTimingItemAction(statementId: string, journalLineId: string, itemType: 'deposit_in_transit' | 'outstanding_cheque', expectedClearDate: string | null, note: string) {
  const staff = await getCurrentStaff()
  if (!['admin', 'billing_clerk'].includes(staff.role)) return { error: 'Not authorized to record reconciliation timing items.' }
  if (!statementId || !journalLineId || !['deposit_in_transit', 'outstanding_cheque'].includes(itemType) || note.trim().length < 5) {
    return { error: 'Select a ledger transaction and provide a clear explanation of at least 5 characters.' }
  }
  if (expectedClearDate && !/^\d{4}-\d{2}-\d{2}$/.test(expectedClearDate)) return { error: 'Expected clear date is invalid.' }
  const supabase = await createClient()
  const { data, error } = await supabase.rpc('register_bank_reconciliation_timing_item', {
    p_statement_id: statementId,
    p_journal_line_id: journalLineId,
    p_item_type: itemType,
    p_expected_clear_date: expectedClearDate,
    p_note: note.trim(),
  })
  if (error || !data) return { error: process.env.NODE_ENV === 'production' ? 'Timing item could not be recorded.' : (error?.message ?? 'Timing item could not be recorded.') }
  revalidatePath('/billing')
  return { success: true, timingItemId: data as string }
}

export async function approveBankStatementAction(statementId: string, note: string) {
  const staff = await getCurrentStaff()
  if (staff.role !== 'admin') return { error: 'Only an administrator may approve bank reconciliation.' }
  if (!statementId) return { error: 'Select a statement.' }
  const supabase = await createClient()
  const { error } = await supabase.rpc('approve_bank_statement', { p_statement_id: statementId, p_approval_note: note.trim() || null })
  if (error) return { error: process.env.NODE_ENV === 'production' ? 'Bank reconciliation approval failed.' : error.message }
  revalidatePath('/billing')
  return { success: true }
}

export async function requestPaymentRefundAction(
  paymentId: string,
  amountXaf: number,
  reason: string,
  evidenceReference: string,
  operationId: string,
) {
  const staff = await getCurrentStaff()
  if (!['admin', 'billing_clerk'].includes(staff.role)) return { error: 'Only an administrator or billing clerk may request a patient refund.' }
  if (!paymentId || !Number.isSafeInteger(amountXaf) || amountXaf <= 0 || reason.trim().length < 5 || reason.length > 1000 || evidenceReference.length > 180 || !operationId) {
    return { error: 'Enter a valid whole-FCFA amount, a clear reason and a valid operation reference.' }
  }
  const supabase = await createClient()
  const { data, error } = await supabase.rpc('request_patient_payment_refund', {
    p_payment_id: paymentId,
    p_amount_xaf: amountXaf,
    p_reason: reason.trim(),
    p_evidence_reference: evidenceReference.trim() || null,
    p_operation_id: operationId,
  })
  if (error || !data) {
    console.error('request_patient_payment_refund failed:', error)
    return { error: process.env.NODE_ENV === 'production' ? 'Refund request could not be submitted. Check the payment eligibility and remaining refundable balance.' : (error?.message ?? 'Refund request failed.') }
  }
  revalidatePath('/billing')
  return { success: true, refundRequestId: data as string }
}

export async function decidePaymentRefundAction(
  refundRequestId: string,
  decision: 'approve' | 'reject',
  note: string,
  operationId: string,
) {
  const staff = await getCurrentStaff()
  if (staff.role !== 'admin') return { error: 'Only a clinic administrator may approve or reject a refund.' }
  if (!refundRequestId || !['approve', 'reject'].includes(decision) || note.trim().length < 3 || !operationId) {
    return { error: 'A decision, explanation and operation reference are required.' }
  }
  const supabase = await createClient()
  const { data, error } = await supabase.rpc('decide_patient_payment_refund', {
    p_refund_request_id: refundRequestId,
    p_decision: decision,
    p_note: note.trim(),
    p_operation_id: operationId,
  })
  if (error || !data) {
    console.error('decide_patient_payment_refund failed:', error)
    return { error: process.env.NODE_ENV === 'production' ? 'Refund decision could not be saved.' : (error?.message ?? 'Refund decision failed.') }
  }
  revalidatePath('/billing')
  return { success: true }
}

export async function executePaymentRefundAction(
  refundRequestId: string,
  financialAccountId: string,
  paymentDate: string,
  payoutReference: string,
  proofReference: string,
  operationId: string,
) {
  const staff = await getCurrentStaff()
  if (!['admin', 'billing_clerk'].includes(staff.role)) return { error: 'Only an administrator or billing clerk may execute an approved refund.' }
  if (!refundRequestId || !financialAccountId || !/^\\d{4}-\\d{2}-\\d{2}$/.test(paymentDate) || (!payoutReference.trim() && !proofReference.trim()) || payoutReference.length > 120 || proofReference.length > 180 || !operationId) {
    return { error: 'Select a payout account and date, and enter a payment reference or proof reference.' }
  }
  const supabase = await createClient()
  const { data, error } = await supabase.rpc('execute_patient_payment_refund', {
    p_refund_request_id: refundRequestId,
    p_financial_account_id: financialAccountId,
    p_payment_date: paymentDate,
    p_payout_reference: payoutReference.trim() || null,
    p_proof_reference: proofReference.trim() || null,
    p_operation_id: operationId,
  })
  if (error || !data) {
    console.error('execute_patient_payment_refund failed:', error)
    return { error: process.env.NODE_ENV === 'production' ? 'Refund could not be recorded. Check the approved request and account balance.' : (error?.message ?? 'Refund execution failed.') }
  }
  revalidatePath('/billing')
  return { success: true, journalEntryId: data as string }
}


export async function requestPaymentCorrectionAction(
  paymentId: string, correctionType: 'wrong_patient' | 'incorrect_amount' | 'wrong_method' | 'duplicate',
  payload: Record<string, unknown>, reason: string, evidenceReference: string, operationId: string,
) {
  const staff = await getCurrentStaff()
  if (!['admin','billing_clerk'].includes(staff.role)) return { error: 'Only an administrator or billing clerk may request a payment correction.' }
  if (!paymentId || reason.trim().length < 10 || reason.length > 1000 || evidenceReference.length > 180 || !operationId) {
    return { error: 'Provide a payment, a reason of at least 10 characters and a valid operation reference.' }
  }
  const supabase = await createClient()
  const { data, error } = await supabase.rpc('request_payment_correction', {
    p_payment_id: paymentId, p_correction_type: correctionType, p_proposed_payload: payload,
    p_reason: reason.trim(), p_evidence_reference: evidenceReference.trim() || null, p_operation_id: operationId,
  })
  if (error || !data) return { error: process.env.NODE_ENV === 'production' ? 'Correction request could not be submitted.' : (error?.message ?? 'Correction request failed.') }
  revalidatePath('/billing')
  return { success: true, requestId: data as string }
}

export async function decidePaymentCorrectionAction(
  requestId: string, decision: 'approve' | 'reject', note: string, operationId: string,
) {
  const staff = await getCurrentStaff()
  if (staff.role !== 'admin') return { error: 'Only a clinic administrator may decide a payment correction.' }
  if (!requestId || note.trim().length < 3 || !operationId) return { error: 'A decision note and operation reference are required.' }
  const supabase = await createClient()
  const { data, error } = await supabase.rpc('decide_payment_correction', {
    p_request_id: requestId, p_decision: decision, p_decision_note: note.trim(), p_operation_id: operationId,
  })
  if (error || !data) return { error: process.env.NODE_ENV === 'production' ? 'Correction decision could not be saved.' : (error?.message ?? 'Correction decision failed.') }
  revalidatePath('/billing')
  return { success: true }
}

export async function executePaymentCorrectionAction(requestId: string, operationId: string) {
  const staff = await getCurrentStaff()
  if (staff.role !== 'admin') return { error: 'Only a clinic administrator may execute an approved payment correction.' }
  if (!requestId || !operationId) return { error: 'Correction and operation references are required.' }
  const supabase = await createClient()
  const { data, error } = await supabase.rpc('execute_payment_correction', {
    p_request_id: requestId, p_operation_id: operationId,
  })
  if (error || !data) return { error: process.env.NODE_ENV === 'production' ? 'Payment correction could not be executed. Review eligibility and reconciliation safeguards.' : (error?.message ?? 'Payment correction execution failed.') }
  revalidatePath('/billing')
  return { success: true, result: data }
}


export async function getPatientAllocationCandidatesAction(patientId: string, invoiceId?: string | null) {
  const staff = await getCurrentStaff()
  if (!['admin', 'billing_clerk'].includes(staff.role)) return { error: 'Not authorized to view allocation candidates.' }
  if (!patientId) return { error: 'Select a patient first.' }
  const supabase = await createClient()
  let query = supabase.from('service_charges')
    .select('id,description,category,amount_xaf,patient_portion_xaf,patient_paid_xaf,insurer_portion_xaf,insurer_paid_xaf,status,payment_reconciliation_required,invoice_items(invoice_id)')
    .eq('clinic_id', staff.clinicId).eq('patient_id', patientId)
    .neq('status', 'void').eq('payment_reconciliation_required', false)
    .order('created_at', { ascending: false }).limit(250)
  const { data, error } = await query
  if (error) return { error: process.env.NODE_ENV === 'production' ? 'Unable to load eligible charges.' : error.message }
  const rows = (data ?? []).map((charge: any) => {
    const invoiceIds = (charge.invoice_items ?? []).map((item: any) => item.invoice_id).filter(Boolean)
    const patientBalance = Math.max(0, Number(charge.patient_portion_xaf ?? Math.max(0, Number(charge.amount_xaf) - Number(charge.insurer_portion_xaf ?? 0))) - Number(charge.patient_paid_xaf ?? 0))
    return { id: charge.id, description: charge.description, category: charge.category, patient_balance_xaf: patientBalance,
      invoice_ids: invoiceIds, eligible: patientBalance > 0 && (!invoiceId || invoiceIds.includes(invoiceId)) }
  }).filter((row: any) => row.eligible)
  return { success: true, charges: rows }
}
