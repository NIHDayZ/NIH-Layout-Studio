/** Project-aware native resource staging. No DayZ installation or original mod is modified. */
import { readFile, readdir, readlink, lstat, realpath, symlink, writeFile, rename, mkdir, copyFile, unlink, stat } from 'node:fs/promises';
import { join, dirname, resolve, basename, relative, sep } from 'node:path';
import { randomBytes, createHash } from 'node:crypto';

const START = (block) => `// NIH-NATIVE-RESOURCES-${block}-BEGIN`;
const FINISH = (block) => `// NIH-NATIVE-RESOURCES-${block}-END`;
const NAMESPACE = /^[a-zA-Z][a-zA-Z0-9_-]{0,95}$/;
const MAX_FILES = 10000;
const MAX_NAMESPACES = 32;

export function NormalizeNamespaces(names) {
	if (!Array.isArray(names) || names.length > MAX_NAMESPACES) throw new Error('Invalid resource namespace list');
	const result = [];
	const seen = new Set();
	for (const name of names) {
		if (typeof name !== 'string' || !NAMESPACE.test(name)) throw new Error(`Unsafe resource namespace: ${String(name)}`);
		if (['gui','dz','core','graphics','system','bin','languagecore','scripts'].includes(name.toLowerCase())) continue;
		if (seen.has(name.toLowerCase())) continue;
		seen.add(name.toLowerCase());
		result.push(name);
	}
	return result.sort((a,b)=>a.toLowerCase().localeCompare(b.toLowerCase()));
}

export function StripGeneratedRegistrations(source) {
	let result=source;
	for(const block of ['imageSets','widgetStyles']) {
		const open=START(block),close=FINISH(block);
		if (result.includes(open)!==result.includes(close)) throw new Error(`Unbalanced managed ${block} markers`);
		if (!result.includes(open)) continue;
		const begin=result.indexOf(open),end=result.indexOf(close);
		if(end<begin || result.indexOf(open,begin+1)!==-1 || result.indexOf(close,end+1)!==-1) throw new Error(`Ambiguous managed ${block} markers`);
		const lineStart=result.lastIndexOf('\n',begin-1)+1;
		const after=result.indexOf('\n',end);
		result=result.slice(0,lineStart)+(after===-1?'':result.slice(after+1));
	}
	return result;
}

function RegisterBlock(source, blockName, refs) {
	if (!refs.length) return source;
	const regex = new RegExp(`(^[ \\t]*${blockName}[ \\t]*\\{)`, 'gm');
	const matches = [...source.matchAll(regex)];
	if (matches.length !== 1) throw new Error(`Expected one ${blockName} section`);
	const existing = new Set([...source.matchAll(/"([^"\r\n]+)"/g)].map(m => m[1].toLowerCase()));
	const unique = refs.filter(ref => !existing.has(ref.toLowerCase()));
	if (!unique.length) return source;
	const match = matches[0], indent = match[0].match(/^[ \t]*/)[0] + ' ';
	const newline = source.includes('\r\n') ? '\r\n' : '\n';
	const payload = `${newline}${indent}${START(blockName)}${newline}${unique.map(ref=>`${indent}"${ref}"`).join(newline)}${newline}${indent}${FINISH(blockName)}`;
	return source.slice(0, match.index+match[0].length) + payload + source.slice(match.index+match[0].length);
}
export function BuildManagedProject(source, imageSets, styles) {
	let result=StripGeneratedRegistrations(source);
	result=RegisterBlock(result,'imageSets',imageSets);
	result=RegisterBlock(result,'widgetStyles',styles);
	return result;
}

async function WalkFiles(root) {
	const output=[];
	const stack=[root];
	while(stack.length) {
		const path=stack.pop();
		for(const entry of await readdir(path,{withFileTypes:true})) {
			const child=join(path,entry.name);
			if(entry.isSymbolicLink()) throw new Error(`Nested resource symlink rejected: ${child}`);
			if(entry.isDirectory()) stack.push(child);
			else if(entry.isFile()) output.push(child);
			if(output.length+stack.length>MAX_FILES) throw new Error(`Resource inventory exceeded ${MAX_FILES} items`);
		}
	}
	return output;
}
async function CheckRoot(base,name) {
	const path=join(base,name);
	const info=await lstat(path);
	if (!info.isDirectory() && !info.isSymbolicLink()) throw new Error(`Resource root isn't a directory: ${name}`);
	const actual=await realpath(path), physicalBase=await realpath(base);
	// Junctions are allowed at the namespace boundary; nested links are not trusted.
	if (!actual || !physicalBase) throw new Error('Resource root cannot be resolved');
	return {path,actual};
}
async function RealpathOrNull(path) {
	try { return await realpath(path); }
	catch (error) { if (error.code === 'ENOENT') return null; throw error; }
}
/**
 * Mod links left by an earlier sync that the studio no longer asks for. Enfusion
 * would still resolve paths through them, hiding a dependency that isn't loaded.
 * Only links to this resource root's own mod folder count; anything else is left alone.
 */
async function FindStaleMounts(projectDir, base, namespaces) {
	const wanted = new Set(namespaces.map(name => name.toLowerCase()));
	const stale = [];
	for (const entry of await readdir(projectDir, {withFileTypes: true})) {
		if (!entry.isSymbolicLink() || !NAMESPACE.test(entry.name) || wanted.has(entry.name.toLowerCase())) continue;
		const target = join(projectDir, entry.name), source = join(base, entry.name);
		const [actualTarget, actualSource] = await Promise.all([RealpathOrNull(target), RealpathOrNull(source)]);
		const linked = await readlink(target);
		// A deleted mod leaves a dangling link, which realpath cannot compare.
		const same = actualTarget && actualSource
			? actualTarget.toLowerCase() === actualSource.toLowerCase()
			: !actualTarget && !actualSource && resolve(linked).toLowerCase() === resolve(source).toLowerCase();
		if (same) stale.push({name: entry.name, target, linked});
	}
	return stale;
}
export async function PlanNativeResources(projectPath,resourceBase,names) {
	const namespaces=NormalizeNamespaces(names);
	const projectDir=dirname(resolve(projectPath)), base=resolve(resourceBase);
	const projectText=await readFile(projectPath,'utf8');
	const imageSets=[],styles=[],mounts=[],warnings=[];
	const fingerprint = createHash('sha256');
	for(const name of namespaces) {
		const root=await CheckRoot(base,name);
		const target=join(projectDir,name);
		let exists=false;
		try {
			const existing=await lstat(target);
			exists=true;
			if(!existing.isSymbolicLink()) throw new Error(`Unmanaged staged resource path exists: ${target}`);
			const actual=await realpath(target);
			if(actual.toLowerCase()!==root.actual.toLowerCase()) throw new Error(`Existing staged mount points elsewhere: ${target}`);
		} catch(error) {if(error.code!=='ENOENT') throw error;}
		const files=await WalkFiles(root.path);
		for(const file of files) {
			const tail=relative(root.path,file).split(sep).join('/');
			if(/\.imageset$/i.test(file)) {
				const content=await readFile(file,'utf8');
				fingerprint.update(`${name}/${tail}\0${content}\0`);
				if(!/ImageSetClass\s*\{/i.test(content)) throw new Error(`Invalid imageset definition: ${file}`);
				const textures=[...content.matchAll(/^\s*path\s+"(?:\{[0-9A-Fa-f]+\})?([^"\r\n]+\.edds)"/gmi)];
				for(const found of textures) {
					const normalized=found[1].replaceAll('\\','/');
					if(!normalized.toLowerCase().startsWith(`${name.toLowerCase()}/`)) {warnings.push(`External texture reference: ${normalized}`);continue;}
					const asset=join(root.path,...normalized.split('/').slice(1));
					try {if(!(await stat(asset)).isFile())warnings.push(`Atlas missing: ${normalized}`);}catch {warnings.push(`Atlas missing: ${normalized}`);}
				}
				imageSets.push(`${name}/${tail}`);
			}
			if(/\.styles$/i.test(file)) {
				styles.push(`${name}/${tail}`);
				fingerprint.update(`${name}/${tail}\0`);
				fingerprint.update(await readFile(file));
				fingerprint.update('\0');
			}
		}
		mounts.push({name,source:root.actual,target,exists});
	}
	const staleMounts=await FindStaleMounts(projectDir,base,namespaces);
	return {namespaces,mounts,staleMounts,imageSets:imageSets.sort(),styles:styles.sort(),warnings,resourceFingerprint:fingerprint.digest('hex'),original:projectText,updated:BuildManagedProject(projectText,imageSets,styles)};
}

export class NativeResourceManager {
	constructor(projectPath, resourceBase) {
		this.projectPath = projectPath;
		this.resourceBase = resourceBase;
		this.lastResult = null;
		this.lastFingerprint = null;
	}
	async Sync(names) {
		// Replan on every request: namespace-only caching misses added/changed .styles
		// and .imageset registrations, and external edits to the staged project.
		const normalized = NormalizeNamespaces(names);
		const plan = await PlanNativeResources(this.projectPath, this.resourceBase, normalized);
		const mountChanges = plan.staleMounts.length > 0 || plan.mounts.some(mount => !mount.exists);
		const projectChange = plan.updated !== plan.original;
		const assetChange = this.lastFingerprint !== null && this.lastFingerprint !== plan.resourceFingerprint;
		const summary = {
			namespaces: normalized,
			imageSets: plan.imageSets.length,
			styles: plan.styles.length,
			warnings: plan.warnings
		};
		if (!mountChanges && !projectChange && !assetChange) {
			this.lastFingerprint = plan.resourceFingerprint;
			this.lastResult = {...summary, backup: null};
			return {changed: false, ...this.lastResult};
		}
		const created = [], removed = [];
		let temp = null, backup = null, projectReplaced = false;
		try {
			for (const mount of plan.staleMounts) {
				// unlink removes only the link, never the mod folder behind it.
				await unlink(mount.target);
				removed.push(mount);
			}
			for (const mount of plan.mounts) {
				if (mount.exists) continue;
				await symlink(mount.source, mount.target, 'junction');
				created.push(mount.target);
			}
			if (projectChange) {
				const token = randomBytes(5).toString('hex');
				backup = `${this.projectPath}.native-resources-v091-${token}.bak`;
				temp = `${this.projectPath}.native-resources-v091-${token}.tmp`;
				await copyFile(this.projectPath, backup);
				await writeFile(temp, plan.updated, {flag:'wx'});
				// A concurrent edit must not silently be overwritten.
				if (await readFile(this.projectPath, 'utf8') !== plan.original)
					throw new Error('Native project changed since resource planning');
				await rename(temp, this.projectPath);
				projectReplaced = true;
			}
			this.lastFingerprint = plan.resourceFingerprint;
			this.lastResult = {...summary, backup};
			return {changed: true, ...this.lastResult};
		} catch (error) {
			if (temp) await unlink(temp).catch(() => {});
			if (projectReplaced && backup) {
				// Do not silently discard a failed rollback. A later operation
				// must never hide damage to the staged native project.
				try { await copyFile(backup, this.projectPath); }
				catch (restoreError) {
					throw new AggregateError([error, restoreError],
						`Resource sync failed and native project rollback failed; backup: ${backup}`);
				}
			}
			for (const path of created.reverse()) await unlink(path).catch(() => {});
			for (const mount of removed) await symlink(mount.linked, mount.target, 'junction').catch(() => {});
			throw error;
		}
	}
}
