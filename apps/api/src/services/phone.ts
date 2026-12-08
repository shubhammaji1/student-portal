import { parsePhoneNumberFromString, type CountryCode } from 'libphonenumber-js';

export function normalizePhoneNumber(value:string):string|null{
  try{
    const configured=(process.env.PHONE_DEFAULT_COUNTRY?.trim()||'IN').toUpperCase();
    const input=value.trim();
    // Accept both the documented ISO region (IN) and common dial-code config (+91).
    if(/^\+\d{1,3}$/.test(configured)){
      if(input.startsWith('+')){
        const parsed=parsePhoneNumberFromString(input);
        return parsed?.isValid()?parsed.number:null;
      }
      let digits=input.replace(/\D/g,'');
      if(digits.startsWith('00'))digits=digits.slice(2);
      const dialCode=configured.slice(1);
      if(digits.startsWith('0'))digits=digits.slice(1);
      const international=digits.startsWith(dialCode)?`+${digits}`:`${configured}${digits}`;
      const parsed=parsePhoneNumberFromString(international);
      return parsed?.isValid()?parsed.number:null;
    }
    const country=configured as CountryCode;
    const parsed=parsePhoneNumberFromString(input,country);
    return parsed?.isValid()?parsed.number:null;
  }catch{return null;}
}
