import { parse } from 'csv-parse/sync';
import * as XLSX from 'xlsx';
import { normalizePhoneNumber } from './phone.js';

export const resultFields=['studentName','phoneNumber','email'] as const;
export type ResultField=typeof resultFields[number];
export type ColumnMapping=Record<ResultField,number|null>;
export type SpreadsheetHeader={index:number;name:string};
export type RowError={row:number;field:string;message:string};
export type ImportedResultRow={studentName:string;phoneNumber:string;email:string;phoneHash?:string;rollNumber:string|null;totalMarksObtained:number|null;maximumMarks:number|null;resultData:{label:string;value:string}[]};

const labels:Record<ResultField,string>={studentName:'Student name',phoneNumber:'Phone number',email:'Student email'};
const aliases:Record<ResultField,string[]>={
  studentName:['studentname','studentsname','fullname','name','candidatename','pupilname','learnername'],
  phoneNumber:['phonenumber','mobilenumber','mobile','phone','contactnumber','contactno','guardianphone','whatsappnumber'],
  email:['email','emailaddress','studentemail','registeredemail'],
};

function assertSafeZipExpansion(buffer:Buffer){
  const minimum=Math.max(0,buffer.length-65_557);let eocd=-1;
  for(let i=buffer.length-22;i>=minimum;i--)if(buffer.readUInt32LE(i)===0x06054b50){eocd=i;break;}
  if(eocd<0||buffer.readUInt16LE(eocd+4)!==0||buffer.readUInt16LE(eocd+6)!==0)throw new Error('Invalid XLSX archive');
  const entries=buffer.readUInt16LE(eocd+10),centralSize=buffer.readUInt32LE(eocd+12),centralOffset=buffer.readUInt32LE(eocd+16);
  if(entries>1000||centralOffset+centralSize>eocd)throw new Error('XLSX archive exceeds safety limits');
  let offset=centralOffset,totalExpanded=0;
  for(let i=0;i<entries;i++){
    if(offset+46>buffer.length||buffer.readUInt32LE(offset)!==0x02014b50)throw new Error('Invalid XLSX archive');
    const compressed=buffer.readUInt32LE(offset+20),expanded=buffer.readUInt32LE(offset+24);
    const name=buffer.readUInt16LE(offset+28),extra=buffer.readUInt16LE(offset+30),comment=buffer.readUInt16LE(offset+32);
    if(compressed===0xffffffff||expanded===0xffffffff||expanded>32*1024*1024)throw new Error('XLSX archive exceeds safety limits');
    if(compressed===0?expanded>0:expanded/compressed>300)throw new Error('XLSX archive compression ratio exceeds safety limits');
    totalExpanded+=expanded;if(totalExpanded>64*1024*1024)throw new Error('XLSX archive exceeds safety limits');
    offset+=46+name+extra+comment;
  }
}
function normalizeHeader(header:string){return header.normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/[^a-z0-9]/g,'');}
function guessMapping(headers:SpreadsheetHeader[]):ColumnMapping{
  const mapping:ColumnMapping={studentName:null,phoneNumber:null,email:null};
  for(const field of resultFields){
    const normalizedAliases=aliases[field];
    const match=headers.find(h=>normalizedAliases.includes(normalizeHeader(h.name)));
    if(match)mapping[field]=match.index;
  }
  return mapping;
}
export async function parseSpreadsheet(buffer:Buffer,filename='upload.csv',requestedMapping?:ColumnMapping):Promise<{rows:ImportedResultRow[];errors:RowError[];rowCount:number;headers:SpreadsheetHeader[];mapping:ColumnMapping}> {
  let records:unknown[][];
  try {
    if(filename.toLowerCase().endsWith('.csv')) records=parse(buffer,{bom:true,skip_empty_lines:true,relax_column_count:true,delimiter:[',',';','\t','|']});
    else {
      if(buffer.subarray(0,2).toString()==='PK')assertSafeZipExpansion(buffer);
      const workbook=XLSX.read(buffer,{type:'buffer',cellFormula:true,cellHTML:false});
      const firstName=workbook.SheetNames[0];const sheet=firstName?workbook.Sheets[firstName]:undefined;
      if(!sheet)throw new Error('Could not read a worksheet');
      const formulaCells=Object.entries(sheet).filter(([key,cell])=>!key.startsWith('!')&&Boolean((cell as XLSX.CellObject).f));
      if(formulaCells.length)return {rows:[],errors:[{row:0,field:'file',message:'Formula cells are not accepted. Replace formulas with values and upload again.'}],rowCount:0,headers:[],mapping:{studentName:null,phoneNumber:null,email:null}};
      records=XLSX.utils.sheet_to_json<unknown[]>(sheet,{header:1,defval:'',raw:true});
    }
  } catch {return {rows:[],errors:[{row:0,field:'file',message:'The file could not be read as a valid spreadsheet. Check the file and try again.'}],rowCount:0,headers:[],mapping:{studentName:null,phoneNumber:null,email:null}};}
  const rowCount=records.slice(1).filter(r=>r.some(v=>v!=null&&String(v).trim()!=='')).length;
  if(records.length>50_001||records.some(r=>r.length>50))return {rows:[],errors:[{row:0,field:'file',message:'Spreadsheet exceeds the 50,000 row or 50 column limit'}],rowCount,headers:[],mapping:{studentName:null,phoneNumber:null,email:null}};
  const headers:SpreadsheetHeader[]=(records[0]??[]).map((v,index)=>({index,name:String(v??'').trim()}));
  const mapping=requestedMapping??guessMapping(headers);
  const errors:RowError[]=[],rows:ImportedResultRow[]=[];
  for(const field of resultFields){const index=mapping[field];if(index===null||index===undefined||index<0||index>=headers.length)errors.push({row:1,field,message:`Choose a column for ${labels[field]}`});}
  const mappedIndexes=resultFields.map(field=>mapping[field]).filter((v):v is number=>v!==null&&v!==undefined);
  if(new Set(mappedIndexes).size!==mappedIndexes.length)errors.push({row:1,field:'mapping',message:'Choose separate columns for student name, mobile number, and email'});
  if(errors.length)return {rows,errors,rowCount,headers,mapping};
  const phoneSet=new Set<string>(),emailSet=new Set<string>();
  for(let n=1;n<records.length;n++){
    const row=records[n]??[];if(row.every(v=>v==null||String(v).trim()===''))continue;
    const enteredPhone=String(row[mapping.phoneNumber!]??'').trim();
    const phone=normalizePhoneNumber(enteredPhone);
    const email=String(row[mapping.email!]??'').trim().toLowerCase();
    const studentName=String(row[mapping.studentName!]??'').trim();
    let valid=true;
    if(studentName.length<2||studentName.length>120){errors.push({row:n+1,field:'studentName',message:'Enter a student name between 2 and 120 characters'});valid=false;}
    if(!phone){errors.push({row:n+1,field:'phoneNumber',message:'Enter a valid 10-digit Indian mobile number or an international number with country code'});valid=false;}
    if(phone&&phoneSet.has(phone)){errors.push({row:n+1,field:'phoneNumber',message:'Phone number must identify only one student in this examination'});valid=false;}
    else if(phone)phoneSet.add(phone);
    if(email.length>254||!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)){errors.push({row:n+1,field:'email',message:'Enter a valid student email address'});valid=false;}
    if(email&&emailSet.has(email)){errors.push({row:n+1,field:'email',message:'Email address must identify only one student in this examination'});valid=false;}
    else if(email)emailSet.add(email);
    const resultData=headers.map((header,index)=>({label:header.name.trim()||`Column ${index+1}`,value:String(row[index]??'').trim()})).filter((_item,index)=>!mappedIndexes.includes(index));
    if(resultData.some(item=>item.value.length>1000)){errors.push({row:n+1,field:'resultData',message:'Each result cell must be 1,000 characters or fewer'});valid=false;}
    if(valid)rows.push({studentName,phoneNumber:phone!,email,rollNumber:null,totalMarksObtained:null,maximumMarks:null,resultData});
  }
  return {rows,errors,rowCount,headers,mapping};
}
