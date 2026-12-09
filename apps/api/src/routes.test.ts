import { beforeAll,beforeEach,describe,expect,it,vi } from 'vitest';
import request from 'supertest';

const mocks=vi.hoisted(()=>({rpc:vi.fn(),resultFilters:[] as Array<[string,string]>,result: {roll_number:'A-1',marks_obtained:90,maximum_marks:100,percentage:90,students:{full_name:'Student A'}}}));
vi.mock('./services/supabase.js',()=>({
  db:{
    from:(table:string)=>({select:()=>{
      if(table==='examinations'){const query:any={order:()=>query,limit:()=>query,maybeSingle:async()=>({data:{id:'exam-1',name:'Exam',academic_year:'2026',status:'published'},error:null})};return query;}
      const query:any={eq:(key:string,value:string)=>{mocks.resultFilters.push([key,value]);return query;},maybeSingle:async()=>({data:mocks.resultFilters.some(([key,value])=>key==='student_id'&&value==='student-a')?mocks.result:null,error:null})};
      return query;
    }}),rpc:mocks.rpc,
  },
  authClient:{auth:{signInWithPassword:vi.fn(),signOut:vi.fn()}},
}));
vi.mock('./middleware/auth.js',async(importOriginal)=>{
  const real=await importOriginal<typeof import('./middleware/auth.js')>();
  return {...real,requireAuth:(req:any,res:any,next:any)=>{const role=req.get('x-test-role');if(!role)return res.status(401).json({error:{code:'UNAUTHENTICATED'}});req.actor={userId:role==='admin'?'admin-1':'student-auth-a',role,studentId:role==='student'?'student-a':undefined};next();}};
});

let app:import('express').Express;
beforeAll(async()=>{process.env.APP_SECRET='unit-test-secret-value-not-for-use';process.env.SUPABASE_URL='https://example.supabase.co';process.env.SUPABASE_SERVICE_ROLE_KEY='service-role-key-long-enough-for-tests';process.env.SUPABASE_ANON_KEY='anonymous-key-long-enough-for-tests';const loaded=await import('./app.js');app=loaded.app;});
beforeEach(()=>{mocks.rpc.mockReset();mocks.resultFilters.length=0;});

describe('API authorization boundaries',()=>{
  it('returns the authenticated student result even if a request supplies another student ID',async()=>{
    const response=await request(app).get('/api/student/result?studentId=student-b&resultId=anything').set('x-test-role','student');
    expect(response.status).toBe(200);expect(response.body.result.roll_number).toBe('A-1');expect(mocks.resultFilters).toContainEqual(['student_id','student-a']);
  });
  it('blocks students from admin publication routes',async()=>{
    const response=await request(app).post('/api/admin/publication').set('x-test-role','student').set('Origin','http://localhost:5173').set('X-Requested-With','StudentPortal').send({published:true});
    expect(response.status).toBe(403);
  });
  it('reports publication database failures without exposing raw database messages',async()=>{
    mocks.rpc.mockResolvedValue({data:null,error:{code:'42883',message:'publication function not found'}});
    const log=vi.spyOn(console,'error').mockImplementation(()=>{});
    const response=await request(app).post('/api/admin/publication').set('x-test-role','admin').set('Origin','http://localhost:5173').set('X-Requested-With','StudentPortal').send({published:true});
    expect(response.status).toBe(503);expect(response.body.error.code).toBe('PUBLICATION_UNAVAILABLE');
    expect(response.body.error.message).not.toContain('function not found');expect(log).toHaveBeenCalledWith('Publication RPC failed',{code:'42883',message:'publication function not found'});log.mockRestore();
  });
  it('keeps expired, exhausted, and replayed OTP failures generic',async()=>{
    mocks.rpc.mockResolvedValue({data:null,error:null});
    const body={challengeId:'123e4567-e89b-42d3-a456-426614174000',code:'001234'};
    const expired=await request(app).post('/api/auth/student/verify-otp').set('Origin','http://localhost:5173').set('X-Requested-With','StudentPortal').send(body);
    const replay=await request(app).post('/api/auth/student/verify-otp').set('Origin','http://localhost:5173').set('X-Requested-With','StudentPortal').send(body);
    expect(expired.status).toBe(401);expect(replay.status).toBe(401);expect(expired.body).toEqual(replay.body);expect(mocks.rpc).toHaveBeenCalledTimes(2);
  });
  it('rejects a repeated spreadsheet transaction without reporting a successful import',async()=>{
    mocks.rpc.mockResolvedValue({data:null,error:{code:'23505',message:'duplicate key violates upload_batches_content_unique'}});
    const csv=Buffer.from('Name,Phone,Email,CGPA,Section\nAlex Example,9065844478,alex@example.com,8.5,A');
    const response=await request(app).post('/api/admin/import').set('x-test-role','admin').set('Origin','http://localhost:5173').set('X-Requested-With','StudentPortal').attach('file',csv,'results.csv');
    expect(response.status).toBe(409);expect(response.body.error.code).toBe('DUPLICATE_UPLOAD');expect(response.body.error.message).toContain('already been imported');expect(mocks.rpc).toHaveBeenCalledTimes(1);
    expect(mocks.rpc.mock.calls[0][1].p_rows[0]).toMatchObject({studentName:'Alex Example',phoneNumber:'+919065844478',email:'alex@example.com'});
    expect(mocks.rpc.mock.calls[0][1].p_rows[0].resultData).toContainEqual({label:'CGPA',value:'8.5'});
  });
});
