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
  if (!/^\\d{4}-\\d{2}-\\d{2}$/.test(transferDate) || !description || description.length < 5 || description.length > 300) {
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
