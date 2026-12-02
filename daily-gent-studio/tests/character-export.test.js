import test from 'node:test';
import assert from 'node:assert/strict';
import {Window} from 'happy-dom';
import {createCharacterStudio} from '../dist/character-studio.js';
import {FACE_MODEL} from '../dist/character-core.js';
import {unzipSync,strFromU8} from '../dist/vendor/fflate.js';
test('training export contains only curated originals with separate held-out photos and no biometric vectors',async()=>{
 const win=new Window();globalThis.document=win.document;let result;
 const photos=Array.from({length:11},(_,i)=>({id:'photo-'+i,name:'original-'+i+'.jpg',blob:new Blob(['bytes-'+i],{type:'image/jpeg'})}));
 const p={id:'owner',name:'Character',revision:3,notes:'Natural skin',wardrobe:'Linen',avoid:'Plastic skin',created:'2026-11-30',updated:'2026-11-30',anchorId:'photo-0',history:[],refs:photos.map((a,i)=>({photoId:a.id,origin:i===10?'generated':'original',identityConfirmed:i!==10,sourceHash:i.toString(16).padStart(64,'0'),pose:['front','left','right'][i%3],approved:i!==10,analysis:{model:FACE_MODEL,hash:i.toString(16).padStart(64,'0'),faceCount:1,width:500,height:600,at:'2026-11-30',flags:[],embedding:Array.from({length:1024},(_,j)=>j===0?1:0)},feedback:{verdict:'keep',defects:[],notes:''}}))};
 const api={icon:()=>'',esc:s=>s,toast:()=>{},dialog:()=>{},closeDialog:()=>{},render:()=>{},view:()=> 'characters',download:blob=>{result=blob;},route:()=>{},photos:()=>photos,url:()=>'',save:async()=>{}};
 const studio=createCharacterStudio(api);studio.hydrate({version:2,activeId:'owner',profiles:[p],references:[]});document.body.innerHTML=studio.page();studio.bind();const button=document.querySelector('#export-training');assert.equal(button.disabled,false);await button.onclick();assert.ok(result);const files=unzipSync(new Uint8Array(await result.arrayBuffer()));const manifest=JSON.parse(strFromU8(files['manifest.json']));assert.equal(manifest.trainingStatus,'not-trained');assert.equal(manifest.weightsUpdated,false);assert.equal(manifest.photos.length,10);assert.equal(manifest.photos.filter(x=>x.file.startsWith('train/')).length,8);assert.equal(manifest.photos.filter(x=>x.file.startsWith('validation/')).length,2);assert.ok(!manifest.photos.some(x=>x.photoId==='photo-10'));assert.equal(Object.keys(files).filter(x=>x.endsWith('.jpg')).length,10);assert.equal(Object.keys(files).filter(x=>x.endsWith('.txt')).length,11);for(const name of ['manifest.json','image-brief.json'])assert.ok(!strFromU8(files[name]).includes('embedding'));
});
