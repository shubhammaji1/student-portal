import { Router } from 'express';
import multer from 'multer';
import { z } from 'zod';
import { otpSchema } from '@portal/shared/schemas';
import { db, authClient } from './services/supabase.js';
import { generateOtp, hashOtp, hashPhone, hashToken, randomUUID, sha256, token } from './services/crypto.js';
import { sendSetupCodeEmail } from './services/email.js';
import { createTotpSecret, decryptTotpSecret, encryptTotpSecret, totpUri, verifyTotp } from './services/totp.js';
import { parseSpreadsheet, type ColumnMapping } from './services/spreadsheet.js';
import { getOwnPublishedResult } from './services/result-access.js';
import { requireAuth, requireRole } from './middleware/auth.js';

export const router=Router();
const upload=multer({storage:multer.memoryStorage(),limits:{fileSize:8*1024*1024,files:1}});
const columnMappingSchema=z.object({studentName:z.number().int().nonnegative().nullable(),phoneNumber:z.number().int().nonnegative().nullable(),email:z.number().int().nonnegative().nullable()});
const phoneAdmin=process.env.NODE_ENV==='production';
function issueCookie(res:any,raw:string) { res.cookie('portal_session',raw,{httpOnly:true,secure:phoneAdmin,sameSite:'strict',path:'/',maxAge:12*60*60*1000}); }
function cleanError(res:any,status:number,code:string,message:string) { return res.status(status).json({error:{code,message}}); }

router.post('/auth/admin/login',async(req,res,next)=>{
  try {
    const input=z.object({email:z.string().email(),password:z.string().min(8).max(200)}).parse(req.body);
    const {data,error}=await authClient.auth.signInWithPassword(input);
    if(error||!data.user) return cleanError(res,401,'INVALID_CREDENTIALS','Email or password is incorrect');
    const {data:admin,error:adminLookupError}=await db.from('admin_profiles').select('user_id').eq('user_id',data.user.id).maybeSingle();
    if(adminLookupError)return cleanError(res,503,'ADMIN_LOOKUP_UNAVAILABLE','Administrator access could not be checked. Apply the service-role grants migration and verify the API project URL.');
    if(!admin){await authClient.auth.signOut();return cleanError(res,403,'ADMIN_REQUIRED','This account is not an authorized administrator');}
    const raw=token(); const {error:sessionError}=await db.from('auth_sessions').insert({token_hash:hashToken(raw),user_id:data.user.id,role:'admin',expires_at:new Date(Date.now()+12*60*60*1000).toISOString()});if(sessionError)return cleanError(res,503,'SESSION_UNAVAILABLE','Sign in is temporarily unavailable');
    issueCookie(res,raw); res.json({ok:true,role:'admin'});
  } catch(e){next(e);}
});
router.post('/auth/student/enrollment/request',async(req,res,next)=>{
  try{
    const input=z.object({fullName:z.string().trim().min(2).max(120),email:z.string().trim().email().max(254)}).parse(req.body);
    const email=input.email.toLowerCase();
    const requestId=randomUUID();
    const generic={ok:true,requestId,message:'If the details match a student record, a setup code will be sent to that email address.'};
    const {data:student,error:lookupError}=await db.from('students').select('id,full_name,email,totp_enabled').eq('email',email).maybeSingle();
    if(lookupError){console.error('Student email setup request not eligible',{requestId,reason:'student_lookup_failed',code:lookupError.code});return res.status(202).json({...generic,challengeId:randomUUID()});}
    if(!student){console.info('Student email setup request not eligible',{requestId,reason:'no_roster_match'});return res.status(202).json({...generic,challengeId:randomUUID()});}
    if(student.full_name.trim().toLocaleLowerCase()!==input.fullName.trim().toLocaleLowerCase()){console.info('Student email setup request not eligible',{requestId,reason:'name_mismatch'});return res.status(202).json({...generic,challengeId:randomUUID()});}
    if(student.totp_enabled){console.info('Student email setup request not eligible',{requestId,reason:'authenticator_already_enabled'});return res.status(202).json({...generic,challengeId:randomUUID()});}
    const challengeId=randomUUID(),code=generateOtp();
    const {data:created,error}=await db.rpc('create_student_email_setup_challenge',{p_student:student.id,p_email:email,p_challenge:challengeId,p_otp_hash:hashOtp(challengeId,code)});
    if(error||!created){console.error('Student email setup request not eligible',{requestId,reason:'challenge_creation_failed',code:error?.code});return res.status(202).json({...generic,challengeId:randomUUID()});}
    try{
      const delivery=await sendSetupCodeEmail(email,code);
      console.info('Student setup email accepted by provider',{requestId,provider:process.env.EMAIL_PROVIDER??'development'});
      return res.status(202).json({...generic,challengeId,...(delivery==='development'?{deliveryMode:'development',developmentCode:code}:{})});
    }catch(deliveryError){
      const reason=deliveryError instanceof Error?deliveryError.message:'Unknown email provider error';
      console.error('Student setup email delivery failed',{requestId,provider:process.env.EMAIL_PROVIDER??'development',reason});
      await db.from('student_email_setup_challenges').delete().eq('id',challengeId);
      return res.status(202).json({...generic,challengeId:randomUUID()});
    }
  }catch(e){next(e);}
});
router.post('/auth/student/enrollment/verify-email',async(req,res,next)=>{
  try{
    const {challengeId,code}=otpSchema.parse(req.body),otpHash=hashOtp(challengeId,code);
    const {data,error}=await db.rpc('verify_student_email_setup_challenge',{p_challenge:challengeId,p_otp_hash:otpHash});
    const studentId=typeof data?.studentId==='string'?data.studentId:null,email=typeof data?.email==='string'?data.email:null;
    if(error||!studentId||!email)return cleanError(res,401,'INVALID_CODE','Code is invalid, expired, or already used');
    const {data:student,error:studentError}=await db.from('students').select('full_name,totp_enabled').eq('id',studentId).maybeSingle();
    if(studentError||!student||student.totp_enabled)return cleanError(res,409,'AUTHENTICATOR_ALREADY_SET','An authenticator is already set up for this student');
    const secret=createTotpSecret(),setupChallengeId=randomUUID(),encryptedSecret=encryptTotpSecret(secret);
    const {error:setupError}=await db.from('student_totp_setup_challenges').insert({id:setupChallengeId,student_id:studentId,encrypted_secret:encryptedSecret});
    if(setupError)return cleanError(res,503,'SETUP_UNAVAILABLE','Authenticator setup could not be started. Try again.');
    res.json({ok:true,setupChallengeId,otpauthUri:totpUri(secret,email)});
  }catch(e){next(e);}
});
router.post('/auth/student/authenticator/confirm',async(req,res,next)=>{
  try{
    const {setupChallengeId,code}=z.object({setupChallengeId:z.string().uuid(),code:z.string().regex(/^\d{6}$/)}).parse(req.body);
    const {data:setup,error:setupLookupError}=await db.from('student_totp_setup_challenges').select('student_id,encrypted_secret,expires_at,attempts,consumed_at').eq('id',setupChallengeId).maybeSingle();
    if(setupLookupError||!setup||setup.consumed_at||setup.attempts>=5||new Date(setup.expires_at)<=new Date())return cleanError(res,401,'INVALID_CODE','Code is invalid or setup has expired');
    const secret=decryptTotpSecret(setup.encrypted_secret),step=verifyTotp(secret,code);
    if(step===null){await db.from('student_totp_setup_challenges').update({attempts:setup.attempts+1}).eq('id',setupChallengeId).eq('attempts',setup.attempts);return cleanError(res,401,'INVALID_CODE','Code is invalid or setup has expired');}
    const {data:student,error:studentLookupError}=await db.from('students').select('auth_user_id,email,totp_enabled').eq('id',setup.student_id).maybeSingle();
    if(studentLookupError||!student||!student.email||student.totp_enabled)return cleanError(res,409,'SETUP_UNAVAILABLE','Authenticator setup could not be completed.');
    let userId=student.auth_user_id as string|null;
    if(userId){
      const {error:userError}=await db.auth.admin.updateUserById(userId,{email:student.email,email_confirm:true});
      if(userError){console.error('Student auth account email update failed',{code:userError.status});return cleanError(res,503,'ACCOUNT_UNAVAILABLE','Account setup is temporarily unavailable.');}
    }else{
      const {data:created,error:userError}=await db.auth.admin.createUser({email:student.email,email_confirm:true,user_metadata:{portal_role:'student'}});
      if(userError||!created.user){console.error('Student auth account creation failed',{code:userError?.status});return cleanError(res,503,'ACCOUNT_UNAVAILABLE','Account setup is temporarily unavailable.');}
      userId=created.user.id;
      const {data:linked,error:linkError}=await db.from('students').update({auth_user_id:userId}).eq('id',setup.student_id).is('auth_user_id',null).select('id').maybeSingle();
      if(linkError||!linked){console.error('Student auth account link failed',{code:linkError?.code});return cleanError(res,503,'ACCOUNT_UNAVAILABLE','Account setup is temporarily unavailable.');}
    }
    const {data:activated,error:activationError}=await db.rpc('activate_student_totp_setup',{p_challenge:setupChallengeId,p_step:step});
    if(activationError||activated!==setup.student_id)return cleanError(res,401,'INVALID_CODE','Code is invalid or setup has expired');
    const raw=token(),{error:sessionError}=await db.from('auth_sessions').insert({token_hash:hashToken(raw),user_id:userId,role:'student',expires_at:new Date(Date.now()+12*60*60*1000).toISOString()});
    if(sessionError)return cleanError(res,503,'SESSION_UNAVAILABLE','Sign in is temporarily unavailable');
    issueCookie(res,raw);res.json({ok:true,role:'student'});
  }catch(e){next(e);}
});
router.post('/auth/student/login-authenticator',async(req,res,next)=>{
  try{
    const {email,code}=z.object({email:z.string().trim().email().max(254),code:z.string().regex(/^\d{6}$/)}).parse(req.body);
    const normalizedEmail=email.toLowerCase();
    const {data:student,error:lookupError}=await db.from('students').select('id,auth_user_id,totp_secret_encrypted,totp_last_step,totp_locked_until').eq('email',normalizedEmail).eq('totp_enabled',true).maybeSingle();
    if(lookupError||!student?.auth_user_id||!student.totp_secret_encrypted)return cleanError(res,401,'INVALID_CODE','Email or authenticator code is incorrect');
    if(student.totp_locked_until&&new Date(student.totp_locked_until)>new Date())return cleanError(res,401,'INVALID_CODE','Email or authenticator code is incorrect');
    const lastStep=typeof student.totp_last_step==='number'?student.totp_last_step:-1;
    const step=verifyTotp(decryptTotpSecret(student.totp_secret_encrypted),code,Date.now(),lastStep);
    if(step===null){await db.rpc('record_student_totp_failure',{p_student:student.id});return cleanError(res,401,'INVALID_CODE','Email or authenticator code is incorrect');}
    const {data:accepted,error:stepError}=await db.rpc('accept_student_totp_step',{p_student:student.id,p_step:step});
    if(stepError||!accepted)return cleanError(res,401,'INVALID_CODE','Email or authenticator code is incorrect');
    const raw=token(),{error:sessionError}=await db.from('auth_sessions').insert({token_hash:hashToken(raw),user_id:student.auth_user_id,role:'student',expires_at:new Date(Date.now()+12*60*60*1000).toISOString()});
    if(sessionError)return cleanError(res,503,'SESSION_UNAVAILABLE','Sign in is temporarily unavailable');
    issueCookie(res,raw);res.json({ok:true,role:'student'});
  }catch(e){next(e);}
});
router.post('/auth/student/request-otp',(_req,res)=>cleanError(res,410,'AUTHENTICATOR_REQUIRED','Set up an authenticator to sign in.'));
router.post('/auth/student/verify-otp',(_req,res)=>cleanError(res,410,'AUTHENTICATOR_REQUIRED','Set up an authenticator to sign in.'));
router.post('/auth/logout',requireAuth,async(req,res)=>{const raw=req.cookies.portal_session;await db.from('auth_sessions').delete().eq('token_hash',hashToken(raw));res.clearCookie('portal_session',{path:'/'});res.json({ok:true});});
router.get('/auth/session',requireAuth,(req,res)=>res.json({role:req.actor?.role}));

router.get('/admin/dashboard',requireAuth,requireRole('admin'),async(_req,res,next)=>{
  try { const [{count:recordCount},{data:exam},{data:batches}]=await Promise.all([
    db.from('results').select('id',{count:'exact',head:true}),db.from('examinations').select('id,name,academic_year,status').order('created_at',{ascending:false}).limit(1).maybeSingle(),db.from('upload_batches').select('id,original_filename,status,row_count,created_at').order('created_at',{ascending:false}).limit(10)]);
    res.json({studentCount:recordCount??0,recordCount:recordCount??0,examination:exam??null,uploads:batches??[]});
  } catch(e){next(e);}
});
router.post('/admin/import/preview',requireAuth,requireRole('admin'),upload.single('file'),async(req,res,next)=>{
  try {
    const file=req.file;if(!file)return cleanError(res,400,'FILE_REQUIRED','Choose an .xlsx, .xls, or .csv file');
    const ext=file.originalname.split('.').pop()?.toLowerCase();if(!['xlsx','xls','csv'].includes(ext??''))return cleanError(res,415,'FILE_TYPE','Only XLSX, XLS, or CSV uploads are supported');
    if(ext==='xlsx'&&file.buffer.subarray(0,2).toString()!=='PK')return cleanError(res,415,'FILE_CONTENT','File content does not match an XLSX workbook');
    if(ext==='xls'&&file.buffer.subarray(0,8).toString('hex')!=='d0cf11e0a1b11ae1')return cleanError(res,415,'FILE_CONTENT','File content does not match an XLS workbook');
    if(ext==='csv'&&file.buffer.includes(0))return cleanError(res,415,'FILE_CONTENT','CSV content is invalid');
    let mapping:ColumnMapping|undefined;
    if(req.body.mapping){try{mapping=columnMappingSchema.parse(JSON.parse(req.body.mapping))}catch{return cleanError(res,400,'INVALID_MAPPING','Column selections are invalid. Choose a separate name and mobile column.');}}
    const parsed=await parseSpreadsheet(file.buffer,file.originalname,mapping);
    res.json({valid:parsed.errors.length===0,rowCount:parsed.rowCount,headers:parsed.headers,mapping:parsed.mapping,errors:parsed.errors,preview:parsed.rows.slice(0,20).map(r=>({...r,phoneNumber:`••••${r.phoneNumber.slice(-4)}`}))});
  }catch(e){next(e);}
});
router.post('/admin/import',requireAuth,requireRole('admin'),upload.single('file'),async(req,res,next)=>{
  try {
    const file=req.file;if(!file)return cleanError(res,400,'FILE_REQUIRED','Choose the corrected spreadsheet to import');
    let mapping:ColumnMapping|undefined;
    if(req.body.mapping){try{mapping=columnMappingSchema.parse(JSON.parse(req.body.mapping))}catch{return cleanError(res,400,'INVALID_MAPPING','Column selections are invalid. Choose a separate name and mobile column.');}}
    const parsed=await parseSpreadsheet(file.buffer,file.originalname,mapping);
    if(parsed.errors.length||!parsed.rows.length)return res.status(422).json({error:{code:'VALIDATION_FAILED',message:'Correct spreadsheet errors before importing',details:parsed.errors}});
    const payload=parsed.rows.map(r=>({...r,phoneHash:hashPhone(r.phoneNumber)}));
    const {data,error}=await db.rpc('replace_result_dataset',{p_admin:req.actor!.userId,p_filename:file.originalname,p_content_hash:sha256(file.buffer),p_rows:payload});
    if(error){
      if(error.code==='23505'&&error.message.includes('upload_batches_content_unique'))return cleanError(res,409,'DUPLICATE_UPLOAD','This exact spreadsheet has already been imported. Use the existing result set or upload an updated file.');
      console.error('Result import RPC failed',{code:error.code});
      return cleanError(res,409,'IMPORT_FAILED',`The result set could not be committed (database code ${error.code??'unknown'}). Check the API terminal.`);
    }
    res.json({ok:true,...data});
  }catch(e){next(e);}
});
router.get('/admin/students',requireAuth,requireRole('admin'),async(req,res,next)=>{
  try { const query=z.string().trim().max(120).default('').parse(req.query.q??'');let q=db.from('results').select('id,roll_number,marks_obtained,maximum_marks,percentage,result_data,students!inner(full_name)').order('created_at',{ascending:false}).limit(100);if(query)q=q.ilike('students.full_name',`%${query}%`);const {data,error}=await q;if(error)throw error;res.json({students:data}); }catch(e){next(e);}
});
router.get('/admin/uploads',requireAuth,requireRole('admin'),async(_req,res,next)=>{try{const {data,error}=await db.from('upload_batches').select('*').order('created_at',{ascending:false}).limit(100);if(error)throw error;res.json({uploads:data});}catch(e){next(e);}});
router.get('/admin/audit',requireAuth,requireRole('admin'),async(_req,res,next)=>{try{const {data,error}=await db.from('audit_logs').select('id,action,entity_type,created_at,metadata').order('created_at',{ascending:false}).limit(100);if(error)throw error;res.json({events:data});}catch(e){next(e);}});
router.post('/admin/publication',requireAuth,requireRole('admin'),async(req,res,next)=>{
  try {
    const {published}=z.object({published:z.boolean()}).parse(req.body);
    const {data,error}=await db.rpc('set_result_publication',{p_admin:req.actor!.userId,p_published:published});
    if(error){console.error('Publication RPC failed',{code:error.code,message:error.message});return cleanError(res,503,'PUBLICATION_UNAVAILABLE',`Could not update publication status (database code ${error.code??'unknown'}). Check the API terminal for details.`);}
    if(!data)return cleanError(res,404,'NO_EXAMINATION','Import results before changing publication status');
    res.json({ok:true,status:data.status});
  }catch(e){next(e);}
});
router.post('/admin/data/delete',requireAuth,requireRole('admin'),async(req,res,next)=>{
  try {
    z.object({confirmation:z.literal(true)}).parse(req.body);
    const {data,error}=await db.rpc('delete_result_dataset',{p_admin:req.actor!.userId});
    if(error){console.error('Dataset deletion failed',{code:error.code,message:error.message});return cleanError(res,503,'DATA_DELETE_UNAVAILABLE',`Could not delete the result dataset (database error ${error.code??'unknown'}). Apply the latest Supabase migration and retry.`);}
    if(!data)return cleanError(res,404,'NO_EXAMINATION','There is no examination dataset to delete');
    res.json({ok:true,...data});
  } catch(e){next(e);}
});
router.get('/student/result',requireAuth,requireRole('student'),async(req,res,next)=>{
  try {res.json(await getOwnPublishedResult(db,req.actor!.studentId!));}catch(e){next(e);}
});
