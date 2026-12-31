import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import pg from 'pg'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const connectionString = process.env.MIGRATION_TEST_DATABASE_URL
if (!connectionString) throw new Error('MIGRATION_TEST_DATABASE_URL is required')
const client = new pg.Client({ connectionString })

const id = n => `00000000-0000-4000-8000-${String(n).padStart(12,'0')}`
const ids = {
  clinicA:id(1), clinicB:id(2), patientA:id(11), patientB:id(12),
  receptionist:id(21), receptionistUser:id(31), otherStaff:id(22), otherUser:id(32),
  auditor:id(23), auditorUser:id(33), secondStaff:id(24), secondUser:id(34), adminStaff:id(25), adminUser:id(35), insurer:id(41),
  visitA:id(51), visitB:id(52),
  legacyCharge:id(101), directCharge:id(102), heldCharge:id(103), invoiceBackfillCharge:id(104),
  chargeA:id(105), chargeB:id(106), uninvoicedCharge:id(107), concurrentCharge:id(108),
  invoiceLegacy:id(201), invoiceBackfill:id(202), invoiceA:id(203), invoiceB:id(204), invoiceOverpaid:id(205),
  legacyPayment:id(301), directPayment:id(302), invoiceBackfillPayment:id(303), reversedPayment:id(304), overpaidPayment:id(305), depositFundingPayment:id(306),
  claim:id(401), crossClaim:id(402), labOrder:id(110), labItem:id(111), staleCharge:id(112), depositCharge:id(113), crossClinicPeerCharge:id(114), duplicateCharge:id(115), invoicePeerCharge:id(116), invoiceDeposit:id(206), duplicateInvoiceA:id(207), duplicateInvoiceB:id(208), cashierShift:id(307), duplicatePayment:id(308),
}
async function actor(userId) {
  await client.query('RESET ROLE')
  await client.query('SET ROLE authenticated')
  await client.query("SELECT set_config('request.jwt.claim.sub',$1,false)",[userId])
}
async function expectRejected(fn, pattern) {
  let error
  try { await fn() } catch (e) { error=e }
  assert.ok(error,'Expected database operation to reject')
  if (pattern) assert.match(error.message,pattern)
  return error
}
async function collect(db, patientId, chargeIds, amount, operationId, splits=[{method:'cash',amount,provider_transaction_ref:null}]) {
  return db.query(
    'SELECT public.collect_patient_payment($1,$2::uuid[],$3,$4::jsonb,$5) AS payment_id',
    [patientId,chargeIds,amount,JSON.stringify(splits),operationId]
  )
}
async function main() {
  await client.connect()
  try {
    await client.query('DROP SCHEMA IF EXISTS auth CASCADE')
    await client.query('DROP SCHEMA IF EXISTS public CASCADE')
    await client.query('CREATE SCHEMA public')
    await client.query('GRANT ALL ON SCHEMA public TO postgres')
    await client.query(readFileSync(join(root,'tests/migrations/186_fixture.sql'),'utf8'))

    await client.query('INSERT INTO public.clinics(id,is_active) VALUES ($1,true),($2,true)',[ids.clinicA,ids.clinicB])
    await client.query(`INSERT INTO public.patients(id,clinic_id,full_name,patient_code) VALUES
      ($1,$2,'Synthetic Patient A','TEST-A'),($3,$4,'Synthetic Patient B','TEST-B')`,
      [ids.patientA,ids.clinicA,ids.patientB,ids.clinicB])
    await client.query(`INSERT INTO public.staff(id,clinic_id,auth_user_id,role,active_role,is_active) VALUES
      ($1,$2,$3,'billing_clerk','billing_clerk',true),
      ($4,$5,$6,'receptionist','receptionist',true),
      ($7,$2,$8,'auditor','auditor',true),
      ($9,$2,$10,'billing_clerk','billing_clerk',true),
      ($11,$2,$12,'admin','admin',true)`,
      [ids.receptionist,ids.clinicA,ids.receptionistUser,ids.otherStaff,ids.clinicB,ids.otherUser,ids.auditor,ids.auditorUser,ids.secondStaff,ids.secondUser,ids.adminStaff,ids.adminUser])
    await client.query("INSERT INTO public.cashier_shifts(id,staff_id,status) VALUES ($1,$2,'open')",[ids.cashierShift,ids.receptionist])
    await client.query('INSERT INTO public.insurers(id,clinic_id,name) VALUES ($1,$2,$3)',[ids.insurer,ids.clinicA,'Synthetic Insurer'])
    await client.query('INSERT INTO public.visits(id,clinic_id,patient_id,status) VALUES ($1,$2,$3,$4),($5,$6,$7,$8)',
      [ids.visitA,ids.clinicA,ids.patientA,'billing',ids.visitB,ids.clinicB,ids.patientB,'billing'])
    const crossClinicCharge=id(109)
    ids.crossClinicCharge=crossClinicCharge
    await client.query(`INSERT INTO public.service_charges(
      id,clinic_id,patient_id,visit_id,category,description,amount_xaf,amount_paid_xaf,status,
      patient_portion_xaf,insurer_portion_xaf,insurer_id
    ) VALUES
      ($1,$2,$3,$4,'consultation','Legacy insured charge',1000,100,'partial',700,300,$5),
      ($6,$2,$3,$4,'lab','Legacy direct payment',300,50,'partial',300,0,NULL),
      ($7,$2,$3,$4,'lab','Legacy untraceable collection',200,40,'partial',200,0,NULL),
      ($8,$2,$3,$4,'lab','Legacy invoice payment',400,75,'partial',400,0,NULL),
      ($9,$2,$3,$4,'lab','New insured charge A',1000,0,'pending',700,300,$5),
      ($10,$2,$3,$4,'lab','New patient charge B',500,0,'pending',500,0,NULL),
      ($11,$2,$3,$4,'lab','New uninvoiced charge',200,0,'pending',200,0,NULL),
      ($12,$2,$3,$4,'lab','Concurrency charge',100,0,'pending',100,0,NULL),
      ($13,$14,$15,$16,'lab','Cross-clinic charge',100,0,'pending',100,0,NULL),
      ($17,$2,$3,$4,'lab','Stale gross test charge',600,3000,'paid',600,2400,$5),
      ($18,$2,$3,$4,'lab','Deposit application test charge',200,0,'pending',200,0,NULL),
      ($19,$2,$3,$4,'lab','Cross-clinic peer charge',100,0,'pending',100,0,NULL),
      ($20,$2,$3,$4,'lab','Duplicate invoice charge',500,100,'partial',500,0,NULL),
      ($21,$2,$3,$4,'lab','Other charge on held invoice',100,0,'pending',100,0,NULL)`,
      [ids.legacyCharge,ids.clinicA,ids.patientA,ids.visitA,ids.insurer,
       ids.directCharge,ids.heldCharge,ids.invoiceBackfillCharge,ids.chargeA,ids.chargeB,
       ids.uninvoicedCharge,ids.concurrentCharge,crossClinicCharge,ids.clinicB,ids.patientB,ids.visitB,ids.staleCharge,ids.depositCharge,ids.crossClinicPeerCharge,ids.duplicateCharge,ids.invoicePeerCharge])
    await client.query(`INSERT INTO public.invoices(id,clinic_id,patient_id,visit_id,invoice_number,total_amount_xaf,amount_paid_xaf,status)
      VALUES ($1,$2,$3,$4,'LEGACY-1',1000,100,'partial'),
             ($5,$2,$3,$4,'LEGACY-2',400,75,'partial'),
             ($6,$2,$3,$4,'NEW-A',1000,0,'unpaid'),
             ($7,$2,$3,$4,'NEW-B',500,0,'unpaid'),
             ($8,$2,$3,$4,'OVERPAY-1',3000,3000,'paid'),
             ($9,$2,$3,$4,'DEPOSIT-1',200,0,'unpaid'),
             ($10,$2,$3,$4,'DUP-1',500,100,'partial'),
             ($11,$2,$3,$4,'DUP-2',500,100,'partial')`,
      [ids.invoiceLegacy,ids.clinicA,ids.patientA,ids.visitA,ids.invoiceBackfill,ids.invoiceA,ids.invoiceB,ids.invoiceOverpaid,ids.invoiceDeposit,ids.duplicateInvoiceA,ids.duplicateInvoiceB])
    await client.query('INSERT INTO public.invoice_items(invoice_id,service_charge_id,amount_xaf) VALUES ($1,$2,1000),($3,$4,400),($5,$6,1000),($7,$8,500),($9,$10,3000),($11,$12,200),($13,$14,500),($15,$16,500),($17,$18,100)',
      [ids.invoiceLegacy,ids.legacyCharge,ids.invoiceBackfill,ids.invoiceBackfillCharge,ids.invoiceA,ids.chargeA,ids.invoiceB,ids.chargeB,ids.invoiceOverpaid,ids.staleCharge,ids.invoiceDeposit,ids.depositCharge,ids.duplicateInvoiceA,ids.duplicateCharge,ids.duplicateInvoiceB,ids.duplicateCharge,ids.duplicateInvoiceA,ids.invoicePeerCharge])
    await client.query(`INSERT INTO public.payments(id,clinic_id,invoice_id,patient_id,total_amount_xaf,received_by,status)
      VALUES ($1,$2,$3,$4,100,$5,'completed'),
             ($6,$2,NULL,$4,50,$5,'completed'),
             ($7,$2,$8,$4,75,$5,'completed'),
             ($9,$2,NULL,$4,50,$5,'reversed'),
             ($10,$2,$11,$4,3000,$5,'completed')`,
      [ids.legacyPayment,ids.clinicA,ids.invoiceLegacy,ids.patientA,ids.receptionist,
       ids.directPayment,ids.invoiceBackfillPayment,ids.invoiceBackfill,ids.reversedPayment,ids.overpaidPayment,ids.invoiceOverpaid])
    await client.query('INSERT INTO public.payment_splits(payment_id,method,amount_xaf) VALUES ($1,\'cash\',100),($2,\'cash\',50),($3,\'cash\',75),($4,\'cash\',50),($5,\'cash\',3000)',
      [ids.legacyPayment,ids.directPayment,ids.invoiceBackfillPayment,ids.reversedPayment,ids.overpaidPayment])
    await client.query('INSERT INTO public.payment_allocations(payment_id,service_charge_id,amount_xaf) VALUES ($1,$2,100),($3,$2,50),($4,$5,3000)',
      [ids.legacyPayment,ids.legacyCharge,ids.reversedPayment,ids.overpaidPayment,ids.staleCharge])
    await client.query("INSERT INTO public.payments(id,clinic_id,invoice_id,patient_id,total_amount_xaf,received_by,status) VALUES ($1,$2,NULL,$3,100,$4,'completed')",
      [ids.duplicatePayment,ids.clinicA,ids.patientA,ids.receptionist])
    await client.query("INSERT INTO public.payment_splits(payment_id,method,amount_xaf) VALUES ($1,'cash',100)",[ids.duplicatePayment])
    await client.query('INSERT INTO public.payment_allocations(payment_id,service_charge_id,amount_xaf) VALUES ($1,$2,100)',[ids.duplicatePayment,ids.duplicateCharge])
    await client.query(`INSERT INTO public.audit_log(clinic_id,staff_id,action,entity_type,entity_id,details)
      VALUES
        ($1,$2,'billing.direct_charge_collection','service_charge',$3,
          jsonb_build_object('payment_id',$4::uuid::text,'charge_ids',jsonb_build_array($3::uuid::text),'amount',50,'method','cash')),
        ($1,$2,'billing.direct_charge_collection','service_charge',$5::uuid,
          jsonb_build_object('charge_ids',jsonb_build_array($5::uuid::text),'amount',40,'method','cash'))`,
      [ids.clinicA,ids.receptionist,ids.directCharge,ids.directPayment,ids.heldCharge])
    await client.query('INSERT INTO public.insurance_claims(id,clinic_id,insurer_id,claim_number,status,total_claimed_xaf,total_approved_xaf) VALUES ($1,$2,$3,\'CLM-TEST-1\',\'partially_approved\',600,500)',
      [ids.claim,ids.clinicA,ids.insurer])
    await client.query('INSERT INTO public.insurance_claim_items(claim_id,service_charge_id,amount_xaf) VALUES ($1,$2,300),($1,$3,300)',
      [ids.claim,ids.legacyCharge,ids.chargeA])
    await client.query("INSERT INTO public.insurance_claims(id,clinic_id,insurer_id,claim_number,status,total_claimed_xaf,total_approved_xaf) VALUES ($1,$2,$3,'CLM-CROSS','approved',100,100)",
      [ids.crossClaim,ids.clinicA,ids.insurer])
    await client.query('INSERT INTO public.insurance_claim_items(claim_id,service_charge_id,amount_xaf) VALUES ($1,$2,100)',
      [ids.crossClaim,ids.crossClinicCharge])

    const migration=readFileSync(join(root,'migrations/186_atomic_patient_and_insurer_payment_engine.sql'),'utf8')
    await client.query(migration)
    const createdInvoice=await client.query(
      'SELECT public.open_invoice_for_charges($1::uuid[],$2::uuid) AS invoice_id',
      [[ids.uninvoicedCharge,ids.concurrentCharge],ids.receptionist]
    )
    const createdInvoiceId=createdInvoice.rows[0].invoice_id
    const createdInvoiceCheck=await client.query(
      'SELECT invoice_number,total_amount_xaf,patient_total_xaf,insurer_total_xaf FROM public.invoices WHERE id=$1',
      [createdInvoiceId]
    )
    assert.ok(createdInvoiceCheck.rows[0].invoice_number,'invoice number trigger should populate a number')
    assert.equal(createdInvoiceCheck.rows[0].total_amount_xaf,'300.00')
    assert.equal(createdInvoiceCheck.rows[0].patient_total_xaf,'300.00')
    assert.equal(createdInvoiceCheck.rows[0].insurer_total_xaf,'0.00')
    const invoiceRetry=await client.query(
      'SELECT public.open_invoice_for_charges($1::uuid[],$2::uuid) AS invoice_id',
      [[ids.uninvoicedCharge,ids.concurrentCharge],ids.receptionist]
    )
    assert.equal(invoiceRetry.rows[0].invoice_id,createdInvoiceId,'repeated invoice preparation returns the existing invoice')
    const staleInvoice=await client.query('SELECT public.open_invoice_for_charge($1,$2) AS invoice_id',[ids.staleCharge,ids.receptionist])
    const staleInvoiceCheck=await client.query(
      'SELECT total_amount_xaf,patient_total_xaf,insurer_total_xaf FROM public.invoices WHERE id=$1',[staleInvoice.rows[0].invoice_id]
    )
    assert.deepEqual(staleInvoiceCheck.rows[0],{total_amount_xaf:'3000.00',patient_total_xaf:'600.00',insurer_total_xaf:'2400.00'})
    const staleInvoicePaid=await client.query('SELECT patient_paid_xaf,insurer_paid_xaf,amount_paid_xaf,status::text FROM public.invoices WHERE id=$1',[staleInvoice.rows[0].invoice_id])
    assert.deepEqual(staleInvoicePaid.rows[0],{patient_paid_xaf:'600.00',insurer_paid_xaf:'0.00',amount_paid_xaf:'3000.00',status:'partial'},'legacy invoice preserves gross amount received and unapplied overpayment credit')
    const overpaidCharge=await client.query('SELECT patient_paid_xaf,insurer_paid_xaf,amount_paid_xaf,payment_reconciliation_required FROM public.service_charges WHERE id=$1',[ids.staleCharge])
    assert.deepEqual(overpaidCharge.rows[0],{patient_paid_xaf:'600.00',insurer_paid_xaf:'0.00',amount_paid_xaf:'600.00',payment_reconciliation_required:false})
    const overpaidReceipt=await client.query('SELECT unapplied_amount_xaf FROM public.payments WHERE id=$1',[ids.overpaidPayment])
    assert.equal(overpaidReceipt.rows[0].unapplied_amount_xaf,'2400.00','traceable patient overpayment becomes unapplied credit')
    const overpaidInvoice=await client.query('SELECT patient_paid_xaf,insurer_paid_xaf,unapplied_amount_xaf,status::text FROM public.invoices WHERE id=$1',[ids.invoiceOverpaid])
    assert.deepEqual(overpaidInvoice.rows[0],{patient_paid_xaf:'600.00',insurer_paid_xaf:'0.00',unapplied_amount_xaf:'2400.00',status:'partial'})
    await actor(ids.adminUser)
    await client.query('SELECT public.reverse_payment_atomic($1,$2,$3)',[ids.overpaidPayment,'Reverse overpayment test',id(940)])
    const overpaidReversed=await client.query('SELECT status,unapplied_amount_xaf FROM public.payments WHERE id=$1',[ids.overpaidPayment])
    assert.deepEqual(overpaidReversed.rows[0],{status:'reversed',unapplied_amount_xaf:'0.00'})
    const overpaidInvoiceReversed=await client.query('SELECT patient_paid_xaf,insurer_paid_xaf,amount_paid_xaf,unapplied_amount_xaf,status::text FROM public.invoices WHERE id=$1',[ids.invoiceOverpaid])
    assert.deepEqual(overpaidInvoiceReversed.rows[0],{patient_paid_xaf:'0.00',insurer_paid_xaf:'0.00',amount_paid_xaf:'0.00',unapplied_amount_xaf:'0.00',status:'unpaid'})
    const duplicateChargeCheck=await client.query(
      'SELECT patient_paid_xaf,insurer_paid_xaf,amount_paid_xaf,payment_reconciliation_required,payment_reconciliation_reason FROM public.service_charges WHERE id=$1',
      [ids.duplicateCharge]
    )
    assert.deepEqual(duplicateChargeCheck.rows[0],{
      patient_paid_xaf:'100.00',insurer_paid_xaf:'0.00',amount_paid_xaf:'100.00',
      payment_reconciliation_required:true,payment_reconciliation_reason:'duplicate_invoice_link'
    },'duplicate invoice hold preserves traceable payment allocations')
    const duplicateInvoiceHolds=await client.query(
      'SELECT count(*)::int n FROM public.invoices WHERE id=ANY($1::uuid[]) AND payment_reconciliation_required',
      [[ids.duplicateInvoiceA,ids.duplicateInvoiceB]]
    )
    assert.equal(duplicateInvoiceHolds.rows[0].n,2,'all invoices containing the duplicated charge are held')
    const invoicePeerHold=await client.query(
      'SELECT payment_reconciliation_required,payment_reconciliation_reason FROM public.service_charges WHERE id=$1',
      [ids.invoicePeerCharge]
    )
    assert.deepEqual(invoicePeerHold.rows[0],{payment_reconciliation_required:true,payment_reconciliation_reason:'invoice_reconciliation_hold'},'all charges on a duplicate-held invoice are blocked from collection')
    await actor(ids.receptionistUser)
    await expectRejected(()=>collect(client,ids.patientA,[ids.duplicateCharge],10,id(941)),/reconciliation/)
    await actor(ids.adminUser)
    await expectRejected(
      ()=>client.query('SELECT public.reverse_payment_atomic($1,$2,$3)',[ids.duplicatePayment,'Unsafe duplicate invoice reversal',id(942)]),
      /reconciliation hold/
    )
    const prepaidInvoice=await client.query(
      'SELECT public.open_invoice_for_charge($1,$2) AS invoice_id',[ids.directCharge,ids.receptionist]
    )
    const prepaidInvoiceCheck=await client.query(
      'SELECT total_amount_xaf,patient_total_xaf,patient_paid_xaf,amount_paid_xaf,status::text FROM public.invoices WHERE id=$1',[prepaidInvoice.rows[0].invoice_id]
    )
    assert.deepEqual(prepaidInvoiceCheck.rows[0],{total_amount_xaf:'300.00',patient_total_xaf:'300.00',patient_paid_xaf:'50.00',amount_paid_xaf:'50.00',status:'partial'},'new invoice inherits a traceable pre-invoice patient payment')
    const staleInvoiceRetry=await client.query(
      'SELECT public.open_invoice_for_charge($1,$2) AS invoice_id',[ids.staleCharge,ids.receptionist]
    )
    assert.equal(staleInvoiceRetry.rows[0].invoice_id,staleInvoice.rows[0].invoice_id,'single-charge invoice preparation is idempotent')
    await expectRejected(
      ()=>client.query('SELECT public.open_invoice_for_charges($1::uuid[],$2::uuid)',[[ids.crossClinicPeerCharge,ids.crossClinicCharge],ids.receptionist]),
      /All charges must belong to one patient, clinic and encounter/
    )
    await client.query('INSERT INTO public.lab_orders(id,visit_id) VALUES ($1,$2)',[ids.labOrder,ids.visitA])
    await client.query('INSERT INTO public.lab_order_items(id,lab_order_id,service_charge_id,clinic_id) VALUES ($1,$2,$3,$4)',[ids.labItem,ids.labOrder,ids.chargeB,ids.clinicA])

    const backfill=await client.query(`
      SELECT
        (SELECT patient_paid_xaf FROM public.service_charges WHERE id=$1) AS allocated_invoice,
        (SELECT patient_paid_xaf FROM public.service_charges WHERE id=$2) AS direct_receipt,
        (SELECT payment_reconciliation_required FROM public.service_charges WHERE id=$3) AS held,
        (SELECT patient_paid_xaf FROM public.service_charges WHERE id=$4) AS reconstructed_invoice,
        (SELECT patient_total_xaf FROM public.invoices WHERE id=$5) AS invoice_patient_total,
        (SELECT insurer_total_xaf FROM public.invoices WHERE id=$5) AS invoice_insurer_total
    `,[ids.legacyCharge,ids.directCharge,ids.heldCharge,ids.invoiceBackfillCharge,ids.invoiceLegacy])
    assert.deepEqual(backfill.rows[0],{
      allocated_invoice:'100.00',direct_receipt:'50.00',held:true,
      reconstructed_invoice:'75.00',invoice_patient_total:'700.00',invoice_insurer_total:'300.00'
    })

    const acl=await client.query(`
      SELECT has_function_privilege('anon','public.collect_patient_payment(uuid,uuid[],numeric,jsonb,uuid)','EXECUTE') anon_exec,
             has_function_privilege('authenticated','public.collect_patient_payment(uuid,uuid[],numeric,jsonb,uuid)','EXECUTE') auth_exec,
             has_function_privilege('anon','public.get_patient_deposit_balance(uuid,uuid)','EXECUTE') deposit_anon_exec,
             has_function_privilege('authenticated','public.get_patient_deposit_balance(uuid,uuid)','EXECUTE') deposit_auth_exec,
             has_function_privilege('anon','public.cashier_queue_summary(uuid)','EXECUTE') queue_anon_exec,
             has_function_privilege('authenticated','public.cashier_queue_summary(uuid)','EXECUTE') queue_auth_exec,
             has_table_privilege('anon','public.daily_revenue_by_method','SELECT') revenue_anon_select,
             has_table_privilege('authenticated','public.daily_revenue_by_method','SELECT') revenue_auth_select
    `)
    assert.deepEqual(acl.rows[0],{anon_exec:false,auth_exec:true,deposit_anon_exec:false,deposit_auth_exec:true,queue_anon_exec:false,queue_auth_exec:true,revenue_anon_select:false,revenue_auth_select:true})

    await actor(ids.receptionistUser)
    await expectRejected(()=>collect(client,ids.patientA,[ids.depositCharge],50,id(905),[{method:'deposit',amount:50,provider_transaction_ref:null}]),/Deposit tender can only be used/)
    const depositFunding=await client.query(
      'SELECT public.record_patient_deposit_atomic($1,$2,$3,$4,$5,$6) AS payment_id',
      [ids.clinicA,ids.patientA,150,'cash','Synthetic deposit',id(916)]
    )
    const depositFundingId=depositFunding.rows[0].payment_id
    assert.ok(depositFundingId)
    const depositReplay=await client.query(
      'SELECT public.record_patient_deposit_atomic($1,$2,$3,$4,$5,$6) AS payment_id',
      [ids.clinicA,ids.patientA,150,'cash','Synthetic deposit',id(916)]
    )
    assert.equal(depositReplay.rows[0].payment_id,depositFundingId,'deposit funding replay returns the same receipt')
    await expectRejected(()=>client.query(
      'SELECT public.record_patient_deposit_atomic($1,$2,$3,$4,$5,$6)',
      [ids.clinicA,ids.patientA,151,'cash','Synthetic deposit',id(916)]
    ),/different actor or deposit/)
    assert.equal((await client.query('SELECT public.get_patient_deposit_balance($1,$2) balance',[ids.clinicA,ids.patientA])).rows[0].balance,'150.00')
    const depositFundingReceipt=await client.query(
      'SELECT p.total_amount_xaf,p.unapplied_amount_xaf,p.cashier_shift_id,count(ps.id)::int split_count,min(ps.method::text) method FROM public.payments p JOIN public.payment_splits ps ON ps.payment_id=p.id WHERE p.id=$1 GROUP BY p.id',
      [depositFundingId]
    )
    assert.deepEqual(depositFundingReceipt.rows[0],{total_amount_xaf:'150.00',unapplied_amount_xaf:'150.00',cashier_shift_id:ids.cashierShift,split_count:1,method:'cash'})

    const depositApply=await client.query(
      'SELECT public.apply_patient_deposit_atomic($1,$2,$3,$4,$5) AS payment_id',
      [ids.clinicA,ids.patientA,ids.invoiceDeposit,100,id(917)]
    )
    const depositApplyId=depositApply.rows[0].payment_id
    const depositApplyReplay=await client.query(
      'SELECT public.apply_patient_deposit_atomic($1,$2,$3,$4,$5) AS payment_id',
      [ids.clinicA,ids.patientA,ids.invoiceDeposit,100,id(917)]
    )
    assert.equal(depositApplyReplay.rows[0].payment_id,depositApplyId,'deposit application replay returns the same receipt')
    const depositApplyReceipt=await client.query(
      'SELECT p.total_amount_xaf,p.cashier_shift_id,count(ps.id)::int split_count,min(ps.method::text) method,count(pa.id)::int allocation_count,sum(pa.amount_xaf) allocated FROM public.payments p JOIN public.payment_splits ps ON ps.payment_id=p.id LEFT JOIN public.payment_allocations pa ON pa.payment_id=p.id WHERE p.id=$1 GROUP BY p.id',
      [depositApplyId]
    )
    assert.deepEqual(depositApplyReceipt.rows[0],{total_amount_xaf:'100.00',cashier_shift_id:null,split_count:1,method:'deposit',allocation_count:1,allocated:'100.00'})
    assert.equal((await client.query('SELECT public.get_patient_deposit_balance($1,$2) balance',[ids.clinicA,ids.patientA])).rows[0].balance,'50.00')
    assert.equal((await client.query("SELECT count(*)::int n FROM public.daily_revenue_by_method WHERE clinic_id=$1 AND method='deposit'",[ids.clinicA])).rows[0].n,0,'deposit application is not recognized as new revenue a second time')
    assert.equal((await client.query('SELECT unapplied_amount_xaf FROM public.payments WHERE id=$1',[depositFundingId])).rows[0].unapplied_amount_xaf,'50.00')
    assert.equal((await client.query('SELECT patient_paid_xaf,status::text FROM public.service_charges WHERE id=$1',[ids.depositCharge])).rows[0].patient_paid_xaf,'100.00')
    assert.equal((await client.query('SELECT patient_paid_xaf,status::text FROM public.invoices WHERE id=$1',[ids.invoiceDeposit])).rows[0].patient_paid_xaf,'100.00')
    await expectRejected(()=>client.query(
      'SELECT public.apply_patient_deposit_atomic($1,$2,$3,$4,$5)',
      [ids.clinicA,ids.patientA,ids.invoiceDeposit,101,id(917)]
    ),/different actor or deposit application/)
    await actor(ids.adminUser)
    await client.query('SELECT public.reverse_payment_atomic($1,$2,$3)',[depositApplyId,'Reverse deposit application',id(918)])
    assert.equal((await client.query('SELECT public.get_patient_deposit_balance($1,$2) balance',[ids.clinicA,ids.patientA])).rows[0].balance,'150.00')
    assert.equal((await client.query('SELECT unapplied_amount_xaf FROM public.payments WHERE id=$1',[depositFundingId])).rows[0].unapplied_amount_xaf,'150.00','reversing deposit application restores the source receipt balance')
    assert.equal((await client.query('SELECT patient_paid_xaf,status::text FROM public.service_charges WHERE id=$1',[ids.depositCharge])).rows[0].patient_paid_xaf,'0.00')
    await client.query('SELECT public.reverse_payment_atomic($1,$2,$3)',[depositFundingId,'Reverse unused deposit',id(919)])
    assert.equal((await client.query('SELECT public.get_patient_deposit_balance($1,$2) balance',[ids.clinicA,ids.patientA])).rows[0].balance,'0.00','reversing the original deposit removes the remaining credit')
    assert.deepEqual((await client.query('SELECT status,unapplied_amount_xaf FROM public.payments WHERE id=$1',[depositFundingId])).rows[0],{status:'reversed',unapplied_amount_xaf:'0.00'})
    await expectRejected(()=>collect(client,ids.patientA,[ids.chargeA],701,id(901)),/exceeds/)
    await expectRejected(()=>collect(client,ids.patientA,[ids.chargeA,ids.chargeA],100,id(902)),/Duplicate/)
    await expectRejected(()=>collect(client,ids.patientA,[ids.heldCharge],20,id(903)),/held for legacy/)
    await expectRejected(()=>collect(client,ids.patientA,[ids.crossClinicCharge],10,id(904)),/do not belong to this patient and clinic/)

    const encounterCallsBeforeFirst=Number((await client.query('SELECT count(*)::int n FROM public.encounter_reconcile_calls WHERE visit_id=$1',[ids.visitA])).rows[0].n)
    const op=id(910)
    const first=await collect(client,ids.patientA,[ids.legacyCharge,ids.chargeB],800,op)
    const paymentId=first.rows[0].payment_id
    const replay=await collect(client,ids.patientA,[ids.legacyCharge,ids.chargeB],800,op)
    assert.equal(replay.rows[0].payment_id,paymentId,'same actor/payload returns original payment')
    await actor(ids.secondUser)
    await expectRejected(()=>collect(client,ids.patientA,[ids.legacyCharge,ids.chargeB],800,op),/different actor or payment payload/)
    await actor(ids.receptionistUser)
    await expectRejected(()=>collect(client,ids.patientA,[ids.legacyCharge,ids.chargeB],700,op),/different actor or payment payload/)

    const payment=await client.query('SELECT invoice_id,patient_id,payer_type,total_amount_xaf FROM public.payments WHERE id=$1',[paymentId])
    assert.equal(payment.rows[0].invoice_id,null,'multi-invoice collection is not attached to one invoice')
    assert.equal(payment.rows[0].patient_id,ids.patientA)
    assert.equal(payment.rows[0].payer_type,'patient')
    const allocations=await client.query('SELECT count(*)::int n,sum(amount_xaf) total FROM public.payment_allocations WHERE payment_id=$1',[paymentId])
    assert.deepEqual(allocations.rows[0],{n:2,total:'800.00'})
    const chargeBalances=await client.query('SELECT id,patient_paid_xaf,status::text FROM public.service_charges WHERE id=ANY($1::uuid[]) ORDER BY id',[ [ids.legacyCharge,ids.chargeB] ])
    const a=chargeBalances.rows.find(x=>x.id===ids.legacyCharge)
    const b=chargeBalances.rows.find(x=>x.id===ids.chargeB)
    assert.equal(a.patient_paid_xaf,'700.00')
    assert.equal(a.status,'paid')
    assert.equal(b.patient_paid_xaf,'200.00')
    assert.equal(b.status,'partial')
    const invoiceBalances=await client.query('SELECT id,patient_paid_xaf,amount_paid_xaf,status::text FROM public.invoices WHERE id=ANY($1::uuid[])',[ [ids.invoiceLegacy,ids.invoiceB] ])
    assert.equal(invoiceBalances.rows.find(x=>x.id===ids.invoiceLegacy).patient_paid_xaf,'700.00')
    assert.equal(invoiceBalances.rows.find(x=>x.id===ids.invoiceB).patient_paid_xaf,'200.00')
    const labPartial=await client.query('SELECT billing_status FROM public.lab_order_items WHERE id=$1',[ids.labItem])
    assert.equal(labPartial.rows[0].billing_status,'pending_payment','partial patient collection must not mark the lab item paid')
    const firstEncounterCalls=await client.query('SELECT count(*)::int n FROM public.encounter_reconcile_calls WHERE visit_id=$1',[ids.visitA])
    assert.equal(firstEncounterCalls.rows[0].n-encounterCallsBeforeFirst,1,'one payment spanning multiple charges reconciles the visit once')

    const encounterCallsBeforeSecond=firstEncounterCalls.rows[0].n
    await collect(client,ids.patientA,[ids.chargeB],300,id(915))
    const labPaid=await client.query('SELECT billing_status FROM public.lab_order_items WHERE id=$1',[ids.labItem])
    assert.equal(labPaid.rows[0].billing_status,'paid','full patient collection clears the linked lab item')
    const secondEncounterCalls=await client.query('SELECT count(*)::int n FROM public.encounter_reconcile_calls WHERE visit_id=$1',[ids.visitA])
    assert.equal(secondEncounterCalls.rows[0].n-encounterCallsBeforeSecond,1,'lab-item trigger is suppressed and the second payment reconciles once')

    await actor(ids.otherUser)
    await expectRejected(()=>collect(client,ids.patientA,[ids.uninvoicedCharge],10,op),/No active staff membership/)
    await actor(ids.auditorUser)
    await expectRejected(()=>collect(client,ids.patientA,[ids.uninvoicedCharge],10,id(911)),/not authorized/)
    await client.query("SELECT set_config('request.jwt.claim.sub','',false)")
    await expectRejected(()=>collect(client,ids.patientA,[ids.uninvoicedCharge],10,id(912)),/Authentication is required/)

    await actor(ids.receptionistUser)
    await expectRejected(
      ()=>client.query('SELECT public.record_insurance_claim_payment($1,$2,$3)',[ids.crossClaim,50,id(925)]),
      /outside its clinic or insurer/
    )
    const insurerOp=id(920)
    const insurerPayment=await client.query(
      'SELECT public.record_insurance_claim_payment($1,$2,$3) AS payment_id',[ids.claim,200,insurerOp]
    )
    const insurerPaymentId=insurerPayment.rows[0].payment_id
    const insurerReplay=await client.query(
      'SELECT public.record_insurance_claim_payment($1,$2,$3) AS payment_id',[ids.claim,200,insurerOp]
    )
    assert.equal(insurerReplay.rows[0].payment_id,insurerPaymentId)
    await client.query("UPDATE public.staff SET active_role='receptionist' WHERE id=$1",[ids.receptionist])
    const insurerRoleReplay=await client.query(
      'SELECT public.record_insurance_claim_payment($1,$2,$3) AS payment_id',[ids.claim,200,insurerOp]
    )
    assert.equal(insurerRoleReplay.rows[0].payment_id,insurerPaymentId,'same actor can replay after role change')
    await expectRejected(
      ()=>client.query('SELECT public.record_insurance_claim_payment($1,$2,$3) AS payment_id',[ids.claim,1,id(922)]),
      /not authorized/
    )
    await client.query("UPDATE public.staff SET active_role='billing_clerk' WHERE id=$1",[ids.receptionist])
    const insurerRecord=await client.query('SELECT patient_id,insurer_id,payer_type FROM public.payments WHERE id=$1',[insurerPaymentId])
    assert.equal(insurerRecord.rows[0].patient_id,null)
    assert.equal(insurerRecord.rows[0].insurer_id,ids.insurer)
    assert.equal(insurerRecord.rows[0].payer_type,'insurer')
    const insurerAlloc=await client.query('SELECT count(*)::int n,sum(amount_xaf) total,min(payer_type) payer FROM public.payment_allocations WHERE payment_id=$1',[insurerPaymentId])
    assert.deepEqual(insurerAlloc.rows[0],{n:1,total:'200.00',payer:'insurer'})
    const insurerBalance=await client.query('SELECT insurer_paid_xaf,patient_paid_xaf,amount_paid_xaf FROM public.service_charges WHERE id=$1',[ids.legacyCharge])
    assert.equal(insurerBalance.rows[0].insurer_paid_xaf,'200.00')
    assert.equal(insurerBalance.rows[0].patient_paid_xaf,'700.00','insurer payment does not reduce patient balance')
    assert.equal(insurerBalance.rows[0].amount_paid_xaf,'900.00','legacy gross paid total includes both payer receipts')

    const secondInsurer=await client.query(
      'SELECT public.record_insurance_claim_payment($1,$2,$3) AS payment_id',[ids.claim,300,id(921)]
    )
    const claimStatus=await client.query('SELECT status FROM public.insurance_claims WHERE id=$1',[ids.claim])
    assert.equal(claimStatus.rows[0].status,'partially_approved','a partially approved claim remains open after the approved amount is remitted')
    assert.ok(secondInsurer.rows[0].payment_id)
    const insurerMultiReceipt=await client.query(
      'SELECT p.total_amount_xaf,count(DISTINCT ps.id)::int split_count,count(DISTINCT pa.id)::int allocation_count,sum(pa.amount_xaf) allocated,min(pa.payer_type) payer FROM public.payments p JOIN public.payment_splits ps ON ps.payment_id=p.id JOIN public.payment_allocations pa ON pa.payment_id=p.id WHERE p.id=$1 GROUP BY p.id',
      [secondInsurer.rows[0].payment_id]
    )
    assert.deepEqual(insurerMultiReceipt.rows[0],{total_amount_xaf:'300.00',split_count:1,allocation_count:2,allocated:'300.00',payer:'insurer'},'one insurer remittance creates one receipt with multiple allocations')
    await expectRejected(
      ()=>client.query('SELECT public.record_insurance_claim_payment($1,$2,$3) AS payment_id',[ids.claim,1,id(923)]),
      /exceeds the outstanding insurer claim balance/
    )
    await client.query("UPDATE public.insurance_claims SET total_approved_xaf=600,status='approved' WHERE id=$1",[ids.claim])
    const finalInsurer=await client.query(
      'SELECT public.record_insurance_claim_payment($1,$2,$3) AS payment_id',[ids.claim,100,id(924)]
    )
    const claimFullyPaid=await client.query('SELECT status FROM public.insurance_claims WHERE id=$1',[ids.claim])
    assert.equal(claimFullyPaid.rows[0].status,'paid','claim is paid only after all insurer liability is received')

    const secondInsurerPaymentId=secondInsurer.rows[0].payment_id
    await actor(ids.adminUser)
    await client.query('SELECT public.reverse_payment_atomic($1,$2,$3)',[secondInsurerPaymentId,'Insurer remittance correction',id(926)])
    await client.query("UPDATE public.staff SET active_role='billing_clerk' WHERE id=$1",[ids.adminStaff])
    await client.query('SELECT public.reverse_payment_atomic($1,$2,$3)',[secondInsurerPaymentId,'Insurer remittance correction',id(926)])
    await expectRejected(
      ()=>client.query('SELECT public.reverse_payment_atomic($1,$2,$3)',[secondInsurerPaymentId,'New reversal',id(936)]),
      /Only an active clinic administrator/
    )
    await client.query("UPDATE public.staff SET active_role='admin' WHERE id=$1",[ids.adminStaff])
    const claimAfterReversal=await client.query('SELECT status FROM public.insurance_claims WHERE id=$1',[ids.claim])
    assert.equal(claimAfterReversal.rows[0].status,'approved','reversing insurer money reopens the claim receivable')
    const insurerAfterReversal=await client.query('SELECT insurer_paid_xaf,patient_paid_xaf,amount_paid_xaf FROM public.service_charges WHERE id=$1',[ids.legacyCharge])
    assert.equal(insurerAfterReversal.rows[0].insurer_paid_xaf,'200.00')
    assert.equal(insurerAfterReversal.rows[0].patient_paid_xaf,'700.00','insurer reversal does not change patient paid balance')
    assert.equal(insurerAfterReversal.rows[0].amount_paid_xaf,'900.00','insurer reversal restores the gross paid total')
    const cashierQueue=await client.query('SELECT balance_xaf,charges_json FROM public.cashier_queue_summary($1) WHERE patient_id=$2',[ids.clinicA,ids.patientA])
    const queuedCharges=cashierQueue.rows[0]?.charges_json ?? []
    const queuedChargeA=queuedCharges.find((charge)=>charge.id===ids.chargeA)
    assert.ok(queuedChargeA,'unpaid patient portion remains in cashier queue after insurer remittance')
    assert.equal(queuedChargeA.balance,700,'cashier queue balance is patient liability, not gross less all payer receipts')
    assert.equal(queuedChargeA.insurer_owes,200,'queue shows only the insurer receivable still outstanding')
    assert.ok(!queuedCharges.some((charge)=>charge.id===ids.heldCharge),'unreconciled legacy charge is excluded from cashier queue')
    assert.ok(!queuedCharges.some((charge)=>charge.id===ids.duplicateCharge),'duplicate-invoice charge is excluded from cashier queue')
    const insurerPaymentStatus=await client.query('SELECT status FROM public.payments WHERE id=$1',[secondInsurerPaymentId])
    assert.equal(insurerPaymentStatus.rows[0].status,'reversed')
    await client.query('SELECT public.reverse_payment_atomic($1,$2,$3)',[secondInsurerPaymentId,'Insurer remittance correction',id(926)])

    await actor(ids.receptionistUser)
    const patientPayment=await collect(client,ids.patientA,[ids.uninvoicedCharge],50,id(927))
    const patientPaymentId=patientPayment.rows[0].payment_id
    await expectRejected(
      ()=>client.query('SELECT public.reverse_payment_atomic($1,$2,$3)',[patientPaymentId,'Duplicate receipt correction',id(928)]),
      /Only an active clinic administrator/
    )
    await actor(ids.adminUser)
    await client.query('SELECT public.reverse_payment_atomic($1,$2,$3)',[patientPaymentId,'Duplicate receipt correction',id(929)])
    const reversedPatientCharge=await client.query('SELECT patient_paid_xaf,amount_paid_xaf,status::text FROM public.service_charges WHERE id=$1',[ids.uninvoicedCharge])
    assert.equal(reversedPatientCharge.rows[0].patient_paid_xaf,'0.00')
    assert.equal(reversedPatientCharge.rows[0].amount_paid_xaf,'0.00')
    assert.equal(reversedPatientCharge.rows[0].status,'pending')
    const reversedInvoice=await client.query('SELECT patient_paid_xaf,amount_paid_xaf,status::text FROM public.invoices WHERE id=$1',[createdInvoiceId])
    assert.equal(reversedInvoice.rows[0].patient_paid_xaf,'0.00')
    assert.equal(reversedInvoice.rows[0].amount_paid_xaf,'0.00')
    assert.equal(reversedInvoice.rows[0].status,'unpaid')
    await client.query('SELECT public.reverse_payment_atomic($1,$2,$3)',[patientPaymentId,'Duplicate receipt correction',id(929)])
    await expectRejected(
      ()=>client.query('SELECT public.reverse_payment_atomic($1,$2,$3)',[patientPaymentId,'Different reason',id(929)]),
      /different actor or reversal request/
    )

    // An audit-trigger failure must roll back payment, splits, allocations and balances.
    await client.query('RESET ROLE')
    await client.query(`
      CREATE FUNCTION public.fail_patient_payment_audit() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN
        IF NEW.action='billing.patient_payment_collected' THEN RAISE EXCEPTION 'forced audit failure'; END IF;
        RETURN NEW;
      END $$;
      CREATE TRIGGER fail_patient_payment_audit BEFORE INSERT ON public.audit_log
      FOR EACH ROW EXECUTE FUNCTION public.fail_patient_payment_audit();
    `)
    const before=await client.query('SELECT patient_paid_xaf FROM public.service_charges WHERE id=$1',[ids.uninvoicedCharge])
    await expectRejected(()=>collect(client,ids.patientA,[ids.uninvoicedCharge],50,id(930)),/forced audit failure/)
    const after=await client.query('SELECT patient_paid_xaf FROM public.service_charges WHERE id=$1',[ids.uninvoicedCharge])
    assert.equal(after.rows[0].patient_paid_xaf,before.rows[0].patient_paid_xaf)
    const rolledBack=await client.query("SELECT count(*)::int n FROM public.payments WHERE total_amount_xaf=50 AND patient_id=$1 AND status='completed'",[ids.patientA])
    assert.equal(rolledBack.rows[0].n,1,'only the historical direct receipt remains; failed transaction created no payment')
    await client.query('RESET ROLE')
    await client.query('DROP TRIGGER fail_patient_payment_audit ON public.audit_log')
    await client.query('DROP FUNCTION public.fail_patient_payment_audit()')

    // Concurrent cashiers cannot both collect more than the remaining balance.
    const c2=new pg.Client({connectionString})
    await c2.connect()
    try {
      const setup=async db=>{
        await db.query('SET ROLE authenticated')
        await db.query("SELECT set_config('request.jwt.claim.sub',$1,false)",[ids.receptionistUser])
      }
      await setup(client); await setup(c2)
      const attempts=await Promise.allSettled([
        collect(client,ids.patientA,[ids.concurrentCharge],80,id(940)),
        collect(c2,ids.patientA,[ids.concurrentCharge],80,id(941)),
      ])
      assert.equal(attempts.filter(x=>x.status==='fulfilled').length,1,'only one concurrent over-collection may succeed')
      assert.equal(attempts.filter(x=>x.status==='rejected').length,1)
      const concurrentBalance=await client.query('SELECT patient_paid_xaf FROM public.service_charges WHERE id=$1',[ids.concurrentCharge])
      assert.equal(concurrentBalance.rows[0].patient_paid_xaf,'80.00')
    } finally { await c2.end() }

    console.log('✓ Migration 186 PostgreSQL 17 integration tests passed.')
    console.log('  Covered historical allocation reconciliation/holds, ACLs, actor binding, patient and insurer balances, multi-invoice single receipt, partial allocations, idempotency, over-collection, rollback, and concurrency.')
  } finally { await client.end() }
}
main().catch(error=>{console.error('✗ Migration 186 integration tests failed:',error);process.exitCode=1})
