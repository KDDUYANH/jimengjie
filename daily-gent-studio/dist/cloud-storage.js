import {validateCloudSnapshot} from './cloud-schema.js';
import {createVault,stripVectors} from './vault.js';
import {hashPhoto,verifyRolePhotoHashes} from './reference-core.js';
import {validateCharacters} from './character-core.js';
import {validateProject} from './core.js';
const empty=()=>({format:'daily-gent-cloud',version:4,brand:{},projects:[],characters:{version:2,activeId:null,profiles:[],references:[]},assets:[],vault:null});
const esc=s=>String(s ?? '').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const toDataURL=blob=>new Promise((resolve,reject)=>{const r=new FileReader();r.onload=()=>resolve(r.result);r.onerror=reject;r.readAsDataURL(blob);});
export function createCloudStorage() {
  const enabled=globalThis.window?.__DAILY_GENT_CLOUD__===true,vault=createVault();
  let session=null,api=null,state=null,ready=false,error='',syncTask=null,timer=null,info=null,localTail=Promise.resolve(),forgotten=new Set();
  const exclusive=fn=>{const next=localTail.then(fn);localTail=next.catch(()=>{});return next;};
  const label=()=>error?'Cần xử lý đồng bộ':!ready?'Đang kết nối':state.seq>state.committedSeq?'Chờ đồng bộ Drive':'Đã xác minh trên Drive';
  function update() { if (!enabled)return;for(const el of document.querySelectorAll('[data-cloud-status]'))el.textContent=label();for(const el of document.querySelectorAll('[data-cloud-vault]'))el.textContent=vault.unlocked?'Kho đã mở khóa':'Kho đang khóa';for(const el of document.querySelectorAll('[data-cloud-error]'))el.textContent=error; }
  async function request(path,options={}) {
    const r=await fetch(path,{credentials:'same-origin',...options,headers:{...(options.body&&! (options.body instanceof Blob)?{'Content-Type':'application/json'}:{}),'X-CSRF-Token':session?.csrf || '',...options.headers}});
    if (!r.ok) { let body;try{body=await r.json();}catch{}throw Object.assign(new Error(body?.error || 'Không kết nối được cloud.'),{status:r.status,code:body?.code}); }
    return r;
  }
  async function persist(){await api.put('cloud-state',structuredClone(state));update();}
  async function photosChanged() {
    const assets=[];
    for(const p of api.photos()) {
      const previous=state.working.assets.find(a=>a.id===p.id);
      assets.push(previous || {id:p.id,name:p.name.slice(0,200),mimeType:p.blob.type,size:p.blob.size,created:p.created,sha256:await hashPhoto(p.blob),driveFileId:null});
    }
    state.working.assets=assets;
  }
  function schedule(){clearTimeout(timer);timer=setTimeout(()=>sync().catch(()=>{}),700);update();}
  async function mark(){state.seq++;await persist();schedule();}
  async function sync() {
    if (!ready)return;
    if(syncTask)return syncTask;
    syncTask=(async()=>{
      try {
        await exclusive(async()=>{
          if (state.seq<=state.committedSeq&&!state.outbox)return;
          if (!state.outbox) { await photosChanged();state.outbox={requestId:crypto.randomUUID(),baseRevision:state.baseRevision,workspace:structuredClone(state.working),seq:state.seq,media:api.photos().filter(p=>!state.working.assets.find(a=>a.id===p.id)?.driveFileId).map(p=>({id:p.id,name:p.name,blob:p.blob}))};await persist(); }
        });
        if(!state.outbox)return;
        const out=structuredClone(state.outbox);
        for(let i=0;i<out.workspace.assets.length;i++) {
          const a=out.workspace.assets[i];if(a.driveFileId)continue;
          const p=out.media?.find(p=>p.id===a.id)||api.photos().find(p=>p.id===a.id);if(!p)throw new Error('Bản nháp thiếu ảnh. Hãy khôi phục từ bản sao lưu.');
          const chars=out.workspace.characters;
          const folder=chars.references.some(r=>r.photoId===a.id)?'references':chars.profiles.some(p=>p.refs.some(r=>r.photoId===a.id&&r.origin==='generated'))?'outputs':'originals';
          const uploaded=await(await request(`/api/media/${encodeURIComponent(a.id)}`,{method:'POST',headers:{'Content-Type':p.blob.type,'X-File-Name':encodeURIComponent(a.name),'X-Asset-Folder':folder},body:p.blob})).json();
          out.workspace.assets[i]={...a,driveFileId:uploaded.driveFileId};
        }
        await exclusive(async()=>{state.outbox=out;await persist();});
        const result=await(await request('/api/workspace',{method:'PUT',body:JSON.stringify({requestId:out.requestId,baseRevision:out.baseRevision,workspace:out.workspace})})).json();
        await exclusive(async()=>{
          state.baseRevision=result.revision;state.committedSeq=out.seq;state.outbox=null;
          for(const a of state.working.assets) { const remote=result.assets.find(x=>x.id===a.id&&x.sha256===a.sha256);if(remote)a.driveFileId=remote.driveFileId; }
          if(state.seq===out.seq)state.working=structuredClone(result);
          error='';await persist();
        });
      }catch(e){error=e.status===409?'Có thay đổi từ thiết bị khác. Bản nháp đã giữ lại; xuất bản nháp rồi tải Drive để tiếp tục.':`${e.message} Bản nháp đã giữ trên thiết bị; bấm Đồng bộ lại.`;update();throw e;}
      finally{syncTask=null;if(!error&&state.seq>state.committedSeq)schedule();}
    })();return syncTask;
  }
  async function exportBackup() {
    await localTail;
    const photos=await Promise.all(api.photos().map(async p=>({id:p.id,name:p.name,type:p.blob.type,created:p.created,data:await toDataURL(p.blob)})));
    const payload={format:'daily-gent-cloud-backup',version:4,created:new Date().toISOString(),workspace:state.working,photos};
    api.download(new Blob([JSON.stringify(payload)],{type:'application/json'}),`daily-gent-cloud-${new Date().toISOString().slice(0,10)}.json`);
  }
  async function reloadDrive() {
    await syncTask?.catch(()=>{});
    const w=await(await request('/api/workspace')).json();validateCloudSnapshot(w);
    await exclusive(async()=>{vault.lock();forgotten.clear();await api.apply(w);state={baseRevision:w.revision,working:w,seq:0,committedSeq:0,outbox:null};error='';await persist();});api.render();
  }
  function panel() {
    if(!enabled || !ready)return '';
    const pending=state.seq-state.committedSeq;
    return `<section class="cloud-strip" aria-label="Đồng bộ cloud"><div><b data-cloud-status>${esc(label())}</b><small data-cloud-vault>${vault.unlocked?'Kho đã mở khóa':'Kho đang khóa'}</small></div><div class="flex"><span class="small-muted">Drive · revision ${state.baseRevision}${pending?' · có bản nháp':''}</span><button class="btn small" data-nav="cloud">Quản lý cloud</button></div></section>`;
  }
  function page() {
    const w=state.working,unconfirmed=w.characters.profiles.flatMap(p=>p.refs).filter(r=>r.origin==='original'&&!r.identityConfirmed).length;
    return `<div class="page-intro"><div><div class="eyebrow">YOUR PRIVATE CLOUD</div><h1>Một studio. Mọi thiết bị.</h1><p>Google Drive giữ bản chính. Bản nháp trên thiết bị chờ ghi và đọc xác minh trước khi báo đồng bộ.</p></div><button class="btn primary" id="cloud-sync">Đồng bộ lại</button></div><div class="stats">${[[w.projects.filter(p=>p.status==='review').length,'Chờ duyệt'],[unconfirmed,'Identity chờ xác nhận'],[state.seq-state.committedSeq,'Thay đổi chờ đồng bộ'],[Object.keys(w.vault?.records || {}).length,'Vector đã mã hóa']].map(([n,t])=>`<div class="stat"><div><div class="stat-label">${t}</div><div class="stat-number">${n}</div></div></div>`).join('')}</div><div class="cloud-grid"><section class="panel"><div class="eyebrow">GOOGLE DRIVE</div><h2 data-cloud-status>${esc(label())}</h2><p class="section-sub">${esc(session.ownerEmail)} · revision ${state.baseRevision}</p><p class="cloud-error" data-cloud-error role="status">${esc(error)}</p>${info?.drive?`<a class="btn small" href="${esc(info.drive.url)}" target="_blank" rel="noopener noreferrer">Mở kho Drive</a><p class="section-sub">${info.drive.storageQuota?.usage?`${(Number(info.drive.storageQuota.usage)/1024**3).toFixed(2)} GB đã dùng trên tài khoản`:''}${info.drive.storageQuota?.limit?` / ${(Number(info.drive.storageQuota.limit)/1024**3).toFixed(1)} GB`:''}</p>`:'<button class="btn small" id="cloud-refresh">Kiểm tra Drive & dung lượng</button>'}<div class="section-divider"></div><h3>Khi có thay đổi từ thiết bị khác</h3><p class="section-sub">Xuất bản nháp có ảnh và vector mã hóa trước khi tải bản chính từ Drive. Không tự ghi đè thay đổi của thiết bị khác.</p><div class="backup-actions"><button class="btn small" id="cloud-export">Xuất bản nháp mã hóa</button><button class="btn small" id="cloud-reload">Xuất bản nháp & tải Drive</button></div></section><section class="panel"><div class="eyebrow">CHARACTER VAULT</div><h2 data-cloud-vault>${vault.unlocked?'Kho đã mở khóa':'Kho đang khóa'}</h2><p class="section-sub">Ảnh gốc và ghi chú lưu riêng. Chỉ vector identity đã xác nhận được mã hóa bằng mật khẩu trên trình duyệt; máy chủ không giữ khóa giải mã khuôn mặt.</p>${vault.unlocked?'<button class="btn small" id="vault-lock">Khóa kho ngay</button>':`<form id="vault-form"><div class="field"><label for="vault-password">${w.vault?'Mật khẩu kho':'Tạo mật khẩu kho'} · ít nhất 12 ký tự</label><input type="password" id="vault-password" minlength="12" autocomplete="${w.vault?'current-password':'new-password'}" required></div>${!w.vault?'<div class="field"><label for="vault-confirm">Nhập lại mật khẩu</label><input type="password" id="vault-confirm" minlength="12" autocomplete="new-password" required></div>':''}<button class="btn primary small">${w.vault?'Mở khóa trên thiết bị này':'Tạo kho mã hóa'}</button></form>`}<p class="section-sub" style="margin-top:18px">Mật khẩu chỉ nằm trong phiên này. Quên mật khẩu: đặt lại kho, sau đó trích xuất lại đặc trưng từ ảnh gốc.</p><button class="text-btn danger" id="vault-reset">Đặt lại kho đặc trưng</button><div class="section-divider"></div><h3>Phân vai ảnh trước khi tạo</h3><p class="section-sub">Identity = ảnh gốc đã xác nhận. Pose chỉ xuất khung xương thân người; style/nội dung xuất mô tả. Mặt trong ảnh ref không vào kho identity.</p><button class="btn small" data-nav="references">Quản lý vai trò ảnh</button></section></div><section class="panel" style="margin-top:24px"><h3>Kết nối đang dùng</h3><p class="section-sub">Cloud backend đang chạy theo phiên · Drive ${info?'đã kiểm tra':'chờ kiểm tra'} · Magnific qua workflow riêng tư · Training riêng chưa kết nối.</p><div class="backup-actions"><button class="btn small" data-restore>Nhập bản sao lưu</button><button class="btn small" id="cloud-logout">Đăng xuất studio</button></div></section>`;
  }
  function bind() {
    const action=(selector,fn)=>document.querySelector(selector)?.addEventListener('click',async()=>{try{await fn();}catch(e){api.toast(e.message);}});
    action('#cloud-sync',async()=>{await sync();api.render();api.toast('Đã ghi và đọc xác minh trên Drive.');});
    action('#cloud-refresh',async()=>{info=await(await request('/api/dashboard')).json();api.render();});
    action('#cloud-export',exportBackup);
    action('#cloud-reload',async()=>{await exportBackup();await reloadDrive();});
    action('#vault-lock',async()=>{vault.lock();await api.characters(stripVectors(api.characterState()));api.render();});
    action('#vault-reset',()=>{
      api.dialog('Đặt lại kho đặc trưng', '<p class="section-sub">Vector trong kho hiện tại sẽ bị bỏ khỏi workspace đang dùng. Ảnh gốc giữ nguyên để phân tích lại. Các bản sao lưu cũ vẫn chứa ciphertext.</p>', '<button class="btn danger" id="confirm-vault-reset">Đặt lại kho</button>');
      action('#confirm-vault-reset',async()=>{await exportBackup();await exclusive(async()=>{vault.lock();state.working.vault=null;state.working.characters=stripVectors(state.working.characters);await api.characters(state.working.characters);await mark();});api.closeDialog();api.render();});
    });
    document.querySelector('#vault-form')?.addEventListener('submit',async e=>{
      e.preventDefault();const input=document.querySelector('#vault-password'),password=input.value;input.value='';
      try {
        const confirm=document.querySelector('#vault-confirm');if(confirm&&confirm.value!==password)throw new Error('Hai mật khẩu chưa khớp.');if(confirm)confirm.value='';
        await exclusive(async()=>{if(state.working.vault)await vault.unlock(password,state.working.vault);else{state.working.vault=await vault.create(password);await mark();}await api.characters(await vault.hydrate(state.working.characters,state.working.vault));});api.render();
      }catch(err){vault.lock();api.toast(err.message);}
    });
    action('#cloud-logout',async()=>{await request('/api/logout',{method:'POST'});vault.lock();location.reload();});
    update();
  }
  return {
    enabled,get ready(){return ready;},get authenticated(){return !!session?.authenticated;},get unlocked(){return vault.unlocked;},
    async init(){if(!enabled)return;try{session=await(await request('/api/session')).json();}catch(e){session={configured:false,authenticated:false,missing:[]};error=e.message;}},
    gate(){
      document.querySelector('#app').innerHTML=`<div class="cloud-gate"><div class="eyebrow">DAILY GENT · CLOUD STUDIO</div><h1>Studio của bạn,<br>trên cloud.</h1><p>Ảnh thật. Phong cách riêng. Nội dung tiếng Việt và bộ nhớ nhân vật được phân vai rõ ràng.</p><section class="panel"><span class="badge ${session.configured?'approved':'review'}">${session.configured?'Sẵn sàng kết nối Google':'Cần cấu hình OAuth'}</span><h2>${session.configured?'Kết nối kho riêng của bạn.':'Hoàn tất kết nối Google Drive.'}</h2><p class="section-sub">${session.configured?`Đăng nhập bằng ${esc(session.ownerEmail)}. App chỉ dùng các file Drive được tạo hoặc cấp quyền cho Daily Gent.`:'App cloud đã chạy. Cấu hình bí mật OAuth Web Client trong môi trường để bật đăng nhập và đồng bộ thật.'}</p>${session.configured?'<a class="btn primary" href="/auth/google">Kết nối Google Drive</a>':`<ol class="cloud-steps"><li>Mở <b>Edit Environment → Secrets / Environment variables</b>, nhập <code>GOOGLE_CLIENT_ID</code> và <code>GOOGLE_CLIENT_SECRET</code>.</li><li>Đặt <code>PUBLIC_BASE_URL</code> bằng URL HTTP Preview thật của cổng 3000.</li><li>Trong Google Cloud Console, thêm redirect URI: <code>PUBLIC_BASE_URL/auth/google/callback</code> (thay bằng URL thật).</li><li>Áp dụng cấu hình rồi khởi động lại <code>npm run start:cloud</code>.</li></ol><small>Không gửi Client Secret, mật khẩu kho hoặc token trong chat.</small>`}<p class="cloud-error">${esc(error)}</p></section><div class="cloud-gate-foot">Nam tính · Old money · Tiếng Việt<br>Google Drive là kho chính · Vector mã hóa trên trình duyệt</div></div>`;
    },
    async attach(callbacks) {
      api=callbacks;const cached=await api.get('cloud-state');
      try {
        const remote=await(await request('/api/workspace')).json();
        state=cached&&(cached.seq>cached.committedSeq||cached.outbox)?cached:{baseRevision:remote.revision,working:remote,seq:0,committedSeq:0,outbox:null};
        if(cached&&state===cached&&remote.revision!==state.baseRevision)error='Có bản mới trên Drive. Bản nháp của thiết bị này đã được giữ lại.';
      }catch(e){if(!cached)throw e;state=cached;error=`${e.message} Đang dùng bản cache trên thiết bị.`;}
      validateCloudSnapshot(state.working,{pendingAssets:true});await api.apply(state.working);ready=true;await persist();
      if(state.seq>state.committedSeq)schedule();
      window.addEventListener('online',()=>sync().catch(()=>{}));
      window.addEventListener('beforeunload',e=>{if(state.seq>state.committedSeq){e.preventDefault();e.returnValue='';}});
    },
    async setMeta(key,value) {
      if(!ready)return value;
      return exclusive(async()=>{
        let stored=structuredClone(value);
        if(key==='characters') { const sealed=await vault.seal(value,state.working.vault,[...forgotten]);state.working.vault=sealed.vault;stored=sealed.characters;forgotten.clear(); }
        state.working[key]=stored;await photosChanged();await mark();return stored;
      });
    },
    async touchPhotos(){if(ready)await exclusive(async()=>{await photosChanged();await mark();});},
    forgetVectors(profileId){forgotten.add(profileId);},
    panel,page,bind,update,sync,exportBackup,
    async importBackup(data) {
      if(data?.format!=='daily-gent-cloud-backup'||data.version!==4||!Array.isArray(data.photos)||data.photos.length>100||!data.workspace||data.workspace.version!==4)throw new Error('Bản sao lưu cloud không hợp lệ.');
      const w=structuredClone(data.workspace),parsed=[];
      if(!Array.isArray(w.assets)||w.assets.length!==data.photos.length||!Array.isArray(w.projects)||w.projects.length>500||!w.projects.every(validateProject))throw new Error('Workspace sao lưu không hợp lệ.');
      for(const p of data.photos){if(typeof p.data!=='string'||!/^data:image\/(jpeg|png|webp);base64,/.test(p.data))throw new Error('Ảnh sao lưu không hợp lệ.');const blob=await(await fetch(p.data)).blob();const a=w.assets.find(a=>a.id===p.id);if(!a||blob.size>12*1024*1024||await hashPhoto(blob)!==a.sha256)throw new Error('Hash ảnh sao lưu không khớp.');parsed.push({id:p.id,name:String(p.name).slice(0,200),type:blob.type,created:p.created,blob});a.driveFileId=null;}
      if(!validateCharacters(w.characters,new Set(parsed.map(p=>p.id)))||w.projects.some(p=>p.assetId&&!parsed.some(x=>x.id===p.assetId)))throw new Error('Sai vai trò hoặc thiếu ảnh nhân vật.');
      validateCloudSnapshot(w,{pendingAssets:true});await verifyRolePhotoHashes(w.characters,parsed);
      await exportBackup();
      await syncTask?.catch(()=>{});
      await exclusive(async()=>{vault.lock();w.characters=stripVectors(w.characters);await api.apply(w,parsed);state.working=w;state.outbox=null;await mark();});api.render();
    }
  };
}
