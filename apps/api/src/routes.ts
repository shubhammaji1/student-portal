import { Router } from 'express';
import multer from 'multer';
import { z } from 'zod';
import { studentLookupSchema, otpSchema } from '@portal/shared/schemas';
import { db, authClient } from './services/supabase.js';
import { generateOtp, hashOtp, hashPhone, hashToken, randomUUID, sha256, token } from './services/crypto.js';
import { sendOtpSms } from './services/sms.js';
import { parseSpreadsheet, type ColumnMapping } from './services/spreadsheet.js';
import { getOwnPublishedResult } from './services/result-access.js';
import { normalizePhoneNumber } from './services/phone.js';
import { requireAuth, requireRole } from './middleware/auth.js';

export const router=Router();
const upload=multer({storage:multer.memoryStorage(),limits:{fileSize:8*1024*1024,files:1}});
const columnMappingSchema=z.object({studentName:z.number().int().nonnegative().nullable(),phoneNumber:z.number().int().nonnegative().nullable()});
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
router.post('/auth/student/request-otp',async(req,res,next)=>{
  try {
    const input=studentLookupSchema.parse(req.body), normalizedPhone=normalizePhoneNumber(input.phoneNumber);
    if(!normalizedPhone)return cleanError(res,400,'INVALID_PHONE','Enter a valid mobile number in international format');
    const phoneHash=hashPhone(normalizedPhone);
    const {data:student}=await db.from('students').select('id,full_name,auth_user_id').eq('phone_lookup_hash',phoneHash).maybeSingle();
    // Identical response regardless of identity match. Rate limits apply at route and IP layers.
    const generic={ok:true,message:'If the details match a registered record, a verification code will be sent.'};
    if(!student||student.full_name.trim().toLocaleLowerCase()!==input.fullName.trim().toLocaleLowerCase()) return res.status(202).json({...generic,challengeId:randomUUID(),...(process.env.SMS_PROVIDER==='development'&&process.env.NODE_ENV!=='production'?{deliveryMode:'development',developmentCode:generateOtp()}:{})});
    let userId=student.auth_user_id;
    if(!userId){
      const {data:created,error}=await db.auth.admin.createUser({phone:normalizedPhone,phone_confirm:true,user_metadata:{portal_role:'student'}});
      if(error||!created.user) return res.status(202).json({...generic,challengeId:randomUUID(),...(process.env.SMS_PROVIDER==='development'&&process.env.NODE_ENV!=='production'?{deliveryMode:'development',developmentCode:generateOtp()}:{})});
      userId=created.user.id; const {error:linkError}=await db.from('students').update({auth_user_id:userId}).eq('id',student.id);if(linkError)return res.status(202).json({...generic,challengeId:randomUUID(),...(process.env.SMS_PROVIDER==='development'&&process.env.NODE_ENV!=='production'?{deliveryMode:'development',developmentCode:generateOtp()}:{})});
    }
    const challengeId=randomUUID(),code=generateOtp();
    const {data:challengeCreated,error:challengeError}=await db.rpc('create_otp_challenge',{p_student:student.id,p_challenge:challengeId,p_otp_hash:hashOtp(challengeId,code)});
    if(challengeError||!challengeCreated)return res.status(202).json({...generic,challengeId:randomUUID(),...(process.env.SMS_PROVIDER==='development'&&process.env.NODE_ENV!=='production'?{deliveryMode:'development',developmentCode:generateOtp()}:{})});
    try { const delivery=await sendOtpSms(normalizedPhone,code); res.status(202).json({...generic,challengeId,...(delivery==='development'?{deliveryMode:'development',developmentCode:code}:{})}); }
    catch (deliveryError) {
      const reason=deliveryError instanceof Error?deliveryError.message:'Unknown SMS provider error';
      console.error('OTP SMS delivery failed',{provider:process.env.SMS_PROVIDER??'development',reason});
      await db.from('otp_challenges').delete().eq('id',challengeId);
      return res.status(202).json({...generic,challengeId:randomUUID()});
    }
  } catch(e){next(e);}
});
router.post('/auth/student/verify-otp',async(req,res,next)=>{
  try {
    const {challengeId,code}=otpSchema.parse(req.body), otpHash=hashOtp(challengeId,code);
    const {data:studentId,error}=await db.rpc('verify_otp_challenge',{p_challenge:challengeId,p_otp_hash:otpHash});
    if(error||!studentId) return cleanError(res,401,'INVALID_CODE','Code is invalid, expired, or already used');
    const {data:student}=await db.from('students').select('auth_user_id').eq('id',studentId).single();
    if(!student?.auth_user_id) return cleanError(res,401,'INVALID_CODE','Code is invalid, expired, or already used');
    const raw=token(); const {error:sessionError}=await db.from('auth_sessions').insert({token_hash:hashToken(raw),user_id:student.auth_user_id,role:'student',expires_at:new Date(Date.now()+12*60*60*1000).toISOString()});if(sessionError)return cleanError(res,503,'SESSION_UNAVAILABLE','Sign in is temporarily unavailable');
    issueCookie(res,raw); res.json({ok:true,role:'student'});
  } catch(e){next(e);}
});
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
    z.object({confirmation:z.literal('DELETE')}).parse(req.body);
    const {data,error}=await db.rpc('delete_result_dataset',{p_admin:req.actor!.userId});
    if(error){console.error('Dataset deletion failed',{code:error.code});return cleanError(res,503,'DATA_DELETE_UNAVAILABLE','Could not delete the result dataset. Check the API logs and confirm the latest database migration is applied.');}
    if(!data)return cleanError(res,404,'NO_EXAMINATION','There is no examination dataset to delete');
    res.json({ok:true,...data});
  } catch(e){next(e);}
});
router.get('/student/result',requireAuth,requireRole('student'),async(req,res,next)=>{
  try {res.json(await getOwnPublishedResult(db,req.actor!.studentId!));}catch(e){next(e);}
});
