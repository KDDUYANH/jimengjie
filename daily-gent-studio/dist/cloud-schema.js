import {validateCharacters,FACE_MODEL,isId} from './character-core.js';
import {validateProject} from './core.js';
import {eligibleVector,KDF_ITERATIONS} from './vault.js';
export function validateCloudSnapshot(w,{pendingAssets=false}={}) {
  const fail=()=>{throw Object.assign(new Error('Workspace không hợp lệ; dữ liệu cũ được giữ nguyên.'),{status:400,code:'INVALID_WORKSPACE'});};
  if (!w || w.format!=='daily-gent-cloud' || w.version!==4 || !Array.isArray(w.assets) || w.assets.length>100 || !Array.isArray(w.projects) || w.projects.length>500 || !w.projects.every(validateProject) || !w.brand || Object.keys(w.brand).some(k=>!['name','handle','bio','audience','style','language'].includes(k) || typeof w.brand[k]!=='string' || w.brand[k].length>1200)) fail();
  const ids=new Set();
  for (const a of w.assets) { if (!isId(a.id) || ids.has(a.id) || !(pendingAssets&&a.driveFileId===null) && (typeof a.driveFileId!=='string' || !/^[a-zA-Z0-9_-]+$/.test(a.driveFileId)) || !/^[a-f0-9]{64}$/.test(a.sha256) || !['image/jpeg','image/png','image/webp'].includes(a.mimeType) || !Number.isInteger(a.size) || a.size<1 || a.size>12*1024*1024 || typeof a.name!=='string' || a.name.length>200) fail();ids.add(a.id); }
  if (!validateCharacters(w.characters,ids) || w.projects.some(p=>p.assetId&&!ids.has(p.assetId))) fail();
  const hasEmbedding=x=>x&&typeof x==='object'&&(Object.hasOwn(x,'embedding')||Object.values(x).some(hasEmbedding));
  if (hasEmbedding(w.characters)) fail();
  const assetMap=new Map(w.assets.map(a=>[a.id,a]));
  for (const p of w.characters.profiles) for (const r of p.refs) if (r.sourceHash && r.sourceHash!==assetMap.get(r.photoId)?.sha256) fail();
  for (const r of w.characters.references) if (r.sourceHash!==assetMap.get(r.photoId)?.sha256) fail();
  if (w.vault) {
    const v=w.vault;
    if (v.version!==1 || v.kdf?.name!=='PBKDF2-SHA256' || v.kdf.iterations!==KDF_ITERATIONS || !/^[A-Za-z0-9+/]{22}==$/.test(v.kdf.salt) || !v.records || Array.isArray(v.records) || Object.keys(v.records).length>3000) fail();
    const validCipher=r=>r&&typeof r.iv==='string'&&/^[A-Za-z0-9+/]{16}$/.test(r.iv)&&typeof r.ciphertext==='string'&&r.ciphertext.length>=24&&r.ciphertext.length<=50000&&/^[A-Za-z0-9+/]+=*$/.test(r.ciphertext);
    if (!validCipher(v.check) || v.check.profileId!=='vault' || v.check.assetId!=='check' || v.check.model!=='v1' || v.check.revision!==1 || v.check.hash!==v.kdf.salt) fail();
    for (const [id,r] of Object.entries(v.records)) if (!validCipher(r) || r.model!==FACE_MODEL || !Number.isSafeInteger(r.revision) || r.revision<1 || id!==`${r.profileId}/${r.assetId}/${r.model}` || !eligibleVector(w.characters,r.profileId,r.assetId,r.hash)) fail();
  }
  return true;
}
