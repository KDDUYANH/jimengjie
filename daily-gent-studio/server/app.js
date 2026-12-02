import express from 'express';
import {resolve} from 'node:path';
import {randomToken,hash,cookies,httpError} from './security.js';
import {oauthClient} from './drive.js';
import {isId} from '../dist/character-core.js';

export function createApp({config,store,cipher,drive,service,staticDir=resolve('dist')}) {
  const app=express(), configured=!!(config.clientId&&config.clientSecret&&config.baseUrl);
  const origin=config.baseUrl || `http://localhost:${config.port || 3000}`;
  const secure=origin.startsWith('https:');
  const cookieOptions={httpOnly:true,secure,sameSite:'lax',path:'/'};
  app.disable('x-powered-by');
  app.use((req,res,next)=>{
    res.set({'X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer','X-Frame-Options':'DENY','Content-Security-Policy':"default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src 'self' blob:; connect-src 'self'; worker-src 'self' blob:; object-src 'none'; base-uri 'self'; frame-ancestors 'none'"});
    if(req.path.startsWith('/api/')||req.path.startsWith('/auth/'))res.set('Cache-Control','no-store');next();
  });
  app.use(express.json({limit:'8mb'}));
  function session(req) { const token=cookies(req).dg_session;return token?store.session(hash(token)):null; }
  function owner(req,res,next) { const s=session(req);if (!s || s.email!==config.ownerEmail) return next(httpError(401,'Đăng nhập bằng tài khoản chủ studio.','AUTH_REQUIRED'));req.owner=s;next(); }
  function csrf(req,res,next) {
    if (req.headers.origin!==origin || req.get('X-CSRF-Token')!==req.owner.csrf) return next(httpError(403,'Yêu cầu không cùng phiên hoặc cùng nguồn.','CSRF'));next();
  }
  app.get('/api/health',(req,res)=>res.json({ok:true,app:'daily-gent-studio',version:'2.0.0',storage:'google-drive',oauthConfigured:configured}));
  app.get('/api/session',(req,res)=>{
    const candidate=session(req),s=candidate?.email===config.ownerEmail?candidate:null;res.json({cloud:true,configured,authenticated:!!s,ownerEmail:config.ownerEmail,csrf:s?.csrf || null,baseUrl:config.baseUrl || null,callbackUrl:config.baseUrl?`${config.baseUrl}/auth/google/callback`:null,missing:[...(!config.clientId?['GOOGLE_CLIENT_ID']:[]),...(!config.clientSecret?['GOOGLE_CLIENT_SECRET']:[]),...(!config.baseUrl?['PUBLIC_BASE_URL']:[])]});
  });
  app.get('/auth/google',(req,res,next)=>{
    if (!configured) return next(httpError(503,'Cấu hình OAuth trong Cloud trước khi kết nối.','OAUTH_NOT_CONFIGURED'));
    const state=randomToken(),verifier=randomToken();
    store.saveSession(`oauth:${hash(state)}`,{verifier},10*60e3);
    res.cookie('dg_oauth',state,{...cookieOptions,maxAge:10*60e3});
    const client=oauthClient(config);
    res.redirect(client.generateAuthUrl({access_type:'offline',prompt:'consent',scope:['openid','email','https://www.googleapis.com/auth/drive.file'],state,code_challenge:Buffer.from(hash(verifier),'hex').toString('base64url'),code_challenge_method:'S256',login_hint:config.ownerEmail}));
  });
  app.get('/auth/google/callback',async(req,res)=>{
    const state=typeof req.query.state==='string'?req.query.state:'',pending=store.session(`oauth:${hash(state)}`);
    if (!configured || !state || cookies(req).dg_oauth!==state || !pending || typeof req.query.code!=='string') throw httpError(400,'Phiên OAuth hết hạn hoặc không hợp lệ. Hãy kết nối lại.','OAUTH_STATE');
    store.deleteSession(`oauth:${hash(state)}`);res.clearCookie('dg_oauth',cookieOptions);
    const client=oauthClient(config);
    let tokens,payload;
    try {
      ({tokens}=await client.getToken({code:req.query.code,codeVerifier:pending.verifier}));
      payload=(await client.verifyIdToken({idToken:tokens.id_token,audience:config.clientId})).getPayload();
    } catch { throw httpError(401,'Google chưa xác thực được phiên đăng nhập.','OAUTH_FAILED'); }
    if (!payload?.email_verified || payload.email?.toLowerCase()!==config.ownerEmail) throw httpError(403,'Tài khoản này không phải chủ studio.','OWNER_ONLY');
    const old=store.get('googleTokens');
    tokens={...(old?cipher.decrypt(old):{}),...tokens};
    if (!tokens.refresh_token) throw httpError(401,'Cấp quyền truy cập ngoại tuyến khi kết nối Google.','REFRESH_REQUIRED');
    store.set('googleTokens',cipher.encrypt(tokens));
    const token=randomToken();store.saveSession(hash(token),{email:config.ownerEmail,sub:payload.sub,csrf:randomToken()});
    res.cookie('dg_session',token,{...cookieOptions,maxAge:12*3600e3});res.redirect('/#cloud');
  });
  app.post('/api/logout',owner,csrf,(req,res)=>{store.deleteSession(hash(cookies(req).dg_session));res.clearCookie('dg_session',cookieOptions);res.json({ok:true});});
  app.use('/api',owner);
  // A session can outlive configuration (restart without secrets). Every data route needs Drive, so fail honestly instead of crashing.
  app.use('/api',(req,res,next)=>next(service&&drive?undefined:httpError(503,'OAuth chưa được cấu hình.','OAUTH_NOT_CONFIGURED')));
  app.get('/api/workspace',async(req,res)=>res.json(await service.read()));
  app.put('/api/workspace',csrf,async(req,res)=>res.json(await service.commit(req.body)));
  app.get('/api/dashboard',async(req,res)=>{
    const w=await service.read(),info=await drive.info();
    res.json({revision:w.revision,updated:w.updated || null,pendingReview:w.projects.filter(p=>p.status==='review').length,unconfirmedIdentity:w.characters.profiles.flatMap(p=>p.refs).filter(r=>r.origin==='original'&&!r.identityConfirmed).length,assets:w.assets.length,queue:store.queue(),drive:info,magnific:{mode:'private-workflow-handoff',directMcp:false},vault:{configured:!!w.vault,encryptedRecords:Object.keys(w.vault?.records || {}).length}});
  });
  app.post('/api/media/:id',csrf,express.raw({type:['image/jpeg','image/png','image/webp'],limit:'12mb'}),async(req,res)=>{
    if (!isId(req.params.id) || !Buffer.isBuffer(req.body) || !req.body.length) throw httpError(400,'Ảnh tải lên không hợp lệ.');
    const mimeType=req.get('Content-Type').split(';')[0],bytes=req.body;
    const valid=mimeType==='image/jpeg'?bytes.subarray(0,3).equals(Buffer.from([255,216,255])):mimeType==='image/png'?bytes.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10])):bytes.subarray(0,4).toString()==='RIFF'&&bytes.subarray(8,12).toString()==='WEBP';
    if (!valid) throw httpError(400,'Nội dung ảnh không khớp định dạng.','IMAGE_FORMAT');
    let name;try{name=decodeURIComponent(req.get('X-File-Name') || 'photo');}catch{throw httpError(400,'Tên file không hợp lệ.');}
    const folder=['references','outputs'].includes(req.get('X-Asset-Folder'))?req.get('X-Asset-Folder'):'originals';
    res.json(await service.serialized(()=>drive.upload({id:req.params.id,name:name.slice(0,200),mimeType,created:new Date().toISOString(),size:bytes.length,sha256:hash(bytes),folder},bytes)));
  });
  app.get('/api/media/:id',async(req,res)=>{
    if (!isId(req.params.id)) throw httpError(400,'ID ảnh không hợp lệ.');
    const w=await service.read(),asset=w.assets.find(a=>a.id===req.params.id);
    if (!asset) throw httpError(404,'Không có ảnh trong workspace.');
    const bytes=await drive.download(asset);res.type(asset.mimeType).set('Content-Disposition',`inline; filename="${asset.id}"`).send(bytes);
  });
  app.use('/api',(req,res)=>res.status(404).json({error:'API không tồn tại.'}));
  app.get('/runtime.js',(req,res)=>res.type('application/javascript').set('Cache-Control','no-store').send('window.__DAILY_GENT_CLOUD__ = true;'));
  app.use(express.static(staticDir,{etag:true}));
  app.use((err,req,res,next)=>{
    // Provider errors can contain credentials or request headers. Never serialize them.
    const status=err.status || (err.type==='entity.too.large'?413:500);
    res.status(status).json({error:status>=500&&!err.code?'Dịch vụ tạm gián đoạn. Bản nháp vẫn được giữ.':status===413?'File vượt giới hạn.':err.message,code:err.code || 'SERVER_ERROR'});
  });
  return app;
}
