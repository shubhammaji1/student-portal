import { z } from 'zod';

export const phoneSchema = z.string().regex(/^\+[1-9]\d{7,14}$/, 'Enter a valid 10-digit Indian mobile number or an international number with country code');
export const studentLookupSchema = z.object({ fullName: z.string().trim().min(2).max(120), phoneNumber: z.string().trim().min(5).max(32) });
export const otpSchema = z.object({ challengeId: z.string().uuid(), code: z.string().regex(/^\d{6}$/) });
export const resultRowSchema = z.object({
  rollNumber: z.string().trim().min(1).max(40),
  studentName: z.string().trim().min(2).max(120),
  phoneNumber: phoneSchema,
  email: z.string().trim().email().max(254),
  totalMarksObtained: z.number().finite().min(0),
  maximumMarks: z.number().finite().gt(0),
}).refine((r) => r.totalMarksObtained <= r.maximumMarks, { path: ['totalMarksObtained'], message: 'Obtained marks cannot exceed maximum marks' });
export type ResultRow = z.infer<typeof resultRowSchema>;
