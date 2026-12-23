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
  if (openingBalance > 0 && (!/^\\d{4}-\\d{2}-\\d{2}$/.test(openingDate) || !openingReference)) {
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

  const digits = identifierInput.replace(/\\D/g, '')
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
