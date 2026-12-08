begin;
create extension if not exists pgtap with schema extensions;
select extensions.plan(15);

insert into auth.users(id,aud,role,email,encrypted_password,email_confirmed_at,raw_app_meta_data,raw_user_meta_data,created_at,updated_at)
values
 ('10000000-0000-4000-8000-000000000001','authenticated','authenticated','admin-test@example.invalid','',now(),'{}','{}',now(),now()),
 ('10000000-0000-4000-8000-000000000002','authenticated','authenticated','student-a@example.invalid','',now(),'{}','{}',now(),now()),
 ('10000000-0000-4000-8000-000000000003','authenticated','authenticated','student-b@example.invalid','',now(),'{}','{}',now(),now());
insert into public.admin_profiles(user_id,display_name) values('10000000-0000-4000-8000-000000000001','Test Admin');
insert into public.students(id,auth_user_id,full_name,phone_e164,phone_lookup_hash) values
 ('20000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000002','Student A','+14155550101',repeat('a',64)),
 ('20000000-0000-4000-8000-000000000002','10000000-0000-4000-8000-000000000003','Student B','+14155550102',repeat('b',64));
insert into public.examinations(id,name,academic_year,status) values('30000000-0000-4000-8000-000000000001','Security Test','2026','published');
insert into public.upload_batches(id,examination_id,uploaded_by,original_filename,status,row_count)
values('40000000-0000-4000-8000-000000000001','30000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000001','test.csv','imported',2);
insert into public.results(examination_id,student_id,upload_batch_id,roll_number,marks_obtained,maximum_marks) values
 ('30000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000001','40000000-0000-4000-8000-000000000001','A-1',80,100),
 ('30000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000002','40000000-0000-4000-8000-000000000001','B-1',20,100);

set local role authenticated;
select set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000002',true);
select extensions.is((select count(*)::int from public.results),1,'student sees only own result row');
select extensions.is((select count(*)::int from public.results where student_id='20000000-0000-4000-8000-000000000002'),0,'student cannot read another student result');
reset role;
update public.examinations set status='draft';
set local role authenticated;
select extensions.is((select count(*)::int from public.results),0,'unpublished result is not visible to student');
reset role;
update public.examinations set status='published';
set local role authenticated;
select set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000001',true);
select extensions.is((select count(*)::int from public.results),2,'authorized admin can read examination results');
reset role;

insert into public.otp_challenges(id,student_id,otp_hash,expires_at) values
 ('50000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000001',repeat('c',64),now()-interval '1 minute'),
 ('50000000-0000-4000-8000-000000000002','20000000-0000-4000-8000-000000000001',repeat('d',64),now()+interval '5 minutes'),
 ('50000000-0000-4000-8000-000000000003','20000000-0000-4000-8000-000000000001',repeat('e',64),now()+interval '5 minutes');
select extensions.is(public.verify_otp_challenge('50000000-0000-4000-8000-000000000001',repeat('c',64)),null::uuid,'expired OTP is rejected');
select extensions.is(public.verify_otp_challenge('50000000-0000-4000-8000-000000000002',repeat('f',64)),null::uuid,'incorrect OTP is rejected');
update public.otp_challenges set attempts=5 where id='50000000-0000-4000-8000-000000000002';
select extensions.is(public.verify_otp_challenge('50000000-0000-4000-8000-000000000002',repeat('d',64)),null::uuid,'OTP is rejected after repeated attempts');
select extensions.is(public.verify_otp_challenge('50000000-0000-4000-8000-000000000003',repeat('e',64)),'20000000-0000-4000-8000-000000000001'::uuid,'valid OTP returns its student identity once');
select extensions.is(public.verify_otp_challenge('50000000-0000-4000-8000-000000000003',repeat('e',64)),null::uuid,'verified OTP cannot be replayed');
select extensions.is(public.create_otp_challenge('20000000-0000-4000-8000-000000000001','50000000-0000-4000-8000-000000000004',repeat('1',64)),false,'OTP resend cooldown is enforced');
select extensions.is(public.create_otp_challenge('20000000-0000-4000-8000-000000000002','50000000-0000-4000-8000-000000000005',repeat('2',64)),true,'new student can request an OTP');
select extensions.is(public.create_otp_challenge('20000000-0000-4000-8000-000000000002','50000000-0000-4000-8000-000000000006',repeat('3',64)),false,'concurrent resend is blocked by the cooldown');

select public.replace_result_dataset('10000000-0000-4000-8000-000000000001','replacement.csv',repeat('f',64),
  '[{"rollNumber":"C-1","studentName":"Casey Example","phoneNumber":"+14155550103","phoneHash":"eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee","totalMarksObtained":75,"maximumMarks":100}]'::jsonb);
select extensions.is((select count(*)::int from public.results),1,'dataset replacement commits a single result row');
select extensions.throws_ok($$select public.replace_result_dataset('10000000-0000-4000-8000-000000000001','replacement.csv',repeat('f',64),
  '[{"rollNumber":"C-1","studentName":"Casey Example","phoneNumber":"+14155550103","phoneHash":"eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee","totalMarksObtained":75,"maximumMarks":100}]'::jsonb)$$,
  '23505',null,'duplicate spreadsheet upload is rejected');
select extensions.is((select count(*)::int from public.results),1,'duplicate upload leaves prior dataset intact');

select * from extensions.finish();
rollback;
