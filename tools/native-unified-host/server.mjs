import { createServer } from 'node:http';
import { stat } from 'node:fs/promises';
import { VerifyLayout, VerifySize, CreateSession } from './core.mjs';
import { GetNativeHostConfig, NativeUnifiedHost } from './native-unified-host.mjs';
import { NativeResourceManager } from './native-resources.mjs';
import { ReadRegisteredVanillaStyles } from './native-style-catalog.mjs';

const PORT=Number(process.env.NIH_NATIVE_PORT || 48762);
const config=GetNativeHostConfig(process.env);
for(const path of [config.host,config.diag,config.project]) if(!(await stat(path)).isFile()) throw new Error(`Native prerequisite missing: ${path}`);
if(!(await stat(config.dayz)).isDirectory()) throw new Error('DayZ root missing');
const host=new NativeUnifiedHost(config), session=CreateSession();
const resources=new NativeResourceManager(config.project,process.env.NIH_NATIVE_RESOURCE_ROOT || 'P:\\');
let current=null,busy=false,lastError=null;
const allowedOrigins=new Set(['http://localhost:5173','http://127.0.0.1:5173']);
function Json(res,code,value,origin) {res.writeHead(code,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','Access-Control-Allow-Origin':origin||'http://localhost:5173','Vary':'Origin'});res.end(JSON.stringify(value));}
function Status() {return {sessionId:session.id,nativeOnly:true,status:lastError?'host-error':busy?'rendering':current?'ready':'host-unverified',lastError,resources:resources.lastResult,frame:current?{sequence:current.sequence,sha256:current.sha256,width:current.width,height:current.height,url:`/frame/${current.sequence}.bmp`}:null,geometry:current?{sequence:current.sequence,count:current.nodes.length,url:`/geometry/${current.sequence}`}:null};}
async function Body(req) {let size=0;const chunks=[];for await(const chunk of req){size+=chunk.length;if(size>2*1024*1024+4096)throw new Error('Request too large');chunks.push(chunk);}return JSON.parse(Buffer.concat(chunks).toString('utf8'));}
const server=createServer(async(req,res)=>{
	const origin=req.headers.origin;
	if(origin && !allowedOrigins.has(origin))return Json(res,403,{error:'Origin not allowed'},origin);
	if(req.method==='OPTIONS'){res.writeHead(204,{'Access-Control-Allow-Origin':origin||'http://localhost:5173','Access-Control-Allow-Methods':'GET,POST,OPTIONS','Access-Control-Allow-Headers':'Content-Type'});res.end();return;}
	try{
		if(req.method==='GET' && req.url==='/status')return Json(res,200,Status(),origin);
		if(req.method==='GET' && req.url==='/metadata/vanilla-styles'){
			const catalog=await ReadRegisteredVanillaStyles(config.project);
			return Json(res,200,catalog,origin);
		}
		if(req.method==='POST' && req.url==='/resources/sync'){
			if(busy)return Json(res,409,{error:'Native host busy'},origin);
			const request=await Body(req);
			busy=true;
			try{
				const result=await resources.Sync(request.namespaces);
				if(result.changed){await host.Shutdown();current=null;lastError=null;console.log(`[NIH Native Resources] namespaces=${result.namespaces.join(',')||'vanilla'} imagesets=${result.imageSets||0} styles=${result.styles||0} warnings=${result.warnings?.length||0}`);}
				return Json(res,200,{nativeOnly:true,...result},origin);
			}catch(error){return Json(res,422,{nativeOnly:true,error:error.message},origin);}
			finally{busy=false;}
		}
		const geometry=/^\/geometry\/(\d+)$/.exec(req.url||'');
		if(req.method==='GET' && geometry){if(!current||current.sequence!==Number(geometry[1]))return Json(res,404,{error:'Geometry revision unavailable'},origin);return Json(res,200,{sequence:current.sequence,sha256:current.sha256,width:current.width,height:current.height,nodes:current.nodes},origin);}
		const frame=/^\/frame\/(\d+)\.bmp$/.exec(req.url||'');
		if(req.method==='GET' && frame){if(!current||current.sequence!==Number(frame[1]))return Json(res,404,{error:'Frame revision unavailable'},origin);res.writeHead(200,{'Content-Type':'image/bmp','Cache-Control':'no-store','Access-Control-Allow-Origin':origin||'http://localhost:5173'});res.end(current.bmp);return;}
		if(req.method==='POST' && req.url==='/render'){
			if(busy)return Json(res,409,{error:'Native host busy'},origin);
			const request=await Body(req);const hash=VerifyLayout(request.source);VerifySize(request.width,request.height);
			busy=true;lastError=null;current=null;
			try {const result=await host.Render(request.source,request.width,request.height);if(result.hash!==hash)throw new Error('Source hash mismatch');current={...result,sequence:++session.sequence,sha256:hash};return Json(res,200,{...Status(),status:'ready'},origin);}
			catch(error){lastError=error.message;return Json(res,502,{error:lastError,...Status()},origin);}
			finally{busy=false;}
		}
		return Json(res,404,{error:'Not found'},origin);
	}catch(error){return Json(res,400,{error:error.message},origin);}
});
let shutdownStarted=false;
async function ShutdownService(signal) {
	if (shutdownStarted) return;
	shutdownStarted=true;
	console.log(`[NIH Unified Native Research] ${signal}: shutting down`);
	// An exit deadline prevents a stuck native host or HTTP keepalive from trapping Ctrl+C.
	const deadline=setTimeout(()=>{
		console.error('[NIH Unified Native Research] Shutdown deadline reached; exiting');
		process.exit(1);
	},6500);
	try {
		server.close();
		server.closeAllConnections();
		const result=await host.Shutdown();
		console.log(`[NIH Unified Native Research] Native child shutdown: ${JSON.stringify(result)}`);
		if (!result.closed) console.warn('[NIH Unified Native Research] Child close unconfirmed at shutdown');
		clearTimeout(deadline);
		process.exit(result.closed ? 0 : 1);
	} catch (error) {
		console.error(`[NIH Unified Native Research] Shutdown failed: ${error.message}`);
		clearTimeout(deadline);
		process.exit(1);
	}
}
// SIGHUP is how Node reports a closed console window on Windows.
for(const signal of ['SIGINT','SIGTERM','SIGHUP'])process.on(signal,()=>{void ShutdownService(signal);});
server.listen(PORT,'127.0.0.1',()=>console.log(`[NIH Unified Native Research] http://127.0.0.1:${PORT}; BMP + geometry; no Buldozer`));
