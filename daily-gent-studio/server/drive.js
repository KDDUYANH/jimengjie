import {OAuth2Client} from 'google-auth-library';
import {hash,httpError} from './security.js';
const API='https://www.googleapis.com/drive/v3';
const fields='id,name,mimeType,size,parents,appProperties';
export function oauthClient(config) { return new OAuth2Client(config.clientId,config.clientSecret,`${config.baseUrl}/auth/google/callback`); }
export class DriveStore {
  constructor({config,store,cipher}) {
    this.store=store; this.cipher=cipher; this.auth=oauthClient(config);
    this.auth.on('tokens',tokens=>{
      const old=this.store.get('googleTokens');
      const merged={...(old?cipher.decrypt(old):{}),...tokens};
      this.store.set('googleTokens',cipher.encrypt(merged));
    });
  }
  async call(path,{method='GET',json,body,headers={}}={}) {
    const saved=this.store.get('googleTokens');
    if (!saved) throw httpError(401,'Kết nối lại Google Drive.','DRIVE_AUTH');
    this.auth.setCredentials(this.cipher.decrypt(saved));
    const token=await this.accessToken();
    const r=await fetch(`${API}${path}`,{method,headers:{Authorization:`Bearer ${token.token}`,...(json?{'Content-Type':'application/json'}:{}),...headers},body:json?JSON.stringify(json):body,signal:AbortSignal.timeout(45000)});
    if (!r.ok) {
      const status=[401,403,429,507].includes(r.status)?r.status:502;
      throw httpError(status, r.status===403?'Drive từ chối ghi. Kiểm tra quyền hoặc dung lượng.':r.status===429?'Drive đang giới hạn tốc độ. Thử đồng bộ lại sau.':'Chưa đọc/ghi được Google Drive.',`DRIVE_${r.status}`);
    }
    if (r.status===204) return null;
    // Read bytes first: an empty JSON file (interrupted first run) must surface as an empty Buffer, not a parse error.
    const bytes=Buffer.from(await r.arrayBuffer());
    if (!bytes.length || !(r.headers.get('content-type') || '').includes('application/json')) return bytes;
    try { return JSON.parse(bytes.toString()); }
    catch { throw httpError(502,'Dữ liệu Drive không đọc được. Giữ bản nháp để thử lại.','DRIVE_PARSE'); }
  }
  async accessToken() {
    try { return await this.auth.getAccessToken(); }
    catch { throw httpError(401,'Google đã hết hạn hoặc thu hồi quyền. Kết nối lại Drive.','DRIVE_AUTH'); }
  }
  async list(q) { return (await this.call(`/files?${new URLSearchParams({q,fields:`files(${fields})`,pageSize:'1000'})}`)).files; }
  async newId() { return (await this.call('/files/generateIds?count=1&space=drive')).ids[0]; }
  async folder(name,parent,kind) {
    const q=`trashed=false and mimeType='application/vnd.google-apps.folder' and appProperties has { key='dailyGent' and value='${kind}' }${parent?` and '${parent}' in parents`:''}`;
    const found=(await this.list(q))[0];
    return found || this.call(`/files?fields=${fields}`,{method:'POST',json:{name,mimeType:'application/vnd.google-apps.folder',...(parent?{parents:[parent]}:{}),appProperties:{dailyGent:kind}}});
  }
  async ensure() {
    if (!this.initializing) this.initializing=this.initialize().catch(e=>{this.initializing=null;throw e;});
    return this.initializing;
  }
  async initialize() {
    const root=await this.folder('Daily Gent',null,'root-v4'), folders={root:root.id};
    for (const [kind,name] of Object.entries({originals:'01 · Ảnh gốc',references:'02 · Ảnh tham khảo',outputs:'03 · Kết quả',state:'04 · Workspace',vectors:'05 · Vector đã mã hóa',backups:'06 · Sao lưu'})) folders[kind]=(await this.folder(name,root.id,kind)).id;
    let manifest=(await this.list(`trashed=false and '${folders.state}' in parents and name='workspace-v4.json'`))[0];
    if (!manifest) {
      manifest=await this.call(`/files?fields=${fields}`,{method:'POST',json:{name:'workspace-v4.json',mimeType:'application/json',parents:[folders.state]}});
      await this.writeFile(manifest.id,emptyWorkspace());
    } else {
      // Recover a first-run interruption between creating metadata and writing media.
      const initial=await this.call(`/files/${encodeURIComponent(manifest.id)}?alt=media`);
      if(Buffer.isBuffer(initial)&&initial.length===0)await this.writeFile(manifest.id,emptyWorkspace());
    }
    this.folders=folders; this.manifestId=manifest.id;
    return {folderId:root.id,manifestId:manifest.id};
  }
  async readFile(id) { const result=await this.call(`/files/${encodeURIComponent(id)}?alt=media`); return Buffer.isBuffer(result)?JSON.parse(result.toString()):result; }
  async writeFile(id,value) {
    // Upload endpoint has a different prefix than metadata endpoints.
    const saved=this.store.get('googleTokens');this.auth.setCredentials(this.cipher.decrypt(saved));
    const token=await this.accessToken();
    const r=await fetch(`https://www.googleapis.com/upload/drive/v3/files/${encodeURIComponent(id)}?uploadType=media`,{method:'PATCH',headers:{Authorization:`Bearer ${token.token}`,'Content-Type':'application/json'},body:JSON.stringify(value),signal:AbortSignal.timeout(45000)});
    if (!r.ok) throw httpError(r.status===403?403:502,'Chưa ghi được dữ liệu lên Drive.',`DRIVE_${r.status}`);
  }
  async read() { await this.ensure();return this.readFile(this.manifestId); }
  async write(value) {
    await this.ensure();
    // requestId also lives in Drive: a retry after a lost response is reconciled.
    const old=await this.read();
    if (old.requestId===value.requestId) return old;
    if (old.revision!==value.revision-1) throw httpError(409,'Drive đã có revision mới. Giữ bản nháp để xử lý xung đột.','REVISION_CONFLICT');
    if(value.vault) {
      const name=`vault-${value.revision}-${value.requestId}.json`;
      let vectorFile=(await this.list(`trashed=false and '${this.folders.vectors}' in parents and name='${name}'`))[0];
      if(!vectorFile)vectorFile=await this.call('/files?fields=id',{method:'POST',json:{name,mimeType:'application/json',parents:[this.folders.vectors]}});
      await this.writeFile(vectorFile.id,value.vault);
    }
    const backupName=`revision-${old.revision}-${value.requestId}.json`;
    let backup=(await this.list(`trashed=false and '${this.folders.backups}' in parents and name='${backupName}'`))[0];
    if (!backup) backup=await this.call(`/files?fields=id`,{method:'POST',json:{name:backupName,mimeType:'application/json',parents:[this.folders.backups]}});
    await this.writeFile(backup.id,old);
    await this.writeFile(this.manifestId,value);
    const verified=await this.read();
    if (hash(JSON.stringify(verified))!==hash(JSON.stringify(value))) throw httpError(502,'Chưa xác minh được bản ghi Drive. Giữ bản nháp để thử lại.','VERIFY_FAILED');
    return verified;
  }
  async upload(asset,bytes) {
    await this.ensure();
    // Save the generated Drive ID before upload. Retrying always uses that same ID.
    let row=this.store.asset(asset.id);
    if (row && row.sha256!==asset.sha256) throw httpError(409,'ID ảnh đã gắn với một file khác.','ASSET_CONFLICT');
    const matches=(await this.list(`trashed=false and appProperties has { key='assetId' and value='${asset.id}' }`)).filter(f=>f.parents?.some(id=>Object.values(this.folders).includes(id)));
    if(!row&&matches.some(f=>f.appProperties?.sha256!==asset.sha256))throw httpError(409,'Drive đã gắn ID ảnh với hash khác.','ASSET_CONFLICT');
    if (!row) { row={...asset,driveFileId:matches[0]?.id || await this.newId(),verified:false};this.store.saveAsset(row); }
    const existing=matches.find(f=>f.id===row.driveFileId);
    if (!existing) await this.call(`/files?fields=id`,{method:'POST',json:{id:row.driveFileId,name:asset.name,mimeType:asset.mimeType,parents:[this.folders[asset.folder || 'originals']],appProperties:{assetId:asset.id,sha256:asset.sha256}}});
    if(existing&&!row.verified) {
      try{await this.download(row);row.verified=true;this.store.saveAsset(row);}
      catch(error){if(error.code!=='HASH_MISMATCH')throw error;}
    }
    if (!row.verified) {
      const saved=this.store.get('googleTokens');this.auth.setCredentials(this.cipher.decrypt(saved));
      const token=await this.accessToken();
      const r=await fetch(`https://www.googleapis.com/upload/drive/v3/files/${row.driveFileId}?uploadType=media`,{method:'PATCH',headers:{Authorization:`Bearer ${token.token}`,'Content-Type':asset.mimeType},body:bytes,signal:AbortSignal.timeout(45000)});
      if (!r.ok) throw httpError(r.status===403?403:502,'Chưa tải được ảnh lên Drive.',`DRIVE_${r.status}`);
      const check=await this.download(row);
      if (hash(check)!==row.sha256) throw httpError(502,'Hash ảnh Drive không khớp.','HASH_MISMATCH');
      row.verified=true;this.store.saveAsset(row);
    }
    return row;
  }
  async download(asset) {
    await this.ensure();
    const metadata=await this.call(`/files/${encodeURIComponent(asset.driveFileId)}?fields=${fields}`);
    if (!metadata.parents?.some(id=>Object.values(this.folders).includes(id)) || metadata.appProperties?.assetId!==asset.id) throw httpError(403,'Ảnh không thuộc kho Daily Gent.','ASSET_FORBIDDEN');
    const bytes=await this.call(`/files/${encodeURIComponent(asset.driveFileId)}?alt=media`);
    if (!Buffer.isBuffer(bytes) || hash(bytes)!==asset.sha256) throw httpError(502,'Ảnh không vượt qua kiểm tra SHA-256.','HASH_MISMATCH');
    return bytes;
  }
  async info() { await this.ensure();const about=await this.call('/about?fields=storageQuota');return {folderId:this.folders.root,url:`https://drive.google.com/drive/folders/${this.folders.root}`,storageQuota:about.storageQuota}; }
}
export function emptyWorkspace() { return {format:'daily-gent-cloud',version:4,revision:0,requestId:null,brand:{},projects:[],characters:{version:2,activeId:null,profiles:[],references:[]},assets:[],vault:null}; }
