import {resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {openStore} from './store.js';
import {serverCipher} from './security.js';
import {DriveStore} from './drive.js';
import {WorkspaceService} from './workspace.js';
import {createApp} from './app.js';
const root=resolve(fileURLToPath(new URL('..',import.meta.url)));
const port=Number(process.env.PORT || 3000);
const baseUrl=process.env.PUBLIC_BASE_URL?.replace(/\/$/,'') || '';
if (baseUrl) { const url=new URL(baseUrl);if(url.origin!==baseUrl || (url.protocol!=='https:'&&!['localhost','127.0.0.1'].includes(url.hostname))) throw new Error('PUBLIC_BASE_URL must be an HTTPS origin (localhost allowed for development).'); }
const config={port,baseUrl,clientId:process.env.GOOGLE_CLIENT_ID || '',clientSecret:process.env.GOOGLE_CLIENT_SECRET || '',ownerEmail:(process.env.OWNER_EMAIL || 'deka210491@gmail.com').toLowerCase()};
const dir=resolve(process.env.DAILY_GENT_DATA_DIR || resolve(root,'.daily-gent-private'));
const store=openStore(dir),cipher=serverCipher(dir);
const drive=config.clientId&&config.clientSecret&&baseUrl?new DriveStore({config,store,cipher}):null;
const service=drive?new WorkspaceService(store,drive):null;
const app=createApp({config,store,cipher,drive,service,staticDir:resolve(root,'dist')});
const server=app.listen(port,'0.0.0.0',()=>console.log(`Daily Gent running on port ${port}. OAuth ${drive?'configured':'needs secure configuration'}.`));
for (const signal of ['SIGINT','SIGTERM'])process.on(signal,()=>server.close(()=>{store.close();process.exit(0);}));
