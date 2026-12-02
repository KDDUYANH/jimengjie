// Face keys live only in this module's closure. The server receives ciphertext.
export const KDF_ITERATIONS = 600000;
const encoder = new TextEncoder();
const b64 = bytes => btoa(String.fromCharCode(...new Uint8Array(bytes)));
const unb64 = value => Uint8Array.from(atob(value), c => c.charCodeAt(0));
const aad = r => encoder.encode(JSON.stringify([r.profileId, r.assetId, r.model, r.revision, r.hash]));
export const vectorKey = (profileId, assetId, model) => `${profileId}/${assetId}/${model}`;
export function stripVectors(characters) {
  const clean = structuredClone(characters);
  for (const p of clean?.profiles || []) for (const r of p.refs) if (r.analysis) delete r.analysis.embedding;
  return clean;
}
export function eligibleVector(characters, profileId, assetId, hash) {
  const p = characters?.profiles.find(p => p.id === profileId);
  const r = p?.refs.find(r => r.photoId === assetId);
  return !!(r?.origin === 'original' && r.identityConfirmed && r.sourceHash === hash &&
    !(characters.references || []).some(x => x.photoId === assetId || x.sourceHash === hash));
}
export function createVault() {
  let key = null;
  async function derive(password, salt) {
    if (typeof password !== 'string' || password.length < 12) throw new Error('Dùng mật khẩu ít nhất 12 ký tự.');
    const source = await crypto.subtle.importKey('raw', encoder.encode(password), 'PBKDF2', false, ['deriveKey']);
    return crypto.subtle.deriveKey({name:'PBKDF2', salt:unb64(salt), iterations:KDF_ITERATIONS, hash:'SHA-256'}, source, {name:'AES-GCM',length:256}, false, ['encrypt','decrypt']);
  }
  async function encrypt(value, record, useKey = key) {
    if (!useKey) throw new Error('Mở khóa kho khuôn mặt trước khi lưu đặc trưng mới.');
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const ciphertext = await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:aad(record)}, useKey, encoder.encode(JSON.stringify(value)));
    return {...record,iv:b64(iv),ciphertext:b64(ciphertext)};
  }
  async function decrypt(record, useKey = key) {
    if (!useKey) throw new Error('Kho khuôn mặt đang khóa.');
    return JSON.parse(new TextDecoder().decode(await crypto.subtle.decrypt({name:'AES-GCM',iv:unb64(record.iv),additionalData:aad(record)}, useKey, unb64(record.ciphertext))));
  }
  return {
    get unlocked() { return !!key; },
    lock() { key = null; },
    async create(password) {
      const salt = b64(crypto.getRandomValues(new Uint8Array(16)));
      const next = await derive(password,salt);
      const check = await encrypt('daily-gent-vault-v1',{profileId:'vault',assetId:'check',model:'v1',revision:1,hash:salt},next);
      key = next;
      return {version:1,kdf:{name:'PBKDF2-SHA256',iterations:KDF_ITERATIONS,salt},check,records:{}};
    },
    async unlock(password, vault) {
      key = null;
      if (vault?.version !== 1 || vault.kdf.iterations !== KDF_ITERATIONS) throw new Error('Định dạng kho không hỗ trợ.');
      const next = await derive(password,vault.kdf.salt);
      try { if (await decrypt(vault.check,next) !== 'daily-gent-vault-v1') throw new Error(); }
      catch { throw new Error('Sai mật khẩu hoặc dữ liệu kho đã thay đổi.'); }
      key = next;
    },
    async seal(characters, vault, forgetProfiles = []) {
      const next = structuredClone(vault || null);
      const clean = stripVectors(characters);
      if (next) for (const [id,r] of Object.entries(next.records))
        if (forgetProfiles.includes(r.profileId) || !eligibleVector(characters,r.profileId,r.assetId,r.hash)) delete next.records[id];
      for (const p of characters?.profiles || []) for (const r of p.refs) {
        if (!r.analysis?.embedding || !eligibleVector(characters,p.id,r.photoId,r.analysis.hash)) continue;
        if (!next || !key) throw new Error('Tạo hoặc mở khóa kho khuôn mặt trước khi phân tích.');
        const id = vectorKey(p.id,r.photoId,r.analysis.model), previous = next.records[id];
        next.records[id] = await encrypt(r.analysis.embedding,{profileId:p.id,assetId:r.photoId,model:r.analysis.model,hash:r.analysis.hash,revision:(previous?.revision || 0)+1});
      }
      return {characters:clean,vault:next};
    },
    async hydrate(characters,vault) {
      const next = stripVectors(characters);
      if (!key || !vault) return next;
      for (const r of Object.values(vault.records)) {
        if (!eligibleVector(next,r.profileId,r.assetId,r.hash)) throw new Error('Vector sai vai trò identity.');
        const ref = next.profiles.find(p=>p.id===r.profileId).refs.find(x=>x.photoId===r.assetId);
        if (ref.analysis?.model === r.model && ref.analysis.hash === r.hash) ref.analysis.embedding = await decrypt(r);
      }
      return next;
    }
  };
}
