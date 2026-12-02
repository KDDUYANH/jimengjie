import {randomBytes,createHash,createCipheriv,createDecipheriv} from 'node:crypto';
import {existsSync,readFileSync,writeFileSync,chmodSync} from 'node:fs';
import {join} from 'node:path';
export const randomToken = () => randomBytes(32).toString('base64url');
export const hash = value => createHash('sha256').update(value).digest('hex');
export function serverCipher(dir) {
  const path=join(dir,'server.key');
  if (!existsSync(path)) writeFileSync(path,randomBytes(32),{mode:0o600,flag:'wx'});
  chmodSync(path,0o600); const key=readFileSync(path);
  return {
    encrypt(value) { const iv=randomBytes(12),c=createCipheriv('aes-256-gcm',key,iv); return {iv:iv.toString('base64'),data:Buffer.concat([c.update(JSON.stringify(value)),c.final()]).toString('base64'),tag:c.getAuthTag().toString('base64')}; },
    decrypt(value) { const d=createDecipheriv('aes-256-gcm',key,Buffer.from(value.iv,'base64')); d.setAuthTag(Buffer.from(value.tag,'base64')); return JSON.parse(Buffer.concat([d.update(Buffer.from(value.data,'base64')),d.final()]).toString()); }
  };
}
export function cookies(req) { return Object.fromEntries((req.headers.cookie || '').split(';').filter(x=>x.includes('=')).map(x=>{const i=x.indexOf('=');return [x.slice(0,i).trim(),x.slice(i+1)];})); }
export function httpError(status,message,code) { return Object.assign(new Error(message),{status,code}); }
