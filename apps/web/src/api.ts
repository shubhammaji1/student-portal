const API=import.meta.env.VITE_API_BASE_URL??(import.meta.env.PROD?'/api':'http://localhost:4000/api');
export async function api<T>(path:string,options:RequestInit={}):Promise<T>{
  const headers=new Headers(options.headers); if(!(options.body instanceof FormData))headers.set('Content-Type','application/json');
  if(options.method&&options.method!=='GET')headers.set('X-Requested-With','StudentPortal');
  const response=await fetch(`${API}${path}`,{...options,headers,credentials:'include'});
  const data=await response.json().catch(()=>({}));
  if(!response.ok)throw new Error(data.error?.message??'Request failed'); return data as T;
}
