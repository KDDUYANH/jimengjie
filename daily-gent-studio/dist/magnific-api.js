// Magnific API panel. The browser never holds the API key: it asks the same-origin backend, which calls api.magnific.com
// with the key from the environment. A job is created only after the owner confirms the credit charge.
const $=(s,r=document)=>r.querySelector(s),$$=(s,r=document)=>[...r.querySelectorAll(s)];
const STATUS={CREATED:['review','Đã nhận'],IN_PROGRESS:['review','Đang xử lý'],COMPLETED:['approved','Hoàn tất'],FAILED:['blocked','Thất bại']};
export function createMagnificApi({esc,icon,toast,dialog,closeDialog,render,profile,photos,state,handoff,importFiles,cloud}) {
  let status=null,csrf='',loaded=false,busy=false,timer=null,kind='upscale-precision',assetId=null,ratio='3:4',scale='2x',lastError='';
  async function request(path,options={}) {
    const r=await fetch(path,{credentials:'same-origin',...options,headers:{...(options.body?{'Content-Type':'application/json'}:{}),'X-CSRF-Token':csrf,...options.headers}});
    if (!r.ok) { let body;try{body=await r.json();}catch{}throw new Error(body?.error || 'Không kết nối được Magnific API.'); }
    return r;
  }
  async function load() {
    if (!cloud) return;
    try { if (!csrf) { const s=await(await fetch('/api/session',{credentials:'same-origin'})).json();csrf=s.csrf || ''; } status=await(await request('/api/magnific/status')).json();lastError=''; }
    catch (e) { status={configured:false,jobs:[],kinds:[]};lastError=e.message; }
    loaded=true;
  }
  const spec=()=>status?.kinds?.find(k=>k.id===kind);
  function candidates() {
    const p=profile();
    if (spec()?.identityOnly) return p?.anchorId?photos().filter(x=>x.id===p.anchorId):[];
    const refs=new Set((state().references || []).map(r=>r.photoId));
    return photos().filter(x=>!refs.has(x.id));
  }
  function promptPreview() { try { const h=handoff();const ids=h.labels;return ['pose','style','content','memory'].map(k=>h.inputs[ids[k]]).join('\n\n'); } catch (e) { return ''; } }
  function inner() {
    if (!loaded) return `<div class="eyebrow">MAGNIFIC API</div><p class="section-sub">Đang kiểm tra cấu hình…</p>`;
    const list=candidates();if(!list.some(x=>x.id===assetId))assetId=list[0]?.id || null;
    const configured=!!status.configured,s=spec(),identity=!!s?.identityOnly,prompt=identity?promptPreview():'';
    const jobs=(status.jobs || []).slice(0,6);
    return `<div class="flex" style="justify-content:space-between;align-items:center"><div class="eyebrow">MAGNIFIC API</div><span class="badge ${configured?'approved':'blocked'}">${configured?'API đã cấu hình':'Chưa có API key'}</span></div>
<p class="section-sub">${configured?'Server gọi api.magnific.com bằng key trong môi trường. Mỗi tác vụ trừ credits tại Magnific và chỉ chạy khi bạn xác nhận.':'Đặt <code>MAGNIFIC_API_KEY</code> trong môi trường rồi khởi động lại server. Khi chưa có key, dùng gói handoff ở trên.'}${lastError?` <b>${esc(lastError)}</b>`:''}</p>
<div class="field"><label for="magnific-api-kind">Tác vụ</label><select id="magnific-api-kind">${(status.kinds || []).map(k=>`<option value="${k.id}" ${k.id===kind?'selected':''}>${esc(k.label)}</option>`).join('')}</select></div>
${s?`<p class="section-sub">${esc(s.note)}</p>`:''}
<div class="field"><label for="magnific-api-asset">${identity?'Ảnh identity (chỉ ảnh chuẩn gốc đã xác nhận)':'Ảnh nguồn'}</label><select id="magnific-api-asset" ${list.length?'':'disabled'}>${list.map(x=>`<option value="${x.id}" ${x.id===assetId?'selected':''}>${esc(x.name)}</option>`).join('') || '<option value="">Chưa có ảnh phù hợp</option>'}</select></div>
${identity?`<div class="field"><label for="magnific-api-ratio">Khung hình</label><select id="magnific-api-ratio">${['3:4','9:16','4:5','1:1'].map(r=>`<option ${r===ratio?'selected':''}>${r}</option>`).join('')}</select></div><div class="field"><label for="magnific-api-prompt">Mô tả gửi đi (từ POSE / STYLE / CONTENT / MEMORY)</label><textarea id="magnific-api-prompt" readonly rows="5">${esc(prompt || 'Hoàn thiện kiểm tra trước khi chuyển ở cột trái để tạo mô tả.')}</textarea></div>`:''}
${kind==='upscale-creative'?`<div class="field"><label for="magnific-api-scale">Hệ số phóng</label><select id="magnific-api-scale">${['2x','4x','8x','16x'].map(v=>`<option ${v===scale?'selected':''}>${v}</option>`).join('')}</select></div>`:''}
<button class="btn primary small" id="magnific-api-run" ${configured&&assetId&&!busy&&(!identity||prompt)?'':'disabled'}>${icon('spark')}${busy?'Đang gửi…':'Gửi tác vụ có phí'}</button>
<p class="section-sub">Kết quả chỉ vào kho đánh giá với vai trò generated; không vào identity hay training. Chi phí xem tại Magnific trước khi xác nhận.</p>
${jobs.length?`<div class="section-divider"></div><h3>Tác vụ gần đây</h3><ul class="magnific-jobs">${jobs.map(j=>{const [cls,label]=STATUS[j.status] || ['draft',j.status];return `<li><div><b>${esc(j.label)}</b><small>${esc(new Date(j.created).toLocaleString('vi-VN'))}${j.imported?' · đã nhập':''}</small></div><div class="flex"><span class="badge ${cls}">${label}</span>${j.status==='COMPLETED'&&!j.imported?`<button class="btn small" data-magnific-import="${j.id}">Nhập kết quả</button>`:''}</div></li>`;}).join('')}</ul>`:''}`;
  }
  function paint() { const node=$('#magnific-api-panel');if(!node)return;node.innerHTML=inner();wire(); }
  function active() { return (status?.jobs || []).some(j=>!['COMPLETED','FAILED'].includes(j.status)); }
  function poll() {
    clearInterval(timer);
    if (!active()) return;
    timer=setInterval(async()=>{
      if (!$('#magnific-api-panel')) { clearInterval(timer);return; }
      try { for (const j of status.jobs.filter(j=>!['COMPLETED','FAILED'].includes(j.status))) { const next=await(await request(`/api/magnific/jobs/${encodeURIComponent(j.id)}`)).json();Object.assign(j,next); } }
      catch (e) { lastError=e.message; }
      paint();if(!active())clearInterval(timer);
    },4000);
  }
  async function run() {
    const p=profile(),s=spec(),photo=photos().find(x=>x.id===assetId);
    if (!photo) throw new Error('Chọn ảnh nguồn.');
    const options=s.identityOnly?{prompt:promptPreview(),ratio}:kind==='upscale-creative'?{scale,optimizedFor:'soft_portraits',resemblance:3}:{};
    dialog('Xác nhận gửi tác vụ có phí',`<p class="section-sub"><b>${esc(s.label)}</b> cho <b>${esc(photo.name)}</b>${s.identityOnly?` · nhân vật <b>${esc(p?.name || '')}</b>`:''}.</p><p class="section-sub">Magnific sẽ trừ credits của tài khoản bạn theo bảng giá hiện hành. ${s.identityOnly?'Chỉ ảnh chuẩn gốc và văn bản mô tả được gửi; không gửi ảnh ref hay vector mặt.':'Ảnh gốc được gửi nguyên bản để giữ chất lượng.'}</p>`,'<button class="btn primary" id="magnific-api-confirm">Gửi và chấp nhận chi phí</button>');
    $('#magnific-api-confirm').onclick=async()=>{
      closeDialog();busy=true;paint();
      try { const job=await(await request('/api/magnific/jobs',{method:'POST',body:JSON.stringify({kind,assetId,options,confirmCharge:true})})).json();status.jobs.unshift(job);toast('Đã gửi tác vụ. Kết quả sẽ hiện ở đây khi Magnific xử lý xong.'); }
      catch (e) { lastError=e.message;toast(e.message); }
      busy=false;paint();poll();
    };
  }
  async function importJob(id) {
    const job=status.jobs.find(j=>j.id===id);if(!job)return;
    const r=await request(`/api/magnific/jobs/${encodeURIComponent(id)}/result`),blob=await r.blob();
    const ext=blob.type==='image/png'?'png':blob.type==='image/webp'?'webp':'jpg';
    const ids=await importFiles([new File([blob],`magnific-${job.label.toLowerCase().replace(/[^a-z0-9]+/g,'-')}-${job.created.slice(0,10)}.${ext}`,{type:blob.type})]);
    if (!ids.length) throw new Error('Không nhập được ảnh kết quả.');
    Object.assign(job,await(await request(`/api/magnific/jobs/${encodeURIComponent(id)}/imported`,{method:'POST',body:JSON.stringify({assetId:ids[0]})})).json());
    toast('Đã nhập kết quả để đánh giá. Không đưa vào bộ identity.');render();
  }
  function wire() {
    const guard=fn=>async e=>{try{await fn(e);}catch(err){toast(err.message || 'Magnific API lỗi.');}};
    $('#magnific-api-kind')?.addEventListener('change',e=>{kind=e.target.value;paint();});
    $('#magnific-api-asset')?.addEventListener('change',e=>{assetId=e.target.value;});
    $('#magnific-api-ratio')?.addEventListener('change',e=>{ratio=e.target.value;});
    $('#magnific-api-scale')?.addEventListener('change',e=>{scale=e.target.value;});
    $('#magnific-api-run')?.addEventListener('click',guard(run));
    for (const b of $$('[data-magnific-import]')) b.addEventListener('click',guard(()=>importJob(b.dataset.magnificImport)));
  }
  return {
    panel(){ return cloud?`<section class="panel" id="magnific-api-panel">${inner()}</section>`:''; },
    async bind(){ if(!cloud)return; if(!loaded)await load(); paint();poll(); },
    refreshPrompt(){ if(spec()?.identityOnly)paint(); }
  };
}
