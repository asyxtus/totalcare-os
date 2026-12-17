-- Restrict scheduler run audit data and bind inpatient writes to the authenticated actor.
revoke all on table public.inpatient_billing_runs from public,anon,authenticated;
grant select on table public.inpatient_billing_runs to service_role;

create or replace function public.assert_current_staff_actor(p_clinic_id uuid,p_staff_id uuid)
returns void language plpgsql security definer set search_path=pg_catalog,public,auth as $$
begin
 if p_clinic_id is distinct from public.current_staff_clinic_id()
    or not exists(select 1 from public.staff s where s.id=p_staff_id and s.clinic_id=p_clinic_id and s.auth_user_id=auth.uid() and s.is_active) then
  raise exception 'Authenticated staff actor does not match this clinic operation';
 end if;
end; $$;
revoke all on function public.assert_current_staff_actor(uuid,uuid) from public,anon;
grant execute on function public.assert_current_staff_actor(uuid,uuid) to authenticated;

-- Re-declare the existing occupancy and discharge RPCs with actor binding.
create or replace function public.assign_bed(p_clinic_id uuid,p_admission_id uuid,p_ward_id uuid,p_bed_id uuid,p_assigned_by uuid)
returns void language plpgsql security definer set search_path=pg_catalog,public,auth as $$
declare v_bed_status public.bed_status; v_ward public.wards%rowtype; v_started_at timestamptz:=clock_timestamp();
begin
 perform public.assert_current_staff_actor(p_clinic_id,p_assigned_by);
 if public.current_staff_role() not in ('admin','nurse','doctor') then raise exception 'Not authorized to assign a bed in this clinic'; end if;
 if not exists(select 1 from public.admissions where id=p_admission_id and clinic_id=p_clinic_id and status in ('awaiting_bed','admitted')) then raise exception 'Admission does not belong to this clinic or is not awaiting a bed'; end if;
 select status into v_bed_status from public.beds where id=p_bed_id and ward_id=p_ward_id and clinic_id=p_clinic_id for update;
 if v_bed_status is null then raise exception 'Bed not found in this ward for this clinic'; end if;
 if v_bed_status<>'available' then raise exception 'Bed is not available (current status: %)',v_bed_status; end if;
 select * into v_ward from public.wards where id=p_ward_id and clinic_id=p_clinic_id;
 if v_ward.id is null then raise exception 'Ward not found in this clinic'; end if;
 update public.beds set status='occupied' where id=p_bed_id and clinic_id=p_clinic_id;
 update public.admissions set status='admitted',ward_id=p_ward_id,bed_id=p_bed_id,bed_assigned_by=p_assigned_by,bed_assigned_at=v_started_at,admitted_at=v_started_at where id=p_admission_id and clinic_id=p_clinic_id;
 insert into public.inpatient_bed_occupancies(clinic_id,admission_id,ward_id,bed_id,started_at,ward_name_snapshot,daily_rate_xaf_snapshot,started_by)
 values(p_clinic_id,p_admission_id,p_ward_id,p_bed_id,v_started_at,v_ward.name,coalesce(v_ward.daily_rate_xaf,0),p_assigned_by);
 insert into public.audit_log(clinic_id,staff_id,action,entity_type,entity_id,details)
 values(p_clinic_id,p_assigned_by,'admission.bed_assigned','admission',p_admission_id,jsonb_build_object('ward_id',p_ward_id,'bed_id',p_bed_id,'started_at',v_started_at,'daily_rate_xaf',coalesce(v_ward.daily_rate_xaf,0)));
end; $$;

create or replace function public.transfer_patient(p_clinic_id uuid,p_admission_id uuid,p_to_ward_id uuid,p_to_bed_id uuid,p_transferred_by uuid,p_reason text)
returns void language plpgsql security definer set search_path=pg_catalog,public,auth as $$
declare v_admission public.admissions%rowtype; v_new_bed_status public.bed_status; v_ward public.wards%rowtype; v_now timestamptz:=clock_timestamp();
begin
 perform public.assert_current_staff_actor(p_clinic_id,p_transferred_by);
 if public.current_staff_role() not in ('admin','nurse','doctor') then raise exception 'Not authorized to transfer this patient'; end if;
 select * into v_admission from public.admissions where id=p_admission_id and clinic_id=p_clinic_id for update;
 if v_admission.id is null or v_admission.status<>'admitted' then raise exception 'Only an admitted patient in this clinic can be transferred'; end if;
 if p_reason is null or trim(p_reason)='' then raise exception 'A reason is required to transfer a patient'; end if;
 select status into v_new_bed_status from public.beds where id=p_to_bed_id and ward_id=p_to_ward_id and clinic_id=p_clinic_id for update;
 if v_new_bed_status is null then raise exception 'Destination bed not found in this ward for this clinic'; end if;
 if v_new_bed_status<>'available' then raise exception 'Destination bed is not available (current status: %)',v_new_bed_status; end if;
 select * into v_ward from public.wards where id=p_to_ward_id and clinic_id=p_clinic_id;
 if v_ward.id is null then raise exception 'Destination ward not found'; end if;
 update public.inpatient_bed_occupancies set ended_at=v_now,ended_by=p_transferred_by,end_reason='transfer' where admission_id=p_admission_id and clinic_id=p_clinic_id and ended_at is null;
 if not found then
  insert into public.inpatient_bed_occupancies(clinic_id,admission_id,ward_id,bed_id,started_at,ended_at,ward_name_snapshot,daily_rate_xaf_snapshot,started_by,ended_by,end_reason)
  select p_clinic_id,p_admission_id,v_admission.ward_id,v_admission.bed_id,coalesce(v_admission.bed_assigned_at,v_admission.recommended_at),v_now,
   coalesce(oldw.name,'Unknown ward'),coalesce(oldw.daily_rate_xaf,0),v_admission.bed_assigned_by,p_transferred_by,'transfer'
  from public.wards oldw where oldw.id=v_admission.ward_id and oldw.clinic_id=p_clinic_id;
 end if;
 if v_admission.bed_id is not null then update public.beds set status='available' where id=v_admission.bed_id and clinic_id=p_clinic_id; end if;
 update public.beds set status='occupied' where id=p_to_bed_id and clinic_id=p_clinic_id;
 insert into public.admission_transfers(clinic_id,admission_id,from_ward_id,from_bed_id,to_ward_id,to_bed_id,reason,transferred_by,transferred_at)
 values(p_clinic_id,p_admission_id,v_admission.ward_id,v_admission.bed_id,p_to_ward_id,p_to_bed_id,p_reason,p_transferred_by,v_now);
 update public.admissions set ward_id=p_to_ward_id,bed_id=p_to_bed_id where id=p_admission_id and clinic_id=p_clinic_id;
 insert into public.inpatient_bed_occupancies(clinic_id,admission_id,ward_id,bed_id,started_at,ward_name_snapshot,daily_rate_xaf_snapshot,started_by)
 values(p_clinic_id,p_admission_id,p_to_ward_id,p_to_bed_id,v_now,v_ward.name,coalesce(v_ward.daily_rate_xaf,0),p_transferred_by);
 insert into public.audit_log(clinic_id,staff_id,action,entity_type,entity_id,details)
 values(p_clinic_id,p_transferred_by,'admission.transferred','admission',p_admission_id,jsonb_build_object('from_ward_id',v_admission.ward_id,'from_bed_id',v_admission.bed_id,'to_ward_id',p_to_ward_id,'to_bed_id',p_to_bed_id,'reason',p_reason,'transferred_at',v_now,'daily_rate_xaf',coalesce(v_ward.daily_rate_xaf,0)));
end; $$;

create or replace function public.discharge_patient(p_clinic_id uuid,p_admission_id uuid,p_discharged_by uuid,p_discharge_summary text,p_discharge_type text default 'routine',p_outcome text default null)
returns void language plpgsql security definer set search_path=pg_catalog,public,auth as $$
declare
 v_admission public.admissions%rowtype; v_now timestamptz:=clock_timestamp(); v_today date:=(now() at time zone 'Africa/Douala')::date;
 v_midnight timestamptz; v_occupancy public.inpatient_bed_occupancies%rowtype; v_accrual_id uuid; v_room uuid; v_nursing uuid; v_nursing_rate numeric(10,2);
begin
 perform public.assert_current_staff_actor(p_clinic_id,p_discharged_by);
 if public.current_staff_role() not in ('admin','nurse','doctor') then raise exception 'Not authorized to discharge patients in this clinic'; end if;
 select * into v_admission from public.admissions where id=p_admission_id and clinic_id=p_clinic_id for update;
 if v_admission.id is null then raise exception 'Admission does not belong to this clinic'; end if;
 if v_admission.status<>'admitted' then raise exception 'Only an admitted patient can be discharged (current status: %)',v_admission.status; end if;
 if p_discharge_summary is null or trim(p_discharge_summary)='' then raise exception 'A discharge summary is required'; end if;
 if p_discharge_type not in ('routine','transfer_out','against_medical_advice','deceased') then raise exception 'Invalid discharge type: %',p_discharge_type; end if;
 v_midnight:=v_today::timestamp at time zone 'Africa/Douala';
 select * into v_occupancy from public.inpatient_bed_occupancies where admission_id=p_admission_id and clinic_id=p_clinic_id
  and started_at<=v_midnight and (ended_at is null or ended_at>v_midnight) order by started_at desc limit 1 for update;
 if v_occupancy.id is not null then
  insert into public.inpatient_daily_accruals(admission_id,clinic_id,accrual_date,night_cutoff_at,room_ward_id,room_ward_name,room_rate_xaf)
  values(p_admission_id,p_clinic_id,v_today,v_midnight,v_occupancy.ward_id,v_occupancy.ward_name_snapshot,v_occupancy.daily_rate_xaf_snapshot)
  on conflict(admission_id,accrual_date) do nothing returning id into v_accrual_id;
  if v_accrual_id is not null then
   if v_occupancy.daily_rate_xaf_snapshot>0 then
    v_room:=public.create_service_charge(p_clinic_id,v_admission.patient_id,v_admission.visit_id,null,'admission','Frais de chambre — '||v_occupancy.ward_name_snapshot||' (nuit du '||to_char(v_today,'DD/MM/YYYY')||')',v_occupancy.daily_rate_xaf_snapshot,v_discharged_by);
    perform public.open_invoice_for_charge(v_room,v_discharged_by);
   end if;
   select coalesce(nursing_daily_rate_xaf,0) into v_nursing_rate from public.clinics where id=p_clinic_id;
   update public.inpatient_daily_accruals set nursing_rate_xaf=v_nursing_rate where id=v_accrual_id;
   if v_nursing_rate>0 then
    v_nursing:=public.create_service_charge(p_clinic_id,v_admission.patient_id,v_admission.visit_id,null,'admission','Soins infirmiers — forfait journalier (nuit du '||to_char(v_today,'DD/MM/YYYY')||')',v_nursing_rate,v_discharged_by);
    perform public.open_invoice_for_charge(v_nursing,v_discharged_by);
   end if;
   update public.inpatient_daily_accruals set room_charge_id=v_room,nursing_charge_id=v_nursing where id=v_accrual_id;
  end if;
 end if;
 update public.inpatient_bed_occupancies set ended_at=v_now,ended_by=p_discharged_by,end_reason='discharge' where admission_id=p_admission_id and clinic_id=p_clinic_id and ended_at is null;
 if v_admission.bed_id is not null then update public.beds set status='available' where id=v_admission.bed_id and clinic_id=p_clinic_id; end if;
 update public.admissions set status='discharged',discharge_summary=p_discharge_summary,discharge_type=p_discharge_type,discharge_outcome=p_outcome,discharged_by=p_discharged_by,discharged_at=v_now where id=p_admission_id and clinic_id=p_clinic_id;
 update public.visits set status='discharged' where id=v_admission.visit_id and clinic_id=p_clinic_id;
 insert into public.audit_log(clinic_id,staff_id,action,entity_type,entity_id,details)
 values(p_clinic_id,p_discharged_by,'admission.discharged','admission',p_admission_id,jsonb_build_object('discharge_summary',p_discharge_summary,'discharge_type',p_discharge_type,'outcome',p_outcome,'discharged_at',v_now,'night_reconciled',v_accrual_id is not null));
end; $$;

revoke all on function public.assign_bed(uuid,uuid,uuid,uuid,uuid) from public,anon;
revoke all on function public.transfer_patient(uuid,uuid,uuid,uuid,uuid,text) from public,anon;
revoke all on function public.discharge_patient(uuid,uuid,uuid,text,text,text) from public,anon;
grant execute on function public.assign_bed(uuid,uuid,uuid,uuid,uuid) to authenticated;
grant execute on function public.transfer_patient(uuid,uuid,uuid,uuid,uuid,text) to authenticated;
grant execute on function public.discharge_patient(uuid,uuid,uuid,text,text,text) to authenticated;
