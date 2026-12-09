import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import * as XLSX from 'xlsx';
import { parseSpreadsheet } from './spreadsheet.js';

describe('flexible student result import',()=>{
  it('accepts arbitrary data columns and maps name, mobile, and registered email',async()=>{
    const csv='Name,CGPA,SGPA,Section,Mobile Number,Student Email\nAlex Example,8.2,9.1,10-A,9065844478,alex@example.com';
    const result=await parseSpreadsheet(Buffer.from(csv),'results.csv');
    expect(result.errors).toEqual([]);
    expect(result.rows[0]).toMatchObject({studentName:'Alex Example',phoneNumber:'+919065844478',email:'alex@example.com'});
    expect(result.rows[0].resultData).toContainEqual({label:'CGPA',value:'8.2'});
    expect(result.rows[0].resultData).toContainEqual({label:'SGPA',value:'9.1'});
    expect(result.rows[0].resultData.some(item=>item.label==='Mobile Number')).toBe(false);
  });
  it('auto-detects common aliases and semicolon-delimited CSV',async()=>{
    const result=await parseSpreadsheet(Buffer.from('Roll No;Candidate Name;Mobile;Email;Class\nR-9;Alex Example;9876543210;alex@example.com;10-A'),'school-export.csv');
    expect(result.errors).toEqual([]);expect(result.mapping).toMatchObject({studentName:1,phoneNumber:2,email:3});
    expect(result.rows[0].phoneNumber).toBe('+919876543210');
  });
  it('supports manual name/mobile mapping and arbitrary unrelated headings',async()=>{
    const csv='Candidate Code,Name Registered,Cell,Student Email,Points,Possible,House\nC-2,Sam Example,9065844478,sam@example.com,73,100,Blue';
    const result=await parseSpreadsheet(Buffer.from(csv),'custom-export.csv',{studentName:1,phoneNumber:2,email:3});
    expect(result.errors).toEqual([]);expect(result.rows[0].studentName).toBe('Sam Example');
    expect(result.rows[0].resultData).toContainEqual({label:'Points',value:'73'});
  });
  it('validates the downloadable fictional demo dataset',async()=>{
    const buffer=readFileSync(new URL('../../../../templates/demo-results.csv',import.meta.url));
    const result=await parseSpreadsheet(buffer,'demo-results.csv');
    expect(result.errors).toEqual([]);expect(result.rows).toHaveLength(20);
    expect(new Set(result.rows.map(row=>row.phoneNumber)).size).toBe(20);
  });
  it('returns row-level errors for missing names, invalid phones and duplicate phones',async()=>{
    const csv='student_name,phone_number,email,grade\n,12345,one@example.com,A\nSam Example,9065844478,sam@example.com,B\nThird Example,9065844478,third@example.com,C';
    const result=await parseSpreadsheet(Buffer.from(csv),'results.csv');
    expect(result.errors.some(e=>e.row===2&&e.field==='studentName')).toBe(true);
    expect(result.errors.some(e=>e.row===2&&e.field==='phoneNumber')).toBe(true);
    expect(result.errors.some(e=>e.row===4&&e.field==='phoneNumber'&&e.message.includes('only one student'))).toBe(true);
  });
  it('rejects formulas instead of importing evaluated spreadsheet values',async()=>{
    const book=XLSX.utils.book_new(),sheet=XLSX.utils.aoa_to_sheet([['Name','Mobile','Email','Grade'],['Casey Example','9065844478','casey@example.com','A']]);sheet.D2.f='"A"';XLSX.utils.book_append_sheet(book,sheet,'Results');
    const parsed=await parseSpreadsheet(Buffer.from(XLSX.write(book,{type:'buffer',bookType:'xlsx'})),'formula.xlsx');
    expect(parsed.errors[0].message).toMatch(/Formula cells/);
  });
});
