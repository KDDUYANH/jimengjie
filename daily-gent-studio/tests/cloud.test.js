import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync,statSync,readFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {openStore} from '../server/store.js';
import {serverCipher,hash} from '../server/security.js';
import {WorkspaceService,validateWorkspace} from '../server/workspace.js';
import {emptyWorkspace,DriveStore} from '../server/drive.js';
import {createApp} from '../server/app.js';
import {createVault,stripVectors,KDF_ITERATIONS} from '../dist/vault.js';
import {FACE_MODEL} from '../dist/character-core.js';

const vector=Array.from({length:1024},(_,i)=>i===0?1:0.01);
function characters() {
  return {version:2,activeId:'kd',references:[],profiles:[{id:'kd',name:'kd',notes:'',wardrobe:'black',avoid:'',revision:1,created:'2026-11-30',updated:'2026-11-30',anchorId:'photo1',history:[],refs:[{photoId:'photo1',origin:'original',identityConfirmed:true,sourceHash:'a'.repeat(64),pose:'front',approved:true,feedback:{verdict:'keep',notes:'',defects:[]},analysis:{model:FACE_MODEL,hash:'a'.repeat(64),width:600,height:800,faceCount:1,flags:[],at:'2026-11-30',embedding:vector}}]}]};
}
function workspace() {
  return {...emptyWorkspace(),characters:stripVectors(characters()),assets:[{id:'photo1',name:'original.jpg',mimeType:'image/jpeg',size:100,created:'2026-11-30',driveFileId:'drive1',sha256:'a'.repeat(64)}]};
}
class FakeDrive {
  current=emptyWorkspace(); writes=0; fail=false; loseReply=false;quota=false;
  async read(){if(this.fail)throw Object.assign(new Error('offline'),{status:503});return structuredClone(this.current);}
  async write(w){if(this.fail)throw new Error('offline');if(this.quota)throw Object.assign(new Error('quota'),{status:403});this.current=structuredClone(w);this.writes++;if(this.loseReply){this.loseReply=false;throw new Error('lost response');}return this.read();}
  async info(){return {folderId:'root',url:'https://drive.google.com/drive/folders/root',storageQuota:{usage:'100',limit:'1000'}};}
}
function fixture(){const dir=mkdtempSync(join(tmpdir(),'daily-gent-test-')),store=openStore(dir),drive=new FakeDrive();return {dir,store,drive,service:new WorkspaceService(store,drive),cleanup(){this.store.close();rmSync(dir,{recursive:true,force:true});}};}

test('vault uses fixed strong KDF, rejects wrong password and tampered AAD/ciphertext',async()=>{
 const vault=createVault(),data=await vault.create('correct horse battery staple');assert.equal(data.kdf.iterations,KDF_ITERATIONS);
 const sealed=await vault.seal(characters(),data);assert.equal(sealed.characters.profiles[0].refs[0].analysis.embedding,undefined);
 assert.ok(!JSON.stringify(sealed).includes('"embedding"'));const records=Object.values(sealed.vault.records);assert.equal(records.length,1);
 vault.lock();await assert.rejects(vault.unlock('wrong password 1234',sealed.vault),/Sai mật khẩu/);assert.equal(vault.unlocked,false);
 await vault.unlock('correct horse battery staple',sealed.vault);assert.deepEqual((await vault.hydrate(sealed.characters,sealed.vault)).profiles[0].refs[0].analysis.embedding,vector);
 const tampered=structuredClone(sealed.vault);Object.values(tampered.records)[0].revision++;await assert.rejects(vault.hydrate(sealed.characters,tampered));
 const bad=structuredClone(sealed.vault);Object.values(bad.records)[0].ciphertext='AAAA'+Object.values(bad.records)[0].ciphertext.slice(4);await assert.rejects(vault.hydrate(sealed.characters,bad));
 const again=await vault.seal(characters(),sealed.vault);assert.notEqual(Object.values(again.vault.records)[0].iv,records[0].iv);
});
test('locked metadata edits preserve ciphertext; forget, removed identity and ref roles prune vectors',async()=>{
 const vault=createVault(),initial=await vault.create('correct horse battery staple'),sealed=await vault.seal(characters(),initial);vault.lock();
 const meta=structuredClone(sealed.characters);meta.profiles[0].notes='new note';meta.profiles[0].revision++;
 assert.deepEqual((await vault.seal(meta,sealed.vault)).vault.records,sealed.vault.records);
 assert.deepEqual((await vault.seal(meta,sealed.vault,['kd'])).vault.records,{});
 meta.profiles[0].refs[0].identityConfirmed=false;assert.deepEqual((await vault.seal(meta,sealed.vault)).vault.records,{});
 await assert.rejects(vault.seal(characters(),sealed.vault),/mở khóa/);
 const generated=characters();generated.profiles[0].refs[0].origin='generated';assert.deepEqual((await vault.seal(generated,sealed.vault)).vault.records,{});
});
test('workspace refuses plaintext descriptors, mismatched photo hashes and vector/context role collision',async()=>{
 const w=workspace();assert.equal(validateWorkspace(w),true);
 const raw=workspace();raw.characters=characters();assert.throws(()=>validateWorkspace(raw),/không hợp lệ/);
 const bad=workspace();bad.assets[0].sha256='b'.repeat(64);assert.throws(()=>validateWorkspace(bad));
 const vault=createVault(),data=await vault.create('correct horse battery staple'),sealed=await vault.seal(characters(),data);
 w.vault=sealed.vault;assert.equal(validateWorkspace(w),true);
 w.characters.profiles[0].refs[0].identityConfirmed=false;w.characters.profiles[0].anchorId=null;assert.throws(()=>validateWorkspace(w));
});
test('Drive commits are idempotent, serialized and reject stale devices without losing their drafts',async()=>{
 const f=fixture();try{
 const payload={requestId:'request1',baseRevision:0,workspace:emptyWorkspace()};const result=await f.service.commit(payload);assert.equal(result.revision,1);
 assert.deepEqual(await f.service.commit(payload),result);assert.equal(f.drive.writes,1);
 await assert.rejects(f.service.commit({...payload,workspace:{...emptyWorkspace(),brand:{name:'changed'}}}),e=>e.code==='REQUEST_REUSED');
 const results=await Promise.allSettled(['device1','device2'].map(requestId=>f.service.commit({requestId,baseRevision:1,workspace:{...emptyWorkspace(),brand:{name:requestId}}})));
 assert.equal(results.filter(r=>r.status==='fulfilled').length,1);assert.equal(results.filter(r=>r.status==='rejected'&&r.reason.status===409).length,1);assert.equal(f.drive.current.revision,2);
 }finally{f.cleanup();}
});
test('lost Drive response reconciles on restart and quota/offline failure never marks synced',async()=>{
 const f=fixture();try{
 const payload={requestId:'recoverable',baseRevision:0,workspace:emptyWorkspace()};f.drive.loseReply=true;
 await assert.rejects(f.service.commit(payload));assert.equal(f.store.operation(payload.requestId).status,'pending');
 f.store.close();f.store=openStore(f.dir);f.service=new WorkspaceService(f.store,f.drive);
 const recovered=await f.service.commit(payload);assert.equal(recovered.revision,1);assert.equal(f.drive.writes,1);assert.equal(f.store.operation(payload.requestId).status,'done');
 f.drive.fail=true;await assert.rejects(f.service.commit({requestId:'offline',baseRevision:1,workspace:emptyWorkspace()}));assert.equal(f.store.get('workspaceCache').revision,1);
 f.drive.fail=false;f.drive.quota=true;const queued={requestId:'quota',baseRevision:1,workspace:emptyWorkspace()};await assert.rejects(f.service.commit(queued),e=>e.status===403);assert.equal(f.store.operation('quota').status,'pending');assert.equal(f.store.get('workspaceCache').revision,1);f.drive.quota=false;assert.equal((await f.service.commit(queued)).revision,2);
 }finally{f.cleanup();}
});
test('server requires owner session, exact origin and CSRF; OAuth state and runtime remain explicit',async()=>{
 const f=fixture(),config={port:3000,baseUrl:'https://studio.test',clientId:'client',clientSecret:'test-only',ownerEmail:'owner@example.com'};
 const app=createApp({...f,config,cipher:serverCipher(f.dir)}),server=app.listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));const base=`http://127.0.0.1:${server.address().port}`;
 try{
 assert.equal((await fetch(`${base}/api/workspace`)).status,401);
 f.store.saveSession(hash('other'),{email:'other@example.com',csrf:'csrf'});
 assert.equal((await fetch(`${base}/api/workspace`,{headers:{Cookie:'dg_session=other'}})).status,401);
 f.store.saveSession(hash('owner'),{email:config.ownerEmail,csrf:'csrf'});
 const headers={Cookie:'dg_session=owner','Content-Type':'application/json','X-CSRF-Token':'csrf',Origin:config.baseUrl};
 assert.equal((await fetch(`${base}/api/workspace`,{headers})).status,200);
 assert.equal((await fetch(`${base}/api/workspace`,{method:'PUT',headers:{...headers,Origin:'https://attacker.test'},body:'{}'})).status,403);
 assert.equal((await fetch(`${base}/api/workspace`,{method:'PUT',headers:{...headers,'X-CSRF-Token':'wrong'},body:'{}'})).status,403);
 assert.equal((await fetch(`${base}/auth/google/callback?state=forged&code=forged`)).status,400);
 const start=await fetch(`${base}/auth/google`,{redirect:'manual'});assert.equal(start.status,302);assert.match(start.headers.get('location'),/drive.file/);assert.match(start.headers.get('location'),/code_challenge_method=S256/);assert.ok(!start.headers.get('location').includes(config.clientSecret));
 assert.match(await(await fetch(`${base}/runtime.js`)).text(),/= true/);
 const html=await(await fetch(base)).text();assert.ok(html.includes('/runtime.js'));assert.ok(!html.includes(config.clientSecret));
 const img=await fetch(`${base}/api/media/photo1`,{method:'POST',headers:{...headers,'Content-Type':'image/jpeg'},body:'not-image'});assert.equal(img.status,400);
 assert.equal((await fetch(`${base}/api/media/foreign`,{headers})).status,404);
 const logout=await fetch(`${base}/api/logout`,{method:'POST',headers});assert.equal(logout.status,200);assert.equal((await fetch(`${base}/api/workspace`,{headers})).status,401);
 const cipher=serverCipher(f.dir),secret=cipher.encrypt({refresh_token:'private-token'});f.store.set('googleTokens',secret);assert.equal(cipher.decrypt(secret).refresh_token,'private-token');assert.ok(!readFileSync(join(f.dir,'cache.sqlite')).includes('private-token'));assert.equal(statSync(join(f.dir,'server.key')).mode&0o777,0o600);
 }finally{await new Promise(r=>server.close(r));f.cleanup();}
});
test('unconfigured cloud is runnable but does not pretend Drive is connected',async()=>{
 const f=fixture(),app=createApp({...f,config:{ownerEmail:'owner@example.com'},cipher:serverCipher(f.dir)}),server=app.listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));
 try{const base=`http://127.0.0.1:${server.address().port}`,s=await(await fetch(base+'/api/session')).json();assert.equal(s.authenticated,false);assert.equal(s.configured,false);assert.equal(s.missing.length,3);assert.equal((await fetch(base+'/auth/google')).status,503);assert.equal((await(await fetch(base+'/api/health')).json()).ok,true);}finally{await new Promise(r=>server.close(r));f.cleanup();}
});
test('Drive adapter recovers asset IDs from primary storage after losing SQLite and refuses foreign/corrupt bytes',async t=>{
 const remote=new Map();let ids=0,uploads=0;
 const first=fixture(),second=fixture();
 function adapter(f) {
   const d=new DriveStore({config:{},store:f.store,cipher:serverCipher(f.dir)});d.folders={root:'root',originals:'originals',references:'refs',outputs:'outputs'};
   d.ensure=async()=>{};d.newId=async()=>`drive-${++ids}`;d.accessToken=async()=>({token:'fixture-token'});
   f.store.set('googleTokens',serverCipher(f.dir).encrypt({access_token:'fixture-token'}));
   d.list=async()=>[...remote.values()].map(x=>x.metadata);
   d.call=async(path,{method,json}={})=>{
     if(method==='POST'){remote.set(json.id,{metadata:json,bytes:Buffer.alloc(0)});return {id:json.id};}
     const id=path.split('/')[2].split('?')[0],file=remote.get(id);
     return path.includes('alt=media')?file.bytes:file.metadata;
   };return d;
 }
 t.mock.method(globalThis,'fetch',async(url,options)=>{
   const id=new URL(url).pathname.split('/').at(-1);remote.get(id).bytes=Buffer.from(options.body);uploads++;return new Response('{}',{status:200});
 });
 try{
   const bytes=Buffer.from('original bytes'),a={id:'photo',name:'photo.jpg',mimeType:'image/jpeg',size:bytes.length,sha256:hash(bytes)};
   const d=adapter(first),one=await d.upload(a,bytes);assert.equal(ids,1);assert.equal(uploads,1);
   assert.equal((await d.upload(a,bytes)).driveFileId,one.driveFileId);assert.equal(uploads,1);
   const recovered=adapter(second);assert.equal((await recovered.upload(a,bytes)).driveFileId,one.driveFileId);assert.equal(ids,1);assert.equal(uploads,1);
   remote.get(one.driveFileId).bytes=Buffer.from('tampered');await assert.rejects(d.download(one),e=>e.code==='HASH_MISMATCH');
   remote.get(one.driveFileId).metadata.parents=['someone-elses-folder'];await assert.rejects(d.download(one),e=>e.status===403);
 }finally{first.cleanup();second.cleanup();}
});
test('owner session without Drive configuration gets 503 on every data route instead of a crash',async()=>{
 const f=fixture(),app=createApp({store:f.store,drive:null,service:null,config:{ownerEmail:'owner@example.com'},cipher:serverCipher(f.dir)}),server=app.listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));
 f.store.saveSession(hash('stale-session'),{email:'owner@example.com',csrf:'csrf'});
 try{
  const base=`http://127.0.0.1:${server.address().port}`,headers={cookie:'dg_session=stale-session'};
  for(const path of ['/api/dashboard','/api/workspace','/api/media/photo1']){const r=await fetch(base+path,{headers});assert.equal(r.status,503,path);assert.equal((await r.json()).code,'OAUTH_NOT_CONFIGURED',path);}
  assert.equal((await fetch(base+'/api/dashboard')).status,401);
  const logout=await fetch(base+'/api/logout',{method:'POST',headers:{...headers,origin:'http://localhost:3000','X-CSRF-Token':'csrf'}});assert.equal(logout.status,200);
 }finally{await new Promise(r=>server.close(r));f.cleanup();}
});
test('Drive adapter treats an empty manifest as recoverable and refuses corrupt JSON without leaking provider data',async t=>{
 const f=fixture();
 try{
  const d=new DriveStore({config:{},store:f.store,cipher:serverCipher(f.dir)});d.accessToken=async()=>({token:'fixture-token'});
  f.store.set('googleTokens',serverCipher(f.dir).encrypt({access_token:'fixture-token'}));
  const bodies=new Map([['empty',''],['json','{"revision":3}'],['corrupt','{"revision":']]);
  t.mock.method(globalThis,'fetch',async url=>new Response(bodies.get(new URL(url).pathname.split('/').at(-1)),{status:200,headers:{'content-type':'application/json; charset=UTF-8'}}));
  const empty=await d.call('/files/empty?alt=media');assert.ok(Buffer.isBuffer(empty));assert.equal(empty.length,0);
  assert.deepEqual(await d.call('/files/json?alt=media'),{revision:3});
  await assert.rejects(d.call('/files/corrupt?alt=media'),e=>e.status===502&&e.code==='DRIVE_PARSE'&&!/fixture-token/.test(e.message));
  let writes=0;d.writeFile=async()=>{writes++;};d.folder=async(name,parent,kind)=>({id:kind});d.list=async()=>[{id:'empty',name:'workspace-v4.json'}];
  await d.initialize();assert.equal(writes,1,'empty manifest is re-initialized once');
 }finally{f.cleanup();}
});
