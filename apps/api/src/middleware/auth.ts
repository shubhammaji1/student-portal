import type { NextFunction, Request, Response } from 'express';
import { db } from '../services/supabase.js';
import { hashToken } from '../services/crypto.js';

declare global { namespace Express { interface Request { actor?: { userId: string; role: 'admin'|'student'; studentId?: string } } } }
export async function requireAuth(req: Request, res: Response, next: NextFunction) {
  try {
    const raw=req.cookies?.portal_session as string|undefined;
    if (!raw) return res.status(401).json({ error:{code:'UNAUTHENTICATED',message:'Sign in required'} });
    const { data: session }=await db.from('auth_sessions').select('user_id,role,expires_at').eq('token_hash',hashToken(raw)).maybeSingle();
    if (!session || new Date(session.expires_at) <= new Date()) { res.clearCookie('portal_session'); return res.status(401).json({error:{code:'SESSION_EXPIRED',message:'Session expired'}}); }
    let studentId: string|undefined;
    if(session.role==='student') { const {data}=await db.from('students').select('id,totp_enabled').eq('auth_user_id',session.user_id).maybeSingle(); if(!data||!data.totp_enabled){res.clearCookie('portal_session');return res.status(401).json({error:{code:'AUTHENTICATOR_REQUIRED',message:'Set up an authenticator to sign in'}});} studentId=data.id; }
    else { const {data}=await db.from('admin_profiles').select('user_id').eq('user_id',session.user_id).maybeSingle(); if(!data){res.clearCookie('portal_session');return res.status(403).json({error:{code:'FORBIDDEN',message:'Administrator access was revoked'}});} }
    req.actor={userId:session.user_id,role:session.role as 'admin'|'student',studentId}; next();
  } catch { next(new Error('Authentication service unavailable')); }
}
export const requireRole=(role:'admin'|'student') => (req:Request,res:Response,next:NextFunction) => req.actor?.role===role ? next() : res.status(403).json({error:{code:'FORBIDDEN',message:'Not authorized'}});
