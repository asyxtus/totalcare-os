-- Ensure abnormal-result SECURITY DEFINER RPCs are not callable by anon/PUBLIC.
revoke execute on function public.review_abnormal_result_work_item_v2(uuid,text,text,boolean) from PUBLIC;
revoke execute on function public.review_abnormal_result_work_item_v2(uuid,text,text,boolean) from anon;
grant execute on function public.review_abnormal_result_work_item_v2(uuid,text,text,boolean) to authenticated;

revoke execute on function public.close_abnormal_result_work_item_v2(uuid,text,text,text,text,text,text) from PUBLIC;
revoke execute on function public.close_abnormal_result_work_item_v2(uuid,text,text,text,text,text,text) from anon;
grant execute on function public.close_abnormal_result_work_item_v2(uuid,text,text,text,text,text,text) to authenticated;
