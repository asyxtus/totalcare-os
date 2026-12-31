'use client'

// components/AppShell.tsx

import { useEffect } from 'react'
import { usePathname } from 'next/navigation'
import Link from 'next/link'
import { LayoutDashboard, Siren, ConciergeBell, HeartPulse, Stethoscope, Users, Pill, Microscope, ScanLine, Receipt, Wallet, BedDouble, ShieldCheck, BookOpen, RefreshCw, ClipboardCheck, CalendarDays, type LucideIcon } from 'lucide-react'
import { useNetworkStatus, usePendingSyncCount, useBlockedSyncCount } from '@/lib/hooks/useNetworkStatus'
import PreferenceToggles from '@/components/PreferenceToggles'
import RoleSwitcher from '@/components/RoleSwitcher'
import LogoutButton from '@/components/LogoutButton'
import OnboardingWizard from '@/components/OnboardingWizard'
import CompetencyCenter from '@/components/CompetencyCenter'
import OfflineSyncManager from '@/components/OfflineSyncManager'
import OfflineVaultGate from '@/components/OfflineVaultGate'
import OfflineConsultationContextSync from '@/components/OfflineConsultationContextSync'
import { LangProvider } from '@/lib/i18n/LangContext'
import type { StaffRole } from '@/lib/types'

const NAV_ITEMS: { href:string; labelFr:string; labelEn:string; icon:LucideIcon; roles:StaffRole[] }[] = [
  { href:'/dashboard', labelFr:'Tableau de bord', labelEn:'Dashboard', icon:LayoutDashboard, roles:['admin','doctor','nurse','pharmacist','lab_technician','receptionist','billing_clerk','auditor'] },
  { href:'/clinical-alerts', labelFr:'Alertes cliniques', labelEn:'Clinical Alerts', icon:Siren, roles:['admin','doctor','nurse'] },
  { href:'/clinical-results', labelFr:'Résultats à suivre', labelEn:'Clinical Results', icon:ClipboardCheck, roles:['admin','doctor','nurse'] },
  { href:'/clinical-followups', labelFr:'Suivis cliniques', labelEn:'Clinical Follow-ups', icon:CalendarDays, roles:['admin','doctor','nurse'] },
  { href:'/reception', labelFr:'Réception', labelEn:'Reception', icon:ConciergeBell, roles:['admin','receptionist','doctor','nurse'] },
  { href:'/nursing', labelFr:'Soins infirmiers', labelEn:'Nursing', icon:HeartPulse, roles:['admin','nurse'] },
  { href:'/doctor', labelFr:'Médecin', labelEn:'Doctor', icon:Stethoscope, roles:['admin','doctor'] },
  { href:'/patients', labelFr:'Patients', labelEn:'Patients', icon:Users, roles:['admin','doctor','nurse','receptionist'] },
  { href:'/pharmacy', labelFr:'Pharmacie', labelEn:'Pharmacy', icon:Pill, roles:['admin','pharmacist'] },
  { href:'/laboratory', labelFr:'Laboratoire', labelEn:'Laboratory', icon:Microscope, roles:['admin','lab_technician'] },
  { href:'/offline-lab.html', labelFr:'Labo hors ligne', labelEn:'Offline Lab', icon:Microscope, roles:['admin','doctor'] },
  { href:'/imaging', labelFr:'Imagerie', labelEn:'Imaging', icon:ScanLine, roles:['admin','doctor','lab_technician'] },
  { href:'/billing', labelFr:'Facturation', labelEn:'Billing', icon:Receipt, roles:['admin','receptionist','billing_clerk'] },
  { href:'/financial', labelFr:'Contrôle financier', labelEn:'Financial Control', icon:Wallet, roles:['admin'] },
  { href:'/admissions', labelFr:'Admissions', labelEn:'Admissions', icon:BedDouble, roles:['admin','nurse','doctor'] },
  { href:'/admin', labelFr:'Administration', labelEn:'Administration', icon:ShieldCheck, roles:['admin','auditor'] },
  { href:'/sync', labelFr:'Synchronisation', labelEn:'Sync Center', icon:RefreshCw, roles:['admin','doctor','nurse','receptionist','billing_clerk','auditor'] },
  { href:'/docs', labelFr:'Documentation', labelEn:'Documentation', icon:BookOpen, roles:['admin','doctor','nurse','pharmacist','lab_technician','receptionist','billing_clerk','auditor'] },
]

interface AppShellProps { clinicName:string; staffName:string; staffInitials:string; staffId:string; clinicId:string; staffRole:StaffRole; primaryRole?:StaffRole; availableRoles?:StaffRole[]; lang:'fr'|'en'; children:React.ReactNode }
export default function AppShell({clinicName,staffName,staffInitials,staffId,clinicId,staffRole,primaryRole,availableRoles,lang,children}:AppShellProps){
 const pathname=usePathname(); const isOnline=useNetworkStatus(); const pendingSync=usePendingSyncCount(); const blockedSync=useBlockedSyncCount(); const visibleItems=NAV_ITEMS.filter(i=>i.roles.includes(staffRole))
 useEffect(()=>{try{localStorage.setItem('tc-offline-context',JSON.stringify({clinicId,staffId,clinicName,staffName,lang}))}catch{}},[clinicId,staffId,clinicName,staffName,lang])
 return <div style={{display:'grid',gridTemplateColumns:'200px minmax(0, 1fr)',minHeight:'100vh',alignItems:'start'}} className="shell-grid">
  <nav aria-label={lang==='fr'?'Navigation principale':'Main navigation'} className="sidebar" style={{background:'var(--color-sidebar)',padding:'1.25rem 0',display:'flex',flexDirection:'column',justifyContent:'space-between',position:'sticky',top:0,height:'100dvh',maxHeight:'100dvh',overflowY:'auto',alignSelf:'start'}}><div><p style={{color:'var(--color-text-on-dark)',fontSize:13,fontWeight:500,padding:'0 1.25rem',margin:'0 0 1.5rem'}}>{clinicName}</p><div style={{display:'flex',flexDirection:'column',gap:2}}>{visibleItems.map(item=>{const active=pathname?.startsWith(item.href);const Icon=item.icon;return <Link key={item.href} href={item.href} className="nav-link" data-active={active}>{active&&<svg width="3" height="18" aria-hidden="true" style={{position:'absolute',left:0,top:9}}><polyline points="0,9 1,9 1.5,2 2,16 3,9" stroke="var(--color-accent)" strokeWidth="1.5" fill="none"/></svg>}<Icon size={16} aria-hidden/><span>{lang==='fr'?item.labelFr:item.labelEn}</span></Link>})}</div></div><div style={{padding:'0 1.25rem',display:'flex',flexDirection:'column',gap:10}}>{availableRoles&&availableRoles.length>1&&<RoleSwitcher currentRole={staffRole} availableRoles={availableRoles} lang={lang}/>}<PreferenceToggles lang={lang}/><NetworkIndicator isOnline={isOnline} lang={lang}/><LogoutButton lang={lang}/>{(pendingSync>0||blockedSync>0)&&<Link href="/sync" style={{textDecoration:'none'}} aria-label={lang==='fr'?'Ouvrir le centre de synchronisation':'Open Sync Center'}><SyncBadge pending={pendingSync} blocked={blockedSync} lang={lang}/></Link>}</div></nav>
  <div className="mobile-topbar" style={{display:'none',background:'var(--color-sidebar)',padding:'14px 16px',alignItems:'center',justifyContent:'space-between',gap:10}}><div><p style={{color:'var(--color-text-on-dark)',fontSize:13,fontWeight:500,margin:0}}>{clinicName}</p><NetworkIndicator isOnline={isOnline} lang={lang} compact/></div><div style={{display:'flex',alignItems:'center',gap:8}}>{availableRoles&&availableRoles.length>1&&<RoleSwitcher currentRole={staffRole} availableRoles={availableRoles} lang={lang}/>}<details className="mobile-avatar-menu" style={{position:'relative'}}><summary style={{width:28,height:28,borderRadius:'50%',background:'var(--color-accent)',color:'var(--color-accent-text-on)',display:'flex',alignItems:'center',justifyContent:'center',fontSize:11,fontWeight:500,listStyle:'none',cursor:'pointer'}} aria-label={staffName}>{staffInitials}</summary><div style={{position:'absolute',top:'calc(100% + 6px)',right:0,zIndex:50,background:'var(--color-surface)',border:'1px solid var(--color-border)',borderRadius:'var(--radius-md)',padding:'10px 14px',minWidth:160,boxShadow:'0 4px 16px rgba(0,0,0,.15)'}}><p style={{fontSize:12,fontWeight:500,color:'var(--color-text-primary)',margin:'0 0 8px',whiteSpace:'nowrap'}}>{staffName}</p><LogoutButton lang={lang} compact/></div></details></div></div>
  <main style={{padding:'1.5rem',background:'var(--color-bg)',minWidth:0}}><LangProvider lang={lang}><OfflineVaultGate clinicId={clinicId} staffId={staffId} lang={lang}>{<>{children}<OfflineSyncManager /><OfflineConsultationContextSync /><OnboardingWizard staffId={staffId} clinicId={clinicId} staffRole={staffRole} lang={lang}/><CompetencyCenter staffId={staffId} clinicId={clinicId} staffRole={staffRole} lang={lang}/></>}</OfflineVaultGate></LangProvider></main>
  <nav aria-label={lang==='fr'?'Navigation mobile':'Mobile navigation'} className="mobile-tabbar" style={{display:'none',position:'fixed',bottom:0,left:0,right:0,background:'var(--color-sidebar)',padding:'6px 0 8px',borderTop:'1px solid var(--color-sidebar-surface-raised)',overflowX:'auto',WebkitOverflowScrolling:'touch'}}><div style={{display:'flex',gap:4,padding:'0 8px',minWidth:'max-content'}}>{visibleItems.map(item=>{const active=pathname?.startsWith(item.href);const Icon=item.icon;return <Link key={item.href} href={item.href} style={{display:'flex',flexDirection:'column',alignItems:'center',gap:3,textDecoration:'none',position:'relative',padding:'4px 10px',borderRadius:'var(--radius-sm)',color:active?'var(--color-text-on-dark)':'var(--color-text-on-dark-secondary)',background:active?'var(--color-sidebar-surface-raised)':'transparent',minWidth:52}}><Icon size={18} aria-hidden/><span style={{fontSize:9,whiteSpace:'nowrap'}}>{lang==='fr'?item.labelFr:item.labelEn}</span></Link>})}</div></nav>
  <style jsx>{`@media (max-width:768px){.shell-grid{grid-template-columns:1fr!important}.sidebar{display:none!important}.mobile-topbar{display:flex!important}.mobile-tabbar{display:flex!important}main{padding-bottom:5rem!important}}.mobile-avatar-menu>summary::-webkit-details-marker{display:none}.mobile-avatar-menu>summary{list-style:none}`}</style>
 </div>
}
function NetworkIndicator({isOnline,lang,compact}:{isOnline:boolean;lang:'fr'|'en';compact?:boolean}){return <div style={{display:'flex',alignItems:'center',gap:6,marginTop:compact?3:0}} role="status"><span aria-hidden style={{width:7,height:7,borderRadius:'50%',background:isOnline?'var(--color-success-text)':'var(--color-critical-text)',display:'inline-block'}}/><span style={{fontSize:compact?10:11,color:'var(--color-text-on-dark-secondary)'}}>{isOnline?(lang==='fr'?'En ligne':'Online'):(lang==='fr'?'Hors ligne':'Offline')}</span></div>}
function SyncBadge({pending,blocked,lang}:{pending:number;blocked:number;lang:'fr'|'en'}){return <div style={{display:'flex',flexDirection:'column',gap:2,background:'var(--color-sidebar-surface-raised)',padding:'5px 8px',borderRadius:'var(--radius-sm)'}}>{pending>0&&<span style={{fontSize:11,color:'var(--color-warning-text)'}}>{pending} {lang==='fr'?'en attente de sync':'pending sync'}</span>}{blocked>0&&<span style={{fontSize:11,color:'var(--color-critical-text)'}}>{blocked} {lang==='fr'?'action requise':'needs review'}</span>}</div>}
