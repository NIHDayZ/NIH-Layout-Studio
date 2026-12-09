/** Research-only adapter. This runs a user-supplied native binary, never an NIH reimplementation. */
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { readFile, writeFile, readdir, unlink, lstat } from 'node:fs/promises';
import { dirname, join, resolve, basename } from 'node:path';
import { ParseBmpHeader } from './core.mjs';
import { ParseNativeGeometry, LayoutHash } from './native-geometry.mjs';
import { StopNativeChild } from './native-shutdown.mjs';

export function GetNativeHostConfig(env) {
	const required = ['NIH_VENDOR_PREVIEW_HOST','NIH_STAGED_DIAG_DLL','NIH_DAYZ_ROOT','NIH_NATIVE_PROJECT'];
	const missing = required.filter(k => !env[k]);
	if (missing.length) throw new Error(`Missing native prerequisites: ${missing.join(', ')}`);
	const host = resolve(env.NIH_VENDOR_PREVIEW_HOST);
	const diag = resolve(env.NIH_STAGED_DIAG_DLL);
	const dayz = resolve(env.NIH_DAYZ_ROOT);
	const project = resolve(env.NIH_NATIVE_PROJECT);
	if (basename(host).toLowerCase() !== 'enfusionpreviewhost.exe' || basename(project).toLowerCase() !== 'trace.gproj') throw new Error('Unexpected native host or project');
	return {host,diag,dayz,project};
}
export function HostArgs(config,width,height) {
	return [config.diag,config.dayz,'--serve-render',config.project,'--size',String(width),String(height)];
}
export class NativeUnifiedHost {
	constructor(config) { this.config=config; this.process=null; this.pending=null; this.ready=false; this.lines=''; this.stdout=''; this.stderr=''; }
	async Start(width,height) {
		if (this.process) return;
		this.width=width;this.height=height;
		const child = spawn(this.config.host,HostArgs(this.config,width,height),{cwd:dirname(this.config.project),windowsHide:true,shell:false,stdio:['pipe','pipe','pipe']});
		this.process=child;
		child.stdout.on('data',chunk=>{
			this.stdout=(this.stdout+chunk.toString('utf8')).slice(-16384);
			this.lines+=chunk.toString('utf8');
			while (this.lines.includes('\n')) {
				const index=this.lines.indexOf('\n');
				const line=this.lines.slice(0,index).trim();this.lines=this.lines.slice(index+1);
				if(line==='LC-FRAME READY') { this.ready=true;this._Signal('ready',line); }
				if(/^LC-FRAME (OK|ERROR)/.test(line)) this._Signal('frame',line);
			}
		});
		child.stderr.on('data',chunk=>{this.stderr=(this.stderr+chunk.toString('utf8')).slice(-8192);});
		child.on('error',error=>{
			if (this.process!==child) return;
			this._Signal('error',`Native host process error: ${String(error)}`);
			this.process=null;this.ready=false;
		});
		child.on('close',(code,signal)=>{
			// A previously stopped process must not fail a newer render request.
			if (this.process!==child) return;
			const exitDetail=`code=${code===null?'null':code}, signal=${signal||'none'}`;
			this._Signal('error',`Native host exited (${exitDetail}); stderr=${this.stderr.slice(-4096)}; stdout=${this.stdout.slice(-4096)}`);
			this.process=null;this.ready=false;
		});
		await this._Wait('ready',30000);
	}
	_Signal(kind,value) {
		if (this.pending?.kind===kind || kind==='error') {const pending=this.pending;this.pending=null;if(pending){clearTimeout(pending.timer);kind==='error'?pending.reject(new Error(value)):pending.resolve(value);}}
	}
	_Wait(kind,timeout) {
		if(this.pending) throw new Error('Concurrent native command denied');
		return new Promise((resolve,reject)=>{
			const timer=setTimeout(()=>{this.pending=null;reject(new Error(`Native ${kind} timeout; ${this.stdout}; ${this.stderr}`));},timeout);
			this.pending={kind,resolve,reject,timer};
		});
	}
	Stop() {
		if(this.process){this.process.kill();this.process=null;this.ready=false;}
	}
	async Shutdown() {
		const child = this.process;
		this.process = null;
		this.ready = false;
		this._Signal('error', 'Native service shutting down');
		return await StopNativeChild(child);
	}
	async Render(source,width,height) {
		const projectDir=dirname(this.config.project);
		const stem=`nihv${randomBytes(7).toString('hex')}`;
		const name=`${stem}.layout`, stage=join(projectDir,name);
		const bmpPath=join(projectDir,`${stem}.bmp`), geomPath=join(projectDir,`${stem}.geom`);
		const bytes=Buffer.from(source,'utf8'), hash=LayoutHash(source);
		let created=false;
		try {
			if(this.process && (this.width!==width || this.height!==height)) this.Stop();
			await writeFile(stage,bytes,{flag:'wx'});created=true;
			await this.Start(width,height);
			const response=this._Wait('frame',45000);
			this.process.stdin.write(`${name}\n`);
			const result=await response;
			if(result!=='LC-FRAME OK') throw new Error(`Native renderer rejected frame: ${result}`);
			const [bmp,geom]=await Promise.all([readFile(bmpPath),readFile(geomPath,'utf8')]);
			const header=ParseBmpHeader(bmp);
			if(header.width!==width || header.height!==height) throw new Error('Native BMP size mismatch');
			const nodes=ParseNativeGeometry(geom,width,height);
			return {bmp,nodes,hash,width,height};
		} catch(error) {this.Stop();throw error;}
		finally {
			for(const path of [bmpPath,geomPath]) {
				try {const info=await lstat(path);if(!info.isFile() || info.isSymbolicLink()) throw new Error(`Unexpected native artifact type: ${path}`);await unlink(path);} catch(error){if(error.code!=='ENOENT') throw error;}
			}
			if(created){const check=await readFile(stage);if(!check.equals(bytes))throw new Error(`Staged layout changed; preserved for review: ${stage}`);await unlink(stage);}
		}
	}
}
