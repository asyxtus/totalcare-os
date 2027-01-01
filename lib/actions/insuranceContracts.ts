'use server'

import { createClient } from '@/lib/supabase/server'
import { getCurrentStaff } from '@/lib/auth/getCurrentStaff'
import { revalidatePath } from 'next/cache'

type Result = { success: true } | { error: string }

async function adminContext() {
  const staff = await getCurrentStaff()
  if (staff.role !== 'admin') throw new Error('Only clinic administrators can manage insurance contracts.')
  return { staff, supabase: await createClient() }
}

function requiredText(value: FormDataEntryValue | null, label: string) {
  const text = String(value ?? '').trim()
  if (!text) throw new Error(`${label} is required.`)
  return text
}

function optionalNumber(value: FormDataEntryValue | null, label: string, max?: number): number | null {
  const raw = String(value ?? '').trim()
  if (!raw) return null
  const n = Number(raw)
  if (!Number.isFinite(n) || n < 0 || (max != null && n > max)) throw new Error(`${label} is invalid.`)
  return n
}

function fail(error: unknown): Result {
  return { error: error instanceof Error ? error.message : 'Unable to save insurance contract configuration.' }
}

export async function saveInsuranceContractAction(formData: FormData): Promise<Result> {
  try {
    const { staff, supabase } = await adminContext()
    const id = String(formData.get('id') ?? '').trim()
    const insurerId = requiredText(formData.get('insurer_id'), 'Insurer')
    const contractCode = requiredText(formData.get('contract_code'), 'Contract code').toUpperCase()
    const name = requiredText(formData.get('name'), 'Contract name')
    const effectiveFrom = requiredText(formData.get('effective_from'), 'Effective-from date')
    const effectiveTo = String(formData.get('effective_to') ?? '').trim() || null
    if (effectiveTo && effectiveTo < effectiveFrom) throw new Error('Contract end date cannot precede its start date.')
    const coverage = optionalNumber(formData.get('default_coverage_percentage'), 'Default coverage', 100)
    const reference = String(formData.get('contract_reference') ?? '').trim() || null
    const notes = String(formData.get('notes') ?? '').trim() || null
    const payload = { clinic_id: staff.clinicId, insurer_id: insurerId, contract_code: contractCode, name, effective_from: effectiveFrom, effective_to: effectiveTo, default_coverage_percentage: coverage, contract_reference: reference, notes, updated_by: staff.staffId }
    const query = id
      ? supabase.from('insurance_contracts').update(payload).eq('id', id).eq('clinic_id', staff.clinicId).eq('status', 'draft')
      : supabase.from('insurance_contracts').insert({ ...payload, created_by: staff.staffId, status: 'draft' })
    const { error } = await query
    if (error) throw error
    revalidatePath('/admin')
    return { success: true }
  } catch (error) { return fail(error) }
}

export async function saveInsurancePlanAction(contractId: string, planId: string | null, formData: FormData): Promise<Result> {
  try {
    const { staff, supabase } = await adminContext()
    const planCode = requiredText(formData.get('plan_code'), 'Plan code').toUpperCase()
    const name = requiredText(formData.get('name'), 'Plan name')
    const coverage = optionalNumber(formData.get('default_coverage_percentage'), 'Default coverage', 100)
    const deductible = optionalNumber(formData.get('deductible_per_visit_xaf'), 'Visit deductible') ?? 0
    const annualLimit = optionalNumber(formData.get('annual_benefit_limit_xaf'), 'Annual limit')
    const visitLimit = optionalNumber(formData.get('per_visit_limit_xaf'), 'Per-visit limit')
    const copayPct = optionalNumber(formData.get('default_copay_percentage'), 'Co-payment percentage', 100) ?? 0
    const copayFixed = optionalNumber(formData.get('default_copay_fixed_xaf'), 'Fixed co-payment') ?? 0
    const payload = { clinic_id: staff.clinicId, contract_id: contractId, plan_code: planCode, name, default_coverage_percentage: coverage, deductible_per_visit_xaf: deductible, annual_benefit_limit_xaf: annualLimit, per_visit_limit_xaf: visitLimit, default_copay_percentage: copayPct, default_copay_fixed_xaf: copayFixed, requires_member_card: formData.get('requires_member_card') === 'on', updated_by: staff.staffId }
    const { data: contract, error: contractError } = await supabase.from('insurance_contracts').select('id,status').eq('id', contractId).eq('clinic_id', staff.clinicId).maybeSingle()
    if (contractError || !contract) throw new Error('Contract not found.')
    if (contract.status !== 'draft') throw new Error('Only draft contracts can be edited. Create a new contract version for changes.')
    const query = planId
      ? supabase.from('insurance_contract_plans').update(payload).eq('id', planId).eq('contract_id', contractId).eq('clinic_id', staff.clinicId)
      : supabase.from('insurance_contract_plans').insert({ ...payload, created_by: staff.staffId })
    const { error } = await query
    if (error) throw error
    revalidatePath('/admin')
    return { success: true }
  } catch (error) { return fail(error) }
}

export async function saveInsuranceRuleAction(contractId: string, formData: FormData): Promise<Result> {
  try {
    const { staff, supabase } = await adminContext()
    const { data: contract, error: contractError } = await supabase.from('insurance_contracts').select('id,status').eq('id', contractId).eq('clinic_id', staff.clinicId).maybeSingle()
    if (contractError || !contract) throw new Error('Contract not found.')
    if (contract.status !== 'draft') throw new Error('Only draft contracts can be edited. Create a new contract version for changes.')
    const planId = String(formData.get('plan_id') ?? '').trim() || null
    const serviceCategory = requiredText(formData.get('service_category'), 'Service category')
    const serviceCode = String(formData.get('service_code') ?? '').trim() || null
    const ruleName = requiredText(formData.get('rule_name'), 'Rule name')
    const coverage = optionalNumber(formData.get('coverage_percentage'), 'Coverage percentage', 100)
    const copayPct = optionalNumber(formData.get('copay_percentage'), 'Co-payment percentage', 100)
    const copayFixed = optionalNumber(formData.get('copay_fixed_xaf'), 'Fixed co-payment')
    const deductible = optionalNumber(formData.get('deductible_xaf'), 'Deductible')
    const visitLimit = optionalNumber(formData.get('per_visit_limit_xaf'), 'Per-visit limit')
    const annualLimit = optionalNumber(formData.get('annual_limit_xaf'), 'Annual limit')
    const effectiveFrom = requiredText(formData.get('effective_from'), 'Rule effective-from date')
    const effectiveTo = String(formData.get('effective_to') ?? '').trim() || null
    if (effectiveTo && effectiveTo < effectiveFrom) throw new Error('Rule end date cannot precede its start date.')
    const priority = Number(formData.get('priority') || 100)
    if (!Number.isInteger(priority) || priority < 1 || priority > 10000) throw new Error('Rule priority must be an integer between 1 and 10000.')
    if (formData.get('is_excluded') === 'on' && (coverage != null || (copayPct ?? 0) > 0 || (copayFixed ?? 0) > 0 || (deductible ?? 0) > 0)) throw new Error('An excluded service cannot also have coverage or co-payment values.')
    const payload = { clinic_id: staff.clinicId, contract_id: contractId, plan_id: planId, service_category: serviceCategory, service_code: serviceCode, rule_name: ruleName, priority, is_excluded: formData.get('is_excluded') === 'on', coverage_percentage: coverage, copay_percentage: copayPct, copay_fixed_xaf: copayFixed, deductible_xaf: deductible, per_visit_limit_xaf: visitLimit, annual_limit_xaf: annualLimit, preauthorization_required: formData.get('preauthorization_required') === 'on', effective_from: effectiveFrom, effective_to: effectiveTo, notes: String(formData.get('notes') ?? '').trim() || null, created_by: staff.staffId, updated_by: staff.staffId }
    const { error } = await supabase.from('insurance_contract_rules').insert(payload)
    if (error) throw error
    revalidatePath('/admin')
    return { success: true }
  } catch (error) { return fail(error) }
}

export async function setInsurancePlanStatusAction(contractId: string, planId: string, status: 'active' | 'inactive'): Promise<Result> {
  try {
    const { staff, supabase } = await adminContext()
    const { data: contract } = await supabase.from('insurance_contracts').select('status').eq('id', contractId).eq('clinic_id', staff.clinicId).maybeSingle()
    if (!contract || contract.status !== 'draft') throw new Error('Plans can only be changed while the contract is in draft.')
    const { error } = await supabase.from('insurance_contract_plans').update({ status, updated_by: staff.staffId }).eq('id', planId).eq('contract_id', contractId).eq('clinic_id', staff.clinicId)
    if (error) throw error
    revalidatePath('/admin')
    return { success: true }
  } catch (error) { return fail(error) }
}

export async function endInsuranceRuleAction(contractId: string, ruleId: string, effectiveTo: string): Promise<Result> {
  try {
    const { staff, supabase } = await adminContext()
    const { data: contract } = await supabase.from('insurance_contracts').select('status').eq('id', contractId).eq('clinic_id', staff.clinicId).maybeSingle()
    if (!contract || contract.status !== 'draft') throw new Error('Rules can only be changed while the contract is in draft.')
    if (!/^\d{4}-\d{2}-\d{2}$/.test(effectiveTo)) throw new Error('A valid end date is required.')
    const { error } = await supabase.from('insurance_contract_rules').update({ effective_to: effectiveTo, updated_by: staff.staffId }).eq('id', ruleId).eq('contract_id', contractId).eq('clinic_id', staff.clinicId)
    if (error) throw error
    revalidatePath('/admin')
    return { success: true }
  } catch (error) { return fail(error) }
}

export async function activateInsuranceContractAction(contractId: string): Promise<Result> {
  try {
    const { staff, supabase } = await adminContext()
    const { data: contract, error } = await supabase.from('insurance_contracts').select('id,status,effective_from,effective_to').eq('id', contractId).eq('clinic_id', staff.clinicId).maybeSingle()
    if (error || !contract) throw new Error('Contract not found.')
    if (contract.status !== 'draft') throw new Error('Only draft contracts can be activated.')
    const { data: plans, error: plansError } = await supabase.from('insurance_contract_plans').select('id,status').eq('contract_id', contractId).eq('clinic_id', staff.clinicId).eq('status', 'active')
    if (plansError) throw plansError
    if (!plans?.length) throw new Error('Add at least one active plan before activation.')
    if (contract.effective_to && contract.effective_to < contract.effective_from) throw new Error('Contract dates are invalid.')
    const { error: updateError } = await supabase.from('insurance_contracts').update({ status: 'active', activated_at: new Date().toISOString(), updated_by: staff.staffId }).eq('id', contractId).eq('clinic_id', staff.clinicId).eq('status', 'draft')
    if (updateError) throw updateError
    revalidatePath('/admin')
    return { success: true }
  } catch (error) { return fail(error) }
}

export async function setInsuranceContractStatusAction(contractId: string, status: 'suspended' | 'terminated'): Promise<Result> {
  try {
    const { staff, supabase } = await adminContext()
    const { error } = await supabase.from('insurance_contracts').update({ status, updated_by: staff.staffId }).eq('id', contractId).eq('clinic_id', staff.clinicId).eq('status', 'active')
    if (error) throw error
    revalidatePath('/admin')
    return { success: true }
  } catch (error) { return fail(error) }
}
