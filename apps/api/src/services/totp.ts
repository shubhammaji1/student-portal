import { createCipheriv, createDecipheriv, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { otpEncryptionKey } from './crypto.js';

const base32Alphabet='ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const base32Encode=(input:Buffer)=>{
  let bits=0,value=0,output='';
  for(const byte of input){value=(value<<8)|byte;bits+=8;while(bits>=5){output+=base32Alphabet[(value>>>(bits-5))&31];bits-=5;}}
  if(bits>0)output+=base32Alphabet[(value<<(5-bits))&31];
  return output;
};
const base32Decode=(input:string)=>{
  let bits=0,value=0;const output:number[]=[];
  for(const char of input.toUpperCase().replace(/=+$/,'')){const digit=base32Alphabet.indexOf(char);if(digit<0)throw new Error('Invalid authenticator secret');value=(value<<5)|digit;bits+=5;if(bits>=8){output.push((value>>>(bits-8))&255);bits-=8;}}
  return Buffer.from(output);
};

export const createTotpSecret=()=>base32Encode(randomBytes(20));
export function encryptTotpSecret(secret:string){
  const iv=randomBytes(12),cipher=createCipheriv('aes-256-gcm',otpEncryptionKey,iv),ciphertext=Buffer.concat([cipher.update(secret,'utf8'),cipher.final()]);
  return `v1.${iv.toString('base64url')}.${cipher.getAuthTag().toString('base64url')}.${ciphertext.toString('base64url')}`;
}
export function decryptTotpSecret(encrypted:string){
  const [version,ivText,tagText,cipherText,...rest]=encrypted.split('.');
  if(version!=='v1'||!ivText||!tagText||!cipherText||rest.length)throw new Error('Invalid encrypted authenticator secret');
  const decipher=createDecipheriv('aes-256-gcm',otpEncryptionKey,Buffer.from(ivText,'base64url'));
  decipher.setAuthTag(Buffer.from(tagText,'base64url'));
  return Buffer.concat([decipher.update(Buffer.from(cipherText,'base64url')),decipher.final()]).toString('utf8');
}
function totpAt(secret:string,step:number){
  const counter=Buffer.alloc(8);counter.writeBigUInt64BE(BigInt(step));
  const digest=createHmac('sha1',base32Decode(secret)).update(counter).digest(),offset=digest[digest.length-1]&15;
  const binary=((digest[offset]&127)<<24)|(digest[offset+1]<<16)|(digest[offset+2]<<8)|digest[offset+3];
  return String(binary%1_000_000).padStart(6,'0');
}
export function verifyTotp(secret:string,code:string,now=Date.now(),lastAcceptedStep=-1){
  if(!/^\d{6}$/.test(code))return null;
  const current=Math.floor(now/30_000);let acceptedStep:number|null=null;
  for(const step of [current-1,current,current+1]){
    if(step<=lastAcceptedStep)continue;
    const expected=Buffer.from(totpAt(secret,step)),submitted=Buffer.from(code);
    if(expected.length===submitted.length&&timingSafeEqual(expected,submitted))acceptedStep=step;
  }
  return acceptedStep;
}
export const totpUri=(secret:string,account='Student')=>{
  const issuer='Meridian Academic Services',label=`${issuer}:${account}`;
  return `otpauth://totp/${encodeURIComponent(label)}?secret=${secret}&issuer=${encodeURIComponent(issuer)}&algorithm=SHA1&digits=6&period=30`;
};
