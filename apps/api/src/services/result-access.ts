type SupabaseLike={from:(table:string)=>any};

/** Identity is always supplied by the authenticated API session, never request parameters. */
export async function getOwnPublishedResult(client:SupabaseLike,studentId:string){
  const {data:exam,error:examError}=await client.from('examinations').select('id,name,academic_year,status').order('created_at',{ascending:false}).limit(1).maybeSingle();
  if(examError)throw examError;
  if(!exam||exam.status!=='published')return {published:false as const,result:null};
  const {data,error}=await client.from('results').select('roll_number,marks_obtained,maximum_marks,percentage,result_data,students!inner(full_name)').eq('examination_id',exam.id).eq('student_id',studentId).maybeSingle();
  if(error)throw error;
  return {published:true as const,result:data?{...data,studentName:(data.students as {full_name:string}).full_name,resultData:data.result_data}:null};
}
