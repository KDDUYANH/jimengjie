import test from 'node:test';
import assert from 'node:assert/strict';
import {Window} from 'happy-dom';
import {indexedDB} from 'fake-indexeddb';
import {unzipSync,strFromU8} from '../dist/vendor/fflate.js';
const nativeTimeout=setTimeout;globalThis.setTimeout=(fn,ms,...args)=>{const timer=nativeTimeout(fn,ms,...args);if(ms>=60000)timer.unref?.();return timer;};
const win=new Window({url:'https://daily-gent.test/'});
win.document.body.innerHTML='<div id="app"></div><div id="modal-root"></div><div id="toast"></div><input id="photo-input"><input id="restore-input">';
for(const key of ['window','document','location','navigator','HTMLCanvasElement','Image','File','FormData','matchMedia'])Object.defineProperty(globalThis,key,{value:key==='window'?win:typeof win[key]==='function'&&key==='matchMedia'?win[key].bind(win):win[key],configurable:true,writable:true});
globalThis.FileReader=class{async readAsDataURL(blob){this.result=`data:${blob.type};base64,${Buffer.from(await blob.arrayBuffer()).toString('base64')}`;this.onload?.();}};
globalThis.indexedDB=indexedDB;
globalThis.requestAnimationFrame=()=>1;globalThis.cancelAnimationFrame=()=>{};
globalThis.createImageBitmap=async()=>({width:100,height:200,close(){}});
win.scrollTo=()=>{};
win.HTMLCanvasElement.prototype.getContext=()=>({fillRect(){},drawImage(){},createLinearGradient(){return {addColorStop(){}};},fillText(){},measureText(s){return {width:s.length*8};}});
win.HTMLCanvasElement.prototype.toBlob=function(cb,type){cb(new Blob([new Uint8Array(100)],{type}));};
Object.defineProperty(document,'fonts',{value:{ready:Promise.resolve()}});
globalThis.Image=class{width=800;height=1200;set src(v){queueMicrotask(()=>this.onload?.());}};
const nativeURL=URL.createObjectURL;const downloads=[];URL.createObjectURL=blob=>{if(['application/zip','application/json'].includes(blob.type))downloads.push(blob);return nativeURL(blob);};
const request=indexedDB.open('daily-gent-studio',1);
request.onupgradeneeded=()=>{request.result.createObjectStore('meta',{keyPath:'key'});request.result.createObjectStore('photos',{keyPath:'id'});};
const db=await new Promise(ok=>request.onsuccess=()=>ok(request.result));
await new Promise(ok=>{const t=db.transaction('photos','readwrite');for(const [id,name] of [['legacy-photo','Ảnh gốc.jpg'],['result-photo','Kết quả AI.jpg']])t.objectStore('photos').put({id,name,blob:new Blob([name],{type:'image/jpeg'}),type:'image/jpeg',created:'2026-11-30'});t.oncomplete=ok;});
db.close();
await import('../dist/app.js');
const $=s=>document.querySelector(s),$$=s=>[...document.querySelectorAll(s)],tick=()=>new Promise(ok=>setTimeout(ok,50));
async function stored(key){const r=indexedDB.open('daily-gent-studio',1),d=await new Promise(ok=>r.onsuccess=()=>ok(r.result));const q=d.transaction('meta').objectStore('meta').get(key),result=await new Promise(ok=>q.onsuccess=()=>ok(q.result));d.close();return result?.value;}
test('legacy library survives upgrade; owner can create a persistent character and fixed original anchor',async()=>{
 $('[data-nav="library"]').click();assert.equal($$('[data-select-photo]').length,2);
 $('[data-nav="characters"]').click();assert.match($('#main').textContent,/Nhân vật đầu tiên/);
 $('#new-character').click();$('#new-character-name').value='Nguyễn An';$('#save-new-character').click();await tick();
 assert.equal($('#character-name').value,'Nguyễn An');
 $('#add-character-photos').click();$$('[data-attach-id]').forEach(c=>c.checked=true);$('#attach-save').click();await tick();
 assert.equal($$('.character-ref').length,2);
 $('[data-ref="legacy-photo"]').click();assert.ok($('#analyze-reference').disabled);$('#ref-identity-confirmed').checked=true;$('#ref-identity-confirmed').dispatchEvent(new win.Event('change'));$('#ref-approved').checked=true;$('#ref-pose').value='front';$('#set-anchor').click();await tick();
 const state=await stored('characters');assert.equal(state.profiles.length,1);assert.equal(state.profiles[0].anchorId,'legacy-photo');assert.equal(state.profiles[0].refs[0].approved,true);
 assert.ok($('#export-training').disabled,'no fake training readiness');
});
test('generated outputs stay out of original anchors and rejection feedback changes the exported creation brief',async()=>{
 $('[data-ref="result-photo"]').click();$('#ref-origin').value='generated';$('#ref-origin').dispatchEvent(new win.Event('change'));assert.ok($('#ref-approved').disabled);assert.ok($('#set-anchor').disabled);
 $('#ref-verdict').value='reject';$('[data-defect="hair"]').checked=true;$('#ref-feedback').value='Tóc phải ngắn như ảnh gốc';$('#save-reference').click();await tick();
 assert.match($('#main').textContent,/Tóc · 1 phản hồi/);
 $('#export-character').click();await tick();
 const zip=downloads.find(b=>b.type==='application/zip');assert.ok(zip);const files=unzipSync(new Uint8Array(await zip.arrayBuffer()));const brief=JSON.parse(strFromU8(files['image-brief.json']));assert.equal(brief.references.length,1);assert.equal(brief.references[0].photoId,'legacy-photo');assert.ok(brief.prompt.includes('Tóc phải ngắn như ảnh gốc'));assert.equal(brief.training.weightsUpdated,false);
 const manifest=JSON.parse(strFromU8(files['manifest.json']));assert.equal(manifest.photos.length,1);assert.ok(!strFromU8(files['manifest.json']).includes('embedding'));assert.equal(Object.keys(files).filter(x=>x.endsWith('.jpg')).length,1);
});
test('image studio uses the selected character; a saved composition cannot replace the anchor',async()=>{
 $('[data-nav="images"]').click();await tick();assert.ok($('#image-canvas'));assert.equal($('#image-source').value,'legacy-photo');assert.equal($('#download-image').disabled,false);
 $('#image-title').value='Phong thái của tôi';$('#image-title').dispatchEvent(new win.Event('input'));$('#save-image-library').click();await tick();
 const state=await stored('characters');assert.equal(state.profiles[0].anchorId,'legacy-photo');const derived=state.profiles[0].refs.find(x=>!['legacy-photo','result-photo'].includes(x.photoId));assert.ok(derived);assert.equal(derived.origin,'generated');assert.equal(derived.approved,false);
});
test('reference roles and Magnific handoff never export source ref photos or enroll their faces',async()=>{
 $('[data-nav="references"]').click();$('#new-reference').click();$('#role-photo').value='result-photo';$('#role-photo').dispatchEvent(new win.Event('change'));$('#role-kind').value='pose';$('#role-kind').dispatchEvent(new win.Event('change'));$('#role-note').value='Ngồi nghiêng trên ghế gỗ, hai tay đặt lên đùi.';$('#role-transfer').checked=true;$('#save-reference-role').click();await tick();
 const state=await stored('characters');assert.equal(state.references.length,1);assert.equal(state.references[0].role,'pose');assert.ok(!state.profiles[0].refs.some(r=>r.photoId==='result-photo'));assert.equal(state.profiles[0].anchorId,'legacy-photo');
 $('[data-nav="magnific"]').click();assert.equal($('#export-magnific-pack').disabled,false);assert.match($('#magnific-preflight').textContent,/0 ảnh gốc ref/);const initial=downloads.length;$('#export-magnific-pack').click();await tick();const zip=downloads.slice(initial).find(b=>b.type==='application/zip');assert.ok(zip);const files=unzipSync(new Uint8Array(await zip.arrayBuffer()));const images=Object.keys(files).filter(k=>/\.(jpg|png|webp)$/.test(k));assert.deepEqual(images,['IDENTITY/anchor.jpg']);const manifest=JSON.parse(strFromU8(files['magnific-handoff.json']));assert.equal(manifest.audit.nonIdentityRawImagesSent,0);assert.equal(manifest.audit.referenceFaceEmbeddingsUsed,0);assert.equal(manifest.execution.renderStarted,false);assert.ok(manifest.flow.url.startsWith('https://www.magnific.com/app/tools/flow/'));
 $('[data-nav="characters"]').click();$('#add-character-photos').click();$('[data-attach-id="result-photo"]').checked=true;$('#attach-save').click();await tick();assert.match($('#toast').textContent,/thuộc kho pose/);assert.ok(!(await stored('characters')).profiles[0].refs.some(r=>r.photoId==='result-photo'));$('#close-modal').click();
});
test('v2 backup retains character state; restoring legacy v1 preserves character memory',async()=>{
 $('[data-nav="brand"]').click();$('[data-backup]').click();await tick();
 const backupBlob=downloads.find(b=>b.type==='application/json');assert.ok(backupBlob);const backup=JSON.parse(await backupBlob.text());assert.equal(backup.version,3);assert.equal(backup.characters.profiles[0].anchorId,'legacy-photo');assert.equal(backup.photos.length,3);
 await $('#restore-input').onchange({target:{files:[{size:500,text:async()=>JSON.stringify({format:'daily-gent',version:1,projects:[],photos:[],brand:{name:'Legacy'}})}],value:''}});
 assert.ok($('#confirm-restore'));$('#confirm-restore').click();await tick();assert.equal((await stored('characters')).profiles[0].anchorId,'legacy-photo');
});
test('a malformed character import is rejected before any write; deleting a profile leaves source photos',async()=>{
 const before=await stored('characters');
 await $('#restore-input').onchange({target:{files:[{size:500,text:async()=>JSON.stringify({format:'daily-gent',version:2,projects:[],photos:[],characters:{version:1,activeId:null,profiles:[{id:'<bad>'}]}})}],value:''}});
 assert.deepEqual(await stored('characters'),before);assert.match($('#toast').textContent,/không hợp lệ/);
 $('[data-nav="characters"]').click();$('#delete-character').click();$('#confirm-character-delete').click();await tick();assert.equal((await stored('characters')).profiles.length,0);
 $('[data-nav="library"]').click();assert.equal($$('[data-select-photo]').length,3);
});
