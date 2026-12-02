import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {openStore} from '../server/store.js';
import {serverCipher,hash} from '../server/security.js';
import {WorkspaceService} from '../server/workspace.js';
import {emptyWorkspace} from '../server/drive.js';
import {createApp} from '../server/app.js';
import {MagnificClient,identityAssetAllowed,imageType,KINDS} from '../server/magnific.js';

const JPEG=Buffer.concat([Buffer.from([255,216,255,224]),Buffer.alloc(64,1)]);
const PNG=Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),Buffer.alloc(64,2)]);
function workspace() {
  const w=emptyWorkspace();
  w.assets=[
    {id:'anchor',name:'anchor.jpg',mimeType:'image/jpeg',size:JPEG.length,created:'2026-12-01',driveFileId:'d-anchor',sha256:hash(JPEG)},
    {id:'ref1',name:'ref.jpg',mimeType:'image/jpeg',size:JPEG.length,created:'2026-12-01',driveFileId:'d-ref',sha256:hash(JPEG)},
    {id:'gen1',name:'gen.png',mimeType:'image/png',size:PNG.length,created:'2026-12-01',driveFileId:'d-gen',sha256:hash(PNG)}
  ];
  w.characters={version:2,activeId:'kd',references:[{id:'r1',photoId:'ref1',role:'pose',note:'',enabled:true,sourceHash:hash(JPEG),profileId:null}],profiles:[{id:'kd',name:'kd',notes:'',wardrobe:'',avoid:'',revision:1,created:'2026-12-01',updated:'2026-12-01',anchorId:'anchor',history:[],refs:[
    {photoId:'anchor',origin:'original',identityConfirmed:true,sourceHash:hash(JPEG),pose:'front',approved:true,analysis:null,feedback:{verdict:'keep',notes:'',defects:[]}},
    {photoId:'gen1',origin:'generated',identityConfirmed:false,sourceHash:hash(PNG),pose:'unknown',approved:false,analysis:null,feedback:{verdict:'unreviewed',notes:'',defects:[]}}]}]};
  return w;
}
function fixture({apiKey='',provider}={}) {
  const dir=mkdtempSync(join(tmpdir(),'daily-gent-magnific-')),store=openStore(dir);
  const drive={current:workspace(),async read(){return structuredClone(this.current);},async write(w){this.current=w;return w;},async download(a){return a.id==='gen1'?PNG:JPEG;},async info(){return {};}};
  const calls=[];
  const magnific=new MagnificClient({apiKey,fetch:async(url,options={})=>{calls.push({url,options,body:options.body?JSON.parse(options.body):null});return provider(url,options,calls);}});
  const app=createApp({config:{baseUrl:'http://localhost:3000',ownerEmail:'owner@example.com',clientId:'f',clientSecret:'f'},store,cipher:serverCipher(dir),drive,service:new WorkspaceService(store,drive),magnific});
  store.saveSession(hash('s'),{email:'owner@example.com',csrf:'c'});
  return {store,drive,calls,app,cleanup(){store.close();rmSync(dir,{recursive:true,force:true});}};
}
async function serve(f,fn){const server=f.app.listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));const base=`http://127.0.0.1:${server.address().port}`;const h={cookie:'dg_session=s',origin:'http://localhost:3000','X-CSRF-Token':'c','Content-Type':'application/json'};try{await fn(base,h);}finally{await new Promise(r=>server.close(r));f.cleanup();}}

test('identity gate: only the confirmed original anchor may be sent as identity; refs and generated outputs are refused',()=>{
  const w=workspace();
  assert.equal(identityAssetAllowed(w,'anchor'),true);
  assert.equal(identityAssetAllowed(w,'ref1'),false);
  assert.equal(identityAssetAllowed(w,'gen1'),false);
  w.characters.profiles[0].refs[0].identityConfirmed=false;assert.equal(identityAssetAllowed(w,'anchor'),false);
  assert.equal(imageType(JPEG),'image/jpeg');assert.equal(imageType(PNG),'image/png');assert.equal(imageType(Buffer.from('not an image at all')),null);
  assert.throws(()=>KINDS.portrait.body({prompt:'short'},'x'),/Thiếu mô tả/);
});

test('without MAGNIFIC_API_KEY the status is honest and no job can be created',async()=>{
  const f=fixture({provider:()=>{throw new Error('must not be called');}});
  await serve(f,async(base,h)=>{
    const health=await(await fetch(base+'/api/health')).json();assert.equal(health.magnific,'private-workflow-handoff');
    const s=await(await fetch(base+'/api/magnific/status',{headers:h})).json();assert.equal(s.configured,false);assert.equal(s.directMcp,false);assert.deepEqual(s.jobs,[]);
    const r=await fetch(base+'/api/magnific/jobs',{method:'POST',headers:h,body:JSON.stringify({kind:'upscale-precision',assetId:'anchor',confirmCharge:true})});
    assert.equal(r.status,503);assert.equal((await r.json()).code,'MAGNIFIC_NOT_CONFIGURED');assert.equal(f.calls.length,0);
  });
});

test('jobs require explicit charge confirmation, owner session and CSRF; the key never appears in responses',async()=>{
  const f=fixture({apiKey:'secret-key-123',provider:()=>new Response(JSON.stringify({data:{task_id:'t-1',status:'CREATED'}}),{status:200,headers:{'content-type':'application/json'}})});
  await serve(f,async(base,h)=>{
    let r=await fetch(base+'/api/magnific/jobs',{method:'POST',headers:h,body:JSON.stringify({kind:'upscale-precision',assetId:'anchor'})});
    assert.equal(r.status,400);assert.equal((await r.json()).code,'CHARGE_CONFIRMATION');assert.equal(f.calls.length,0);
    r=await fetch(base+'/api/magnific/jobs',{method:'POST',headers:{...h,'X-CSRF-Token':'wrong'},body:JSON.stringify({kind:'upscale-precision',assetId:'anchor',confirmCharge:true})});assert.equal(r.status,403);
    r=await fetch(base+'/api/magnific/jobs',{method:'POST',headers:{'Content-Type':'application/json'},body:'{}'});assert.equal(r.status,401);
    r=await fetch(base+'/api/magnific/jobs',{method:'POST',headers:h,body:JSON.stringify({kind:'upscale-precision',assetId:'anchor',confirmCharge:true,options:{sharpen:999}})});
    assert.equal(r.status,200);const job=await r.json();assert.equal(job.taskId,'t-1');assert.equal(job.status,'CREATED');assert.equal(job.charge,'incurred');
    assert.ok(!JSON.stringify(job).includes('secret-key-123'));
    const call=f.calls[0];assert.equal(call.url,'https://api.magnific.com/v1/ai/image-upscaler-precision');assert.equal(call.options.headers['x-magnific-api-key'],'secret-key-123');
    assert.equal(call.body.image,JPEG.toString('base64'));assert.equal(call.body.sharpen,100,'out-of-range options are clamped');
    const s=await(await fetch(base+'/api/magnific/status',{headers:h})).json();assert.equal(s.configured,true);assert.equal(s.jobs.length,1);assert.ok(!JSON.stringify(s).includes('secret-key-123'));
  });
});

test('portrait jobs only accept the confirmed identity anchor and carry text-only pose/style/content',async()=>{
  const f=fixture({apiKey:'k',provider:()=>new Response(JSON.stringify({data:{task_id:'t-p',status:'IN_PROGRESS'}}),{status:200,headers:{'content-type':'application/json'}})});
  await serve(f,async(base,h)=>{
    const prompt='POSE / BODY ONLY: seated. STYLE: old money editorial. CONTENT: studio window light.';
    for(const assetId of ['ref1','gen1']){const r=await fetch(base+'/api/magnific/jobs',{method:'POST',headers:h,body:JSON.stringify({kind:'portrait',assetId,confirmCharge:true,options:{prompt}})});assert.equal(r.status,400,assetId);assert.equal((await r.json()).code,'IDENTITY_ONLY');}
    assert.equal(f.calls.length,0);
    const r=await fetch(base+'/api/magnific/jobs',{method:'POST',headers:h,body:JSON.stringify({kind:'portrait',assetId:'anchor',confirmCharge:true,options:{prompt,ratio:'9:16'}})});
    assert.equal(r.status,200);const body=f.calls[0].body;assert.equal(f.calls[0].url,'https://api.magnific.com/v1/ai/text-to-image/flux-2-pro');
    assert.equal(body.input_image,JPEG.toString('base64'));assert.equal(body.width,810);assert.equal(body.height,1440);assert.equal(body.input_image_2,undefined,'no reference images are sent');
  });
});

test('polling maps provider status, result proxy validates image bytes and provider errors stay generic',async()=>{
  let phase='running';
  const provider=(url)=>{
    if(url.endsWith('/t-2'))return new Response(JSON.stringify({data:phase==='running'?{task_id:'t-2',status:'IN_PROGRESS',generated:[]}:{task_id:'t-2',status:'COMPLETED',generated:['https://cdn.example.test/out.png','http://insecure.example.test/x.png']}}),{status:200,headers:{'content-type':'application/json'}});
    if(url.endsWith('/image-upscaler'))return new Response(JSON.stringify({data:{task_id:'t-2',status:'CREATED'}}),{status:200,headers:{'content-type':'application/json'}});
    return new Response(JSON.stringify({message:'Validation error',invalid_params:[{name:'scale_factor',reason:'bad'}],echo:'secret-key'}),{status:400,headers:{'content-type':'application/json'}});
  };
  const f=fixture({apiKey:'secret-key',provider});
  const realFetch=globalThis.fetch;
  globalThis.fetch=async(url,options)=>typeof url==='string'&&url.startsWith('https://cdn.example.test/')?new Response(phase==='bad'?Buffer.from('<html>not an image</html>'):PNG,{status:200}):realFetch(url,options);
  try {
    await serve(f,async(base,h)=>{
      const job=await(await fetch(base+'/api/magnific/jobs',{method:'POST',headers:h,body:JSON.stringify({kind:'upscale-creative',assetId:'gen1',confirmCharge:true,options:{scale:'4x'}})})).json();
      assert.equal(f.calls[0].body.scale_factor,'4x');assert.equal(f.calls[0].body.resemblance,3);
      let r=await fetch(base+`/api/magnific/jobs/${job.id}/result`,{headers:h});assert.equal(r.status,409);
      let j=await(await fetch(base+`/api/magnific/jobs/${job.id}`,{headers:h})).json();assert.equal(j.status,'IN_PROGRESS');
      phase='done';j=await(await fetch(base+`/api/magnific/jobs/${job.id}`,{headers:h})).json();assert.equal(j.status,'COMPLETED');assert.deepEqual(j.generated,['https://cdn.example.test/out.png'],'only https result URLs are kept');
      const before=f.calls.length;j=await(await fetch(base+`/api/magnific/jobs/${job.id}`,{headers:h})).json();assert.equal(f.calls.length,before,'terminal jobs are not polled again');
      r=await fetch(base+`/api/magnific/jobs/${job.id}/result`,{headers:h});assert.equal(r.status,200);assert.equal(r.headers.get('content-type').split(';')[0],'image/png');assert.equal(Buffer.from(await r.arrayBuffer()).equals(PNG),true);
      phase='bad';r=await fetch(base+`/api/magnific/jobs/${job.id}/result`,{headers:h});assert.equal(r.status,502);assert.equal((await r.json()).code,'MAGNIFIC_RESULT');
      r=await fetch(base+`/api/magnific/jobs/${job.id}/imported`,{method:'POST',headers:h,body:JSON.stringify({assetId:'gen1'})});assert.equal((await r.json()).imported,true);
      r=await fetch(base+'/api/magnific/jobs',{method:'POST',headers:h,body:JSON.stringify({kind:'upscale-precision',assetId:'anchor',confirmCharge:true})});
      assert.equal(r.status,400);const err=await r.json();assert.equal(err.code,'MAGNIFIC_PARAMS');assert.match(err.error,/scale_factor/);assert.ok(!JSON.stringify(err).includes('secret-key'));
    });
  } finally { globalThis.fetch=realFetch; }
});
