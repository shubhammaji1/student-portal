import { afterEach,describe,expect,it,vi } from 'vitest';
import { sendOtpSms } from './sms.js';

const envKeys=['SMS_PROVIDER','NODE_ENV','TWILIO_ACCOUNT_SID','TWILIO_AUTH_TOKEN','TWILIO_FROM','TWILIO_MESSAGING_SERVICE_SID'] as const;
const saved=Object.fromEntries(envKeys.map(key=>[key,process.env[key]]));
afterEach(()=>{vi.unstubAllGlobals();for(const key of envKeys){const value=saved[key];if(value===undefined)delete process.env[key];else process.env[key]=value;}});

describe('OTP SMS delivery',()=>{
  it('marks development delivery explicitly without contacting an SMS provider',async()=>{
    process.env.SMS_PROVIDER='development';delete process.env.NODE_ENV;
    const fetchMock=vi.fn();vi.stubGlobal('fetch',fetchMock);
    await expect(sendOtpSms('+919065844478','123456')).resolves.toBe('development');
    expect(fetchMock).not.toHaveBeenCalled();
  });
  it('sends through a configured Twilio phone sender',async()=>{
    process.env.SMS_PROVIDER='twilio';process.env.TWILIO_ACCOUNT_SID=`AC${'a'.repeat(32)}`;process.env.TWILIO_AUTH_TOKEN='token';process.env.TWILIO_FROM='+15551234567';delete process.env.TWILIO_MESSAGING_SERVICE_SID;
    const fetchMock=vi.fn().mockResolvedValue(new Response('{}',{status:201}));vi.stubGlobal('fetch',fetchMock);
    await expect(sendOtpSms('+919065844478','123456')).resolves.toBe('sent');
    const request=fetchMock.mock.calls[0][1] as RequestInit;
    expect(String(request.body)).toContain('To=%2B919065844478');expect(String(request.body)).toContain('From=%2B15551234567');
  });
  it('supports a Twilio Messaging Service SID and rejects invalid sender config',async()=>{
    process.env.SMS_PROVIDER='twilio';process.env.TWILIO_ACCOUNT_SID=`AC${'a'.repeat(32)}`;process.env.TWILIO_AUTH_TOKEN='token';delete process.env.TWILIO_FROM;process.env.TWILIO_MESSAGING_SERVICE_SID=`MG${'b'.repeat(32)}`;
    const fetchMock=vi.fn().mockResolvedValue(new Response('{}',{status:201}));vi.stubGlobal('fetch',fetchMock);
    await sendOtpSms('+919065844478','123456');expect(String((fetchMock.mock.calls[0][1] as RequestInit).body)).toContain('MessagingServiceSid=MG');
    delete process.env.TWILIO_MESSAGING_SERVICE_SID;process.env.TWILIO_FROM='not-a-sender';
    await expect(sendOtpSms('+919065844478','123456')).rejects.toThrow(/valid Twilio sender/);
  });
  it('logs a provider error code without including its response message or phone number',async()=>{
    process.env.SMS_PROVIDER='twilio';process.env.TWILIO_ACCOUNT_SID=`AC${'a'.repeat(32)}`;process.env.TWILIO_AUTH_TOKEN='token';process.env.TWILIO_FROM='+15551234567';delete process.env.TWILIO_MESSAGING_SERVICE_SID;
    vi.stubGlobal('fetch',vi.fn().mockResolvedValue(new Response(JSON.stringify({code:21606,message:'Sender +15551234567 is invalid'}),{status:400})));
    await expect(sendOtpSms('+919065844478','123456')).rejects.toMatchObject({message:expect.stringContaining('Twilio code 21606')});
  });
});
