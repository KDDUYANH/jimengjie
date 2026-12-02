import {validateCloudSnapshot as validateWorkspace} from '../dist/cloud-schema.js';
export {validateWorkspace};
import {isId} from '../dist/character-core.js';
import {hash,httpError} from './security.js';
export class WorkspaceService {
  constructor(store,drive) { this.store=store;this.drive=drive;this.tail=Promise.resolve(); }
  serialized(fn) { const p=this.tail.then(fn);this.tail=p.catch(()=>{});return p; }
  async read() { const w=await this.drive.read();this.store.set('workspaceCache',w);return w; }
  commit({requestId,baseRevision,workspace}) {
    return this.serialized(async()=>{
      if (!isId(requestId) || !Number.isSafeInteger(baseRevision) || baseRevision<0) throw httpError(400,'Request ID hoặc revision không hợp lệ.');
      validateWorkspace(workspace);
      const payload={baseRevision,workspace},previous=this.store.operation(requestId);
      if (previous && hash(JSON.stringify(previous.payload))!==hash(JSON.stringify(payload))) throw httpError(409,'Request ID đã được dùng cho thay đổi khác.','REQUEST_REUSED');
      if (previous?.status==='done') return previous.result;
      const current=await this.drive.read();
      if (current.requestId===requestId) { this.store.done(requestId,current);this.store.set('workspaceCache',current);return current; }
      if (current.revision!==baseRevision) throw httpError(409,'Có bản mới trên Drive. Giữ bản nháp và tải bản mới trước khi tiếp tục.','REVISION_CONFLICT');
      for (const a of workspace.assets) {
        const known=current.assets.find(x=>x.id===a.id)||this.store.asset(a.id);
        if (!known || known.driveFileId!==a.driveFileId || known.sha256!==a.sha256 || known.size!==a.size || known.mimeType!==a.mimeType || known.verified===false) throw httpError(400,'Ảnh chưa được tải và xác minh trên Drive.','ASSET_UNVERIFIED');
      }
      this.store.pending(requestId,payload);
      const assets=workspace.assets.map(a=>{
        const roles=[];
        for(const p of workspace.characters.profiles)for(const r of p.refs)if(r.photoId===a.id)roles.push(r.origin==='generated'?'generated-candidate':r.identityConfirmed?'identity-original':'unconfirmed-original');
        for(const r of workspace.characters.references)if(r.photoId===a.id)roles.push(`reference:${r.role}`);
        return {id:a.id,driveFileId:a.driveFileId,sha256:a.sha256,mimeType:a.mimeType,name:a.name,size:a.size,created:String(a.created || '').slice(0,50),roles:[...new Set(roles.length?roles:['library'])]};
      });
      const next={format:workspace.format,version:4,brand:workspace.brand,projects:workspace.projects,characters:workspace.characters,assets,vault:workspace.vault,revision:current.revision+1,requestId,updated:new Date().toISOString()};
      const verified=await this.drive.write(next);
      if (hash(JSON.stringify(verified))!==hash(JSON.stringify(next))) throw httpError(502,'Drive chưa xác minh bản ghi.','VERIFY_FAILED');
      this.store.set('workspaceCache',verified);this.store.done(requestId,verified);return verified;
    });
  }
}
