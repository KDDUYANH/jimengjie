// Magnific API adapter (server-to-server). Source: https://docs.magnific.com (read 2026-12-02).
// Auth header x-magnific-api-key; every task costs credits, so a task is only created on an explicit,
// owner-confirmed request. The key never leaves this module and is never written to responses or logs.
import {randomUUID} from 'node:crypto';
import {httpError} from './security.js';
export const MAGNIFIC_API='https://api.magnific.com';
export const TERMINAL=['COMPLETED','FAILED'];
const clamp=(v,min,max,fallback)=>{const n=Number(v);return Number.isFinite(n)?Math.min(max,Math.max(min,Math.round(n))):fallback;};
const pick=(v,allowed,fallback)=>allowed.includes(v)?v:fallback;
const PORTRAIT_SIZES={'3:4':[960,1280],'9:16':[810,1440],'4:5':[1152,1440],'1:1':[1024,1024]};
export const KINDS={
  'upscale-precision':{path:'/v1/ai/image-upscaler-precision',label:'Upscaler Precision',note:'Tăng độ phân giải trung thực, không bịa chi tiết. Hợp với ảnh đã duyệt trước khi xuất.',identityOnly:false,
    body:(o,image)=>({image,sharpen:clamp(o.sharpen,0,100,50),smart_grain:clamp(o.smartGrain,0,100,7),ultra_detail:clamp(o.ultraDetail,0,100,30),filter_nsfw:false})},
  'upscale-creative':{path:'/v1/ai/image-upscaler',label:'Upscaler Creative',note:'Có thể thêm chi tiết; giữ resemblance cao để không đổi nét mặt.',identityOnly:false,
    body:(o,image)=>({image,scale_factor:pick(o.scale,['2x','4x','8x','16x'],'2x'),optimized_for:pick(o.optimizedFor,['standard','soft_portraits','hard_portraits','films_n_photography'],'soft_portraits'),creativity:clamp(o.creativity,-10,10,0),hdr:clamp(o.hdr,-10,10,0),resemblance:clamp(o.resemblance,-10,10,3),fractality:0,engine:'automatic',...(String(o.prompt||'').trim()?{prompt:String(o.prompt).slice(0,1000)}:{})})},
  'portrait':{path:'/v1/ai/text-to-image/flux-2-pro',label:'Flux 2 Pro · ảnh identity',note:'Ảnh chuẩn gốc làm input_image, pose/style/nội dung đi bằng văn bản. Không phải workflow Nano Banana riêng tư.',identityOnly:true,
    body:(o,image)=>{const [width,height]=PORTRAIT_SIZES[o.ratio]||PORTRAIT_SIZES['3:4'];const prompt=String(o.prompt||'').trim();if(prompt.length<20)throw httpError(400,'Thiếu mô tả pose/style/nội dung cho ảnh.','PROMPT_REQUIRED');return {prompt:prompt.slice(0,4000),input_image:image,width,height,prompt_upsampling:false};}}
};
export function imageType(bytes){
  if(!Buffer.isBuffer(bytes)||bytes.length<12)return null;
  if(bytes.subarray(0,3).equals(Buffer.from([255,216,255])))return 'image/jpeg';
  if(bytes.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10])))return 'image/png';
  if(bytes.subarray(0,4).toString()==='RIFF'&&bytes.subarray(8,12).toString()==='WEBP')return 'image/webp';
  return null;
}
export class MagnificClient {
  constructor({apiKey='',fetch=globalThis.fetch,base=MAGNIFIC_API}={}) { this.key=String(apiKey||'').trim();this.fetch=fetch;this.base=base; }
  get configured() { return this.key.length>0; }
  async call(path,{method='GET',json}={}) {
    if (!this.configured) throw httpError(503,'Chưa cấu hình MAGNIFIC_API_KEY.','MAGNIFIC_NOT_CONFIGURED');
    let r;
    try { r=await this.fetch(`${this.base}${path}`,{method,headers:{'x-magnific-api-key':this.key,...(json?{'Content-Type':'application/json'}:{})},body:json?JSON.stringify(json):undefined,signal:AbortSignal.timeout(60000)}); }
    catch { throw httpError(502,'Không kết nối được api.magnific.com. Kiểm tra mạng rồi thử lại.','MAGNIFIC_NETWORK'); }
    let body=null;try{body=await r.json();}catch{}
    if (!r.ok) {
      // Provider bodies can echo request data; only parameter names are surfaced.
      if (r.status===401||r.status===403) throw httpError(502,'Magnific từ chối API key hoặc quyền của key. Kiểm tra MAGNIFIC_API_KEY.','MAGNIFIC_AUTH');
      if (r.status===400) { const names=[].concat(body?.invalid_params||[]).map(p=>typeof p==='string'?p:p?.name||p?.field).filter(Boolean);throw httpError(400,`Magnific từ chối tham số${names.length?`: ${names.join(', ')}`:''}.`,'MAGNIFIC_PARAMS'); }
      if (r.status===429) throw httpError(429,'Magnific đang giới hạn tốc độ. Thử lại sau ít phút.','MAGNIFIC_RATE_LIMIT');
      throw httpError(502,'Magnific chưa xử lý được yêu cầu. Thử lại sau.',`MAGNIFIC_${r.status}`);
    }
    return body?.data||body||{};
  }
  async create(kind,options={},imageBase64) {
    const spec=KINDS[kind];if(!spec)throw httpError(400,'Loại tác vụ Magnific không hợp lệ.','MAGNIFIC_KIND');
    const task=await this.call(spec.path,{method:'POST',json:spec.body(options||{},imageBase64)});
    if (typeof task.task_id!=='string') throw httpError(502,'Magnific không trả task_id.','MAGNIFIC_TASK');
    return {taskId:task.task_id,status:task.status||'CREATED'};
  }
  async status(kind,taskId) {
    const spec=KINDS[kind];if(!spec||!/^[a-zA-Z0-9-]+$/.test(taskId))throw httpError(400,'Tác vụ không hợp lệ.','MAGNIFIC_TASK');
    const t=await this.call(`${spec.path}/${encodeURIComponent(taskId)}`);
    return {status:['CREATED','IN_PROGRESS','COMPLETED','FAILED'].includes(t.status)?t.status:'IN_PROGRESS',generated:[].concat(t.generated||[]).filter(u=>typeof u==='string'&&/^https:\/\//.test(u))};
  }
}
// Job index lives in the SQLite cache. It is operational state, not studio content: Drive stays the primary store for images.
export function magnificJobs(store) {
  const all=()=>store.get('magnificJobs')||[];
  const save=list=>store.set('magnificJobs',list.slice(-50));
  return {
    list(){return all().slice().reverse();},
    get(id){return all().find(j=>j.id===id)||null;},
    add({kind,assetId,taskId,status,options}){const now=new Date().toISOString();const job={id:randomUUID(),kind,label:KINDS[kind].label,assetId,taskId,status,ratio:options?.ratio||null,generated:[],imported:false,charge:'incurred',created:now,updated:now};save([...all(),job]);return job;},
    update(id,patch){const list=all();const i=list.findIndex(j=>j.id===id);if(i<0)return null;list[i]={...list[i],...patch,updated:new Date().toISOString()};save(list);return list[i];}
  };
}
export function identityAssetAllowed(workspace,assetId) {
  const c=workspace.characters;
  if ((c.references||[]).some(r=>r.photoId===assetId)) return false;
  return c.profiles.some(p=>p.anchorId===assetId&&p.refs.some(r=>r.photoId===assetId&&r.origin==='original'&&r.identityConfirmed===true));
}
