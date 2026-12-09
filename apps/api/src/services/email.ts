import nodemailer from 'nodemailer';

export async function sendSetupCodeEmail(email:string,code:string):Promise<'sent'|'development'>{
  const provider=process.env.EMAIL_PROVIDER?.trim()||'development';
  if(provider==='development'){
    if(process.env.NODE_ENV==='production')throw new Error('Development email cannot be used in production');
    return 'development';
  }
  if(provider==='gmail'){
    const user=process.env.GMAIL_USER?.trim(),password=process.env.GMAIL_APP_PASSWORD?.replace(/\s/g,'');
    if(!user||!password)throw new Error('Gmail sender credentials are not configured');
    const transport=nodemailer.createTransport({host:'smtp.gmail.com',port:465,secure:true,auth:{user,pass:password},connectionTimeout:8_000,greetingTimeout:8_000,socketTimeout:8_000});
    const result=await transport.sendMail({from:`Meridian Academic Services <${user}>`,to:email,subject:'Your student portal setup code',text:`Your student portal setup code is ${code}. It expires in 10 minutes. If you did not request this code, you can ignore this email.`});
    if(!result.accepted.some(address=>address.toLowerCase()===email.toLowerCase())){
      throw new Error(`Gmail did not accept the recipient (rejected=${result.rejected.length})`);
    }
    return 'sent';
  }
  throw new Error('Unsupported EMAIL_PROVIDER. Configure gmail or development.');
}
