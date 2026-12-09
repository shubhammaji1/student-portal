import { describe, expect, it } from 'vitest';
import { resultRowSchema, otpSchema } from './schemas.js';

describe('shared request schemas',()=>{
  it('rejects out of range marks and malformed mobile numbers',()=>{
    expect(resultRowSchema.safeParse({rollNumber:'A1',studentName:'Example Student',phoneNumber:'+14155550101',email:'student@example.com',totalMarksObtained:101,maximumMarks:100}).success).toBe(false);
    expect(resultRowSchema.safeParse({rollNumber:'A1',studentName:'Example Student',phoneNumber:'4155550101',email:'student@example.com',totalMarksObtained:80,maximumMarks:100}).success).toBe(false);
  });
  it('requires exactly six OTP digits and a UUID challenge',()=>{
    expect(otpSchema.safeParse({challengeId:'not-a-uuid',code:'12345'}).success).toBe(false);
    expect(otpSchema.safeParse({challengeId:'123e4567-e89b-42d3-a456-426614174000',code:'012345'}).success).toBe(true);
  });
});
