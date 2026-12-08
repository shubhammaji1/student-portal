import { describe,expect,it,vi } from 'vitest';
import { getOwnPublishedResult } from './result-access.js';

function fakeDb(published:boolean,records:Record<string,any>){
  const filters:Array<[string,string]> = [];
  const client={from:(table:string)=>({select:()=>{let selected='';const query:any={order:()=>query,limit:()=>query,eq:(key:string,value:string)=>{filters.push([key,value]);selected=value;return query},maybeSingle:async()=>table==='examinations'?{data:published?{id:'exam-1',status:'published'}:null,error:null}:{data:records[selected]??null,error:null}};return query;}})};
  return {client,filters};
}
describe('student result authorization',()=>{
  it('uses only the authenticated student identity to choose the result row',async()=>{
    const a={roll_number:'A-1',marks_obtained:90,maximum_marks:100,percentage:90,result_data:[{label:'Grade',value:'A'}],students:{full_name:'Student A'}};
    const b={roll_number:'B-1',marks_obtained:20,maximum_marks:100,percentage:20,result_data:[{label:'Grade',value:'F'}],students:{full_name:'Student B'}};
    const db=fakeDb(true,{'student-a':a,'student-b':b});
    // Route code passes req.actor.studentId. No URL or body identifier is accepted by this service.
    const result=await getOwnPublishedResult(db.client,'student-a');
    expect(result.result?.roll_number).toBe('A-1');expect(result.result?.resultData).toEqual([{label:'Grade',value:'A'}]);expect(db.filters).toContainEqual(['student_id','student-a']);
  });
  it('does not query result rows before publication',async()=>{
    const db=fakeDb(false,{});const result=await getOwnPublishedResult(db.client,'student-a');
    expect(result).toEqual({published:false,result:null});expect(db.filters).toEqual([]);
  });
});
