export async function sendOtpSms(phone: string, code: string): Promise<'sent'|'development'> {
  const provider=process.env.SMS_PROVIDER?.trim()||'development';
  if(provider==='development'){
    if(process.env.NODE_ENV==='production')throw new Error('Development SMS cannot be used in production');
    return 'development';
  }
  if (provider === 'twilio') {
    const sid=process.env.TWILIO_ACCOUNT_SID?.trim(), auth=process.env.TWILIO_AUTH_TOKEN?.trim();
    const messagingServiceSid=process.env.TWILIO_MESSAGING_SERVICE_SID?.trim();
    const from=process.env.TWILIO_FROM?.trim();
    if (!sid || !/^AC[0-9a-f]{32}$/i.test(sid) || !auth) throw new Error('Twilio account credentials are not configured');
    if(messagingServiceSid&&!/^MG[0-9a-f]{32}$/i.test(messagingServiceSid))throw new Error('Twilio Messaging Service SID is invalid');
    if(!messagingServiceSid&&(!from||(!/^\+[1-9]\d{7,14}$/.test(from)&&!(/^[A-Za-z][A-Za-z0-9]{0,10}$/.test(from)))))throw new Error('Configure a valid Twilio sender number, alphanumeric sender ID, or Messaging Service SID');
    const params:Record<string,string>={To:phone,Body:`Your examination portal verification code is ${code}. It expires in 5 minutes.`};
    if(messagingServiceSid)params.MessagingServiceSid=messagingServiceSid;else params.From=from!;
    const body = new URLSearchParams(params);
    const response=await fetch(`https://api.twilio.com/2010-04-01/Accounts/${sid}/Messages.json`, { method:'POST', headers:{ Authorization:`Basic ${Buffer.from(`${sid}:${auth}`).toString('base64')}`, 'Content-Type':'application/x-www-form-urlencoded' }, body, signal:AbortSignal.timeout(8_000) });
    if (!response.ok) {
      const failure=await response.json().catch(()=>null) as {code?:unknown}|null;
      const code=typeof failure?.code==='number'||typeof failure?.code==='string'?String(failure.code):'unknown';
      throw new Error(`Twilio SMS delivery failed with HTTP ${response.status} (Twilio code ${code})`);
    }
    return 'sent';
  }
  if (provider === 'msg91') {
    const authKey=process.env.MSG91_AUTH_KEY?.trim();
    const templateId=process.env.MSG91_OTP_TEMPLATE_ID?.trim();
    if(!authKey||!templateId)throw new Error('MSG91 auth key and OTP template ID are not configured');
    const query=new URLSearchParams({template_id:templateId,mobile:phone.replace(/^\+/,''),otp:code,otp_expiry:'5',otp_length:'6',realTimeResponse:'1'});
    const response=await fetch(`https://control.msg91.com/api/v5/otp?${query}`, {
      method:'POST',
      headers:{authkey:authKey,'Content-Type':'application/json',Accept:'application/json'},
      body:JSON.stringify({}),
      signal:AbortSignal.timeout(8_000),
    });
    const result=await response.json().catch(()=>null) as {type?:unknown;message?:unknown;request_id?:unknown}|null;
    if(!response.ok||result?.type!=='success'){
      const reason=typeof result?.message==='string'?result.message:`HTTP ${response.status}`;
      throw new Error(`MSG91 OTP delivery failed (${reason})`);
    }
    return 'sent';
  }
  throw new Error('Unsupported SMS_PROVIDER. Configure msg91, twilio, or development.');
}
