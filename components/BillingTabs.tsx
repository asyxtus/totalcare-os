'use client'

// Billing is organised around staff jobs, not database features.
// Keep the underlying workflows and props stable while making navigation predictable.

import { useMemo, useState } from 'react'
import {
  ListOrdered, Siren, UserSearch, ShieldPlus, BadgeCheck, FlaskConical,
  Scale, TrendingUp, ReceiptText, Clock, Wallet, Settings2,
} from 'lucide-react'
import { TabBar, type TabDef } from './ui'

type BillingTab = 'queue' | 'investigations' | 'emergency' | 'account' | 'insurance' | 'aging' | 'approvals' | 'reconciliation' | 'legacyReconciliation' | 'accounts' | 'expenses' | 'revenue' | 'receipts'
type BillingArea = 'cashier' | 'insurance' | 'controls' | 'finance'

interface Props {
  lang?: 'fr' | 'en'
  queueContent: React.ReactNode
  investigationsContent: React.ReactNode
  canPrepareInvestigations?: boolean
  emergencyContent: React.ReactNode
  accountContent: React.ReactNode
  insuranceContent: React.ReactNode
  agingContent: React.ReactNode
  approvalsContent: React.ReactNode
  reconciliationContent: React.ReactNode
  legacyReconciliationContent?: React.ReactNode
  showLegacyReconciliation?: boolean
  financialAccountsContent: React.ReactNode
  expensesContent: React.ReactNode
  revenueContent: React.ReactNode
  receiptsContent: React.ReactNode
}

export default function BillingTabs({
  lang = 'fr', queueContent, investigationsContent, canPrepareInvestigations = false, emergencyContent, accountContent, insuranceContent, agingContent,
  approvalsContent, reconciliationContent, legacyReconciliationContent, financialAccountsContent, expensesContent, revenueContent,
  receiptsContent, showLegacyReconciliation,
}: Props) {
  const fr = lang === 'fr'
  const [activeArea, setActiveArea] = useState<BillingArea>('cashier')
  const [activeTab, setActiveTab] = useState<BillingTab>('queue')

  const contentByTab: Record<BillingTab, React.ReactNode> = {
    queue: queueContent,
    investigations: investigationsContent,
    emergency: emergencyContent,
    account: accountContent,
    insurance: insuranceContent,
    aging: agingContent,
    approvals: approvalsContent,
    reconciliation: reconciliationContent,
    legacyReconciliation: legacyReconciliationContent ?? null,
    accounts: financialAccountsContent,
    expenses: expensesContent,
    revenue: revenueContent,
    receipts: receiptsContent,
  }

  const areas = useMemo(() => [
    {
      id: 'cashier' as const,
      label: fr ? 'Caisse & patients' : 'Cashier & patients',
      description: fr
        ? 'Encaisser les patients, consulter leurs comptes et retrouver les reçus.'
        : 'Select prescribed investigations, prepare bills, collect payments and retrieve receipts.',
      icon: Wallet,
      tabs: [
        { id: 'queue' as const, label: fr ? 'File de caisse' : 'Payment queue', icon: ListOrdered },
        ...(canPrepareInvestigations
          ? [{ id: 'investigations' as const, label: fr ? 'Examens à facturer' : 'Investigations', icon: FlaskConical }]
          : []),
        { id: 'emergency' as const, label: fr ? 'Urgences' : 'Emergency', icon: Siren },
        { id: 'account' as const, label: fr ? 'Comptes patients' : 'Patient accounts', icon: UserSearch },
        { id: 'receipts' as const, label: fr ? 'Reçus' : 'Receipts', icon: ReceiptText },
      ],
    },
    {
      id: 'insurance' as const,
      label: fr ? 'Assurances' : 'Insurance',
      description: fr
        ? 'Gérer les assureurs, les réclamations et les créances à recouvrer.'
        : 'Manage insurers, claims and outstanding insurer receivables.',
      icon: ShieldPlus,
      tabs: [
        { id: 'insurance' as const, label: fr ? 'Assureurs & réclamations' : 'Insurers & claims', icon: ShieldPlus },
        { id: 'aging' as const, label: fr ? 'Créances & ancienneté' : 'Receivables ageing', icon: Clock },
      ],
    },
    {
      id: 'controls' as const,
      label: fr ? 'Contrôles' : 'Controls',
      description: fr
        ? 'Superviser les approbations, les écarts de caisse et les rapprochements.'
        : 'Review approvals, cashier variances and payment reconciliation.',
      icon: Settings2,
      tabs: [
        { id: 'approvals' as const, label: fr ? 'Approbations' : 'Approvals', icon: BadgeCheck },
        { id: 'reconciliation' as const, label: fr ? 'Écarts de caisse' : 'Cash variances', icon: Scale },
        ...(showLegacyReconciliation
          ? [{ id: 'legacyReconciliation' as const, label: fr ? 'Anciens paiements' : 'Legacy payments', icon: ReceiptText }]
          : []),
      ],
    },
    {
      id: 'finance' as const,
      label: fr ? 'Finances' : 'Finance',
      description: fr
        ? 'Consulter les encaissements quotidiens et les transactions.'
        : 'Review daily collections and payment activity.',
      icon: TrendingUp,
      tabs: [
        { id: 'accounts' as const, label: fr ? 'Comptes & soldes' : 'Accounts & balances', icon: Wallet },
        { id: 'expenses' as const, label: fr ? 'Dépenses' : 'Expenses', icon: ReceiptText },
        { id: 'revenue' as const, label: fr ? 'Encaissements' : 'Collections', icon: TrendingUp },
      ],
    },
  ], [fr, showLegacyReconciliation, canPrepareInvestigations])

  const currentArea = areas.find((area) => area.id === activeArea) ?? areas[0]
  const currentTab = currentArea.tabs.some((tab) => tab.id === activeTab)
    ? activeTab
    : currentArea.tabs[0].id

  function selectArea(area: BillingArea) {
    const next = areas.find((item) => item.id === area)
    if (!next) return
    setActiveArea(area)
    setActiveTab(next.tabs[0].id)
  }

  function selectTab(tab: BillingTab) {
    setActiveTab(tab)
  }

  return (
    <section aria-label={fr ? 'Espace facturation et finances' : 'Billing and finance workspace'}>
      <nav
        aria-label={fr ? 'Domaines de facturation' : 'Billing areas'}
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))',
          gap: '8px',
          marginBottom: '12px',
        }}
      >
        {areas.map((area) => {
          const Icon = area.icon
          const active = area.id === activeArea
          return (
            <button
              key={area.id}
              type="button"
              onClick={() => selectArea(area.id)}
              aria-current={active ? 'page' : undefined}
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: '9px',
                minHeight: '54px',
                padding: '10px 12px',
                textAlign: 'left',
                borderRadius: 'var(--radius-md)',
                border: active ? '1px solid var(--color-accent)' : '1px solid var(--color-border)',
                background: active ? 'var(--color-accent-subtle, var(--color-surface))' : 'var(--color-surface)',
                color: 'var(--color-text-primary)',
                cursor: 'pointer',
                font: 'inherit',
              }}
            >
              <Icon size={18} aria-hidden style={{ color: active ? 'var(--color-accent)' : 'var(--color-text-secondary)', flexShrink: 0 }} />
              <span style={{ fontSize: '13px', fontWeight: active ? 650 : 500 }}>{area.label}</span>
            </button>
          )
        })}
      </nav>

      <div style={{ marginBottom: '10px' }}>
        <p style={{ fontSize: '14px', fontWeight: 650, margin: '0 0 3px' }}>{currentArea.label}</p>
        <p style={{ fontSize: '12px', color: 'var(--color-text-secondary)', margin: 0 }}>{currentArea.description}</p>
      </div>

      <TabBar
        tabs={currentArea.tabs as TabDef<BillingTab>[]}
        active={currentTab}
        onChange={selectTab}
      />

      <div style={{ marginTop: '14px' }} key={currentTab}>
        {contentByTab[currentTab]}
      </div>
    </section>
  )
}
