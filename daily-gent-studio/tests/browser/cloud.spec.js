import {test,expect} from '@playwright/test';
import {createServer} from 'node:http';
import {mkdtempSync,rmSync,readFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {openStore} from '../../server/store.js';
import {serverCipher,hash} from '../../server/security.js';
import {createApp} from '../../server/app.js';
import {WorkspaceService} from '../../server/workspace.js';
import {emptyWorkspace} from '../../server/drive.js';

let server,base,dir,store,drive;
test.beforeAll(async()=>{
 dir=mkdtempSync(join(tmpdir(),'daily-gent-browser-'));store=openStore(dir);
 drive={current:emptyWorkspace(),offline:false,bytes:new Map(),async read(){if(this.offline)throw Object.assign(new Error('Drive đang offline'),{status:503,code:'DRIVE_OFFLINE'});return structuredClone(this.current);},async write(w){this.current=structuredClone(w);return this.read();},async upload(a,bytes){const row={...a,driveFileId:`test-${a.id}`,verified:true};store.saveAsset(row);this.bytes.set(a.id,bytes);return row;},async download(a){return this.bytes.get(a.id);},async info(){return {folderId:'test-root',url:'https://drive.google.com/drive/folders/test-root',storageQuota:{usage:'1048576',limit:'16106127360'}};}};
 let app;server=createServer((req,res)=>app(req,res));await new Promise(r=>server.listen(0,'127.0.0.1',r));base=`http://127.0.0.1:${server.address().port}`;
 app=createApp({config:{baseUrl:base,ownerEmail:'owner@example.com',clientId:'fixture',clientSecret:'fixture-only'},store,cipher:serverCipher(dir),drive,service:new WorkspaceService(store,drive),staticDir:resolve('dist')});
 store.saveSession(hash('browser-test-session'),{email:'owner@example.com',csrf:'browser-test-csrf'});
});
test.afterAll(async()=>{await new Promise(r=>server.close(r));store.close();rmSync(dir,{recursive:true,force:true});});

test('cloud auth gate is honest and responsive without provider configuration',async({page})=>{
 await page.goto(base);await expect(page.getByRole('heading',{name:'Kết nối kho riêng của bạn.'})).toBeVisible();await expect(page.getByRole('link',{name:'Kết nối Google Drive'})).toHaveAttribute('href','/auth/google');
 await page.setViewportSize({width:390,height:844});await expect(page.locator('.cloud-gate')).toBeVisible();expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
});
test('cloud owner workflow uploads, persists only encrypted cache, recovers offline and preserves conflict draft',async({page,context})=>{
 const errors=[];page.on('pageerror',e=>errors.push(e.message));await context.addCookies([{name:'dg_session',value:'browser-test-session',url:base}]);
 await page.goto(base+'/#cloud');await expect(page.getByRole('heading',{name:'Một studio. Mọi thiết bị.'})).toBeVisible();
 await page.locator('#vault-password').fill('correct horse battery staple');await page.locator('#vault-confirm').fill('correct horse battery staple');await page.locator('#vault-form button').click();await expect(page.locator('#vault-lock')).toBeVisible();
 await page.locator('[data-nav="brand"]').first().click();await page.locator('#brand-name').fill('KD Studio');await page.locator('#brand-form button[type="submit"]').click();await expect.poll(()=>drive.current.brand.name).toBe('KD Studio');expect(drive.current.vault.kdf.iterations).toBe(600000);
 await page.locator('[data-nav="library"]').first().click();await page.locator('#photo-input').setInputFiles(resolve('dist/assets/gent.jpg'));await expect.poll(()=>drive.current.assets.length).toBe(1);expect(drive.bytes.size).toBe(1);
 await page.locator('[data-nav="characters"]').first().click();await page.locator('#new-character').click();await page.locator('#new-character-name').fill('kd');await page.locator('#save-new-character').click();await expect(page.locator('#character-name')).toHaveValue('kd');
 await page.locator('#add-character-photos').click();await page.locator('[data-attach-id]').check();await page.locator('#attach-save').click();await expect(page.locator('.character-ref')).toHaveCount(1);
 await page.locator('[data-ref]').first().click();await page.locator('#ref-identity-confirmed').check();await page.locator('#ref-approved').check();await page.locator('#set-anchor').click();await expect.poll(()=>drive.current.characters.profiles[0]?.anchorId).toBeTruthy();
 await page.locator('[data-nav="cloud"]').first().click();await page.locator('#cloud-refresh').click();await expect(page.getByRole('link',{name:'Mở kho Drive'})).toBeVisible();await expect(page.locator('#cloud-export')).toBeVisible();
 const cache=await page.evaluate(async()=>{const r=indexedDB.open('daily-gent-cloud-v4',1);const db=await new Promise(ok=>r.onsuccess=()=>ok(r.result));const q=db.transaction('meta').objectStore('meta').get('cloud-state');return new Promise(ok=>q.onsuccess=()=>ok(q.result.value));});expect(JSON.stringify(cache)).not.toContain('"embedding"');expect(cache.working.vault.check.ciphertext).toBeTruthy();
 await page.reload();await expect(page.locator('#vault-password')).toBeVisible();await expect(page.locator('#cloud-export')).toBeVisible();
 drive.offline=true;await page.locator('[data-nav="brand"]').first().click();await page.locator('#brand-name').fill('KD offline draft');await page.locator('#brand-form button[type="submit"]').click();await expect(page.locator('[data-cloud-status]').first()).toHaveText('Cần xử lý đồng bộ');
 await page.reload();await expect(page.locator('#brand-name')).toHaveValue('KD offline draft');drive.offline=false;
 await page.locator('[data-nav="cloud"]').first().click();await page.locator('#cloud-sync').click();await expect.poll(()=>drive.current.brand.name).toBe('KD offline draft');
 drive.current.revision++;drive.current.brand.name='From another device';
 await page.locator('[data-nav="brand"]').first().click();await page.locator('#brand-name').fill('Local conflict draft');await page.locator('#brand-form button[type="submit"]').click();await expect(page.locator('[data-cloud-status]').first()).toHaveText('Cần xử lý đồng bộ');await page.reload();await expect(page.locator('#brand-name')).toHaveValue('Local conflict draft');expect(drive.current.brand.name).toBe('From another device');
 await page.locator('[data-nav="cloud"]').first().click();const download=page.waitForEvent('download');await page.locator('#cloud-reload').click();await download;await expect(page.locator('[data-cloud-error]')).toBeEmpty();await expect.poll(()=>page.evaluate(async()=>{const r=indexedDB.open('daily-gent-cloud-v4',1);const db=await new Promise(ok=>r.onsuccess=()=>ok(r.result));const q=db.transaction('meta').objectStore('meta').get('cloud-state');return new Promise(ok=>q.onsuccess=()=>ok(q.result.value.working.brand.name));})).toBe('From another device');
 await page.screenshot({path:'test-results/cloud-dashboard-desktop.png',fullPage:true});await page.setViewportSize({width:390,height:844});await expect.poll(()=>page.locator('.sidebar').evaluate(el=>el.getBoundingClientRect().right)).toBeLessThanOrEqual(0);await page.screenshot({path:'test-results/cloud-dashboard-mobile.png',fullPage:true});await page.locator('#menu').click();await expect.poll(()=>page.locator('.sidebar').evaluate(el=>el.getBoundingClientRect().left)).toBe(0);await page.locator('[data-nav="home"]').click();await expect.poll(()=>page.locator('.sidebar').evaluate(el=>el.getBoundingClientRect().right)).toBeLessThanOrEqual(0);expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);expect(errors).toEqual([]);
});
