/**
 * Finds and refreshes the external files the native DESIGN view runs on.
 * Nothing external is stored in this repository. The preview host and its staging
 * scripts come from the user's own copy of Layout Studio by lowinclude, and the
 * DLL and vanilla files from the user's own DayZ installation. Host and scripts are
 * always taken from the same copy because the host defines what the DLL must look like.
 */
import { createHash } from 'node:crypto';
import { spawn } from 'node:child_process';
import { copyFile, mkdir, readFile, readdir, rename, rm, stat, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { NativeUnifiedHost } from './native-unified-host.mjs';
import { BuildManagedProject } from './native-resources.mjs';

const HOST = 'EnfusionPreviewHost.exe';
const APP_FILES = { host: HOST, stage: 'stage_diag.ps1', prepare: 'prepare_dayz_resources.ps1' };
const DIAG = 'DayZDiag_x64.exe';
const STAGE_TIMEOUT_MS = 300000;
const TEST_LAYOUT = 'FrameWidgetClass Root {\n size 1 1\n {\n  PanelWidgetClass Panel {\n   position 0 0\n   size 0.5 0.5\n  }\n }\n}\n';

/** The caller can fix these by asking the user for a folder. */
export class MissingFolderError extends Error {
	constructor(kind, message) { super(message); this.kind = kind; }
}

async function IsFile(path) {
	try { return (await stat(path)).isFile(); } catch { return false; }
}

export function GetStatePath(home) { return join(home, 'native.json'); }

export async function ReadState(home) {
	try { return JSON.parse(await readFile(GetStatePath(home), 'utf8')); }
	catch (error) {
		if (error.code === 'ENOENT') return {};
		throw new Error(`Cannot read ${GetStatePath(home)}: ${error.message}`);
	}
}

async function WriteState(home, state) {
	await mkdir(home, { recursive: true });
	const temp = `${GetStatePath(home)}.tmp`;
	await writeFile(temp, JSON.stringify(state, null, '\t') + '\n');
	await rename(temp, GetStatePath(home));
}

/** Locates the host and scripts a few levels below the folder the user chose. */
export async function FindAppFiles(folder, depth = 4) {
	const found = {};
	async function Walk(path, remaining) {
		const entries = await readdir(path, { withFileTypes: true });
		for (const [key, name] of Object.entries(APP_FILES)) {
			if (!found[key] && entries.some(entry => entry.isFile() && entry.name.toLowerCase() === name.toLowerCase()))
				found[key] = join(path, name);
		}
		if (remaining > 0) {
			for (const entry of entries) {
				if (entry.isDirectory()) await Walk(join(path, entry.name), remaining - 1);
			}
		}
	}
	try { await Walk(resolve(folder), depth); }
	catch (error) { throw new MissingFolderError('app', `Cannot read the Layout Studio folder ${folder}: ${error.message}`); }
	const missing = Object.keys(APP_FILES).filter(key => !found[key]).map(key => APP_FILES[key]);
	if (missing.length) throw new MissingFolderError('app', `${folder} does not contain ${missing.join(', ')}`);
	return found;
}

export function ParseSteamLibraries(text) {
	return [...text.matchAll(/"path"\s+"([^"]+)"/g)].map(match => match[1].replaceAll('\\\\', '\\'));
}

async function FindDayZ(candidates, steamRoots) {
	const folders = candidates.filter(Boolean);
	for (const root of steamRoots) {
		folders.push(join(root, 'steamapps/common/DayZ'));
		try {
			const libraries = ParseSteamLibraries(await readFile(join(root, 'steamapps/libraryfolders.vdf'), 'utf8'));
			for (const library of libraries) folders.push(join(library, 'steamapps/common/DayZ'));
		} catch (error) { if (error.code !== 'ENOENT') throw error; }
	}
	for (const folder of folders) {
		if (await IsFile(join(folder, DIAG))) return resolve(folder);
	}
	throw new MissingFolderError('dayz', `${DIAG} was not found in: ${folders.join(', ') || 'any Steam library'}`);
}

/** Identifies a DayZDiag build plus host pair; either one changing means the DLL must be staged again. */
async function GetBuildKey(dayz, host) {
	const info = await stat(join(dayz, DIAG));
	const hash = createHash('sha256').update(await readFile(host)).digest('hex').slice(0, 16);
	return `${info.size}-${Math.floor(info.mtimeMs)}-${hash}`;
}

async function IsUsable(runtime) {
	return !!runtime && await IsFile(runtime.host) && await IsFile(runtime.diag) && await IsFile(runtime.project);
}

/** Runs one of the external staging scripts and returns its last line of output. */
export async function RunScript(shell, script, args) {
	return await new Promise((resolveRun, reject) => {
		const child = spawn(shell, ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', script, ...args], { windowsHide: true, timeout: STAGE_TIMEOUT_MS });
		let stdout = '', stderr = '';
		child.stdout.on('data', chunk => { stdout += chunk; });
		child.stderr.on('data', chunk => { stderr += chunk; });
		child.on('error', reject);
		child.on('close', code => {
			if (code === 0) resolveRun(stdout.trim().split(/\r?\n/).pop().trim());
			else reject(new Error(`${script} failed: ${(stderr || stdout).trim() || `exit ${code}`}`));
		});
	});
}

/** Renders a small layout so an incompatible host is caught before it replaces a working set. */
export async function VerifyRuntime(runtime, dayz) {
	const host = new NativeUnifiedHost({ host: runtime.host, diag: runtime.diag, dayz, project: runtime.project });
	try { await host.Render(TEST_LAYOUT, 640, 360); }
	finally { await host.Shutdown(); }
}

async function StageRuntime(home, app, dayz, key, options) {
	const folder = join(home, 'runtime', `${new Date().toISOString().replace(/[:.]/g, '-')}`);
	await mkdir(folder, { recursive: true });
	try {
		const diagnostic = join(dayz, DIAG);
		// Copied so that replacing the app folder later cannot break this set.
		const runtime = { key, host: join(folder, HOST), diag: join(folder, 'DayZDiag_staged.dll') };
		await copyFile(app.host, runtime.host);
		await options.runScript(options.shell, app.stage, ['-DiagnosticImage', diagnostic, '-LocalCopy', runtime.diag]);
		const cache = join(folder, 'project');
		await mkdir(cache);
		const name = await options.runScript(options.shell, app.prepare, ['-DiagnosticImage', diagnostic, '-CacheRoot', cache]);
		runtime.project = join(cache, name, 'trace.gproj');
		if (!await IsUsable(runtime)) throw new Error('Staging finished without producing the DLL and native project');
		// Mod imagesets and styles are registered in this file, so its layout must be recognized.
		BuildManagedProject(await readFile(runtime.project, 'utf8'), ['probe.imageset'], ['probe.styles']);
		await options.verify(runtime, dayz);
		return runtime;
	} catch (error) {
		// This folder is new and never had mod links, so deleting it cannot reach a mod.
		await rm(folder, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }).catch(() => {});
		throw error;
	}
}

/**
 * Returns a usable runtime, staging a new one when DayZ or the preview host changed.
 * A failed refresh keeps the last working set and is not retried until something changes.
 */
export async function EnsureRuntime({ home, env, appFolder, dayzFolder, force = false, steamRoots = [], shell = 'pwsh', runScript = RunScript, verify = VerifyRuntime, log = () => {} }) {
	const state = await ReadState(home);
	const fromEnv = { key: null, host: env.NIH_VENDOR_PREVIEW_HOST, diag: env.NIH_STAGED_DIAG_DLL, project: env.NIH_NATIVE_PROJECT };
	if (!state.active && fromEnv.host && fromEnv.diag && fromEnv.project && await IsUsable(fromEnv)) {
		state.active = fromEnv;
		log('Adopted the preview files from the current NIH_ environment variables.');
	}
	const hasActive = await IsUsable(state.active);
	const dayz = await FindDayZ(dayzFolder ? [dayzFolder] : [state.dayz, env.NIH_DAYZ_ROOT], dayzFolder ? [] : steamRoots);
	state.dayz = dayz;
	let app;
	try {
		const folder = appFolder || state.app;
		if (!folder) throw new MissingFolderError('app', 'The Layout Studio folder has not been chosen yet');
		app = await FindAppFiles(folder);
		state.app = resolve(folder);
	} catch (error) {
		if (appFolder || force || !hasActive || !state.app) {
			if (hasActive) await WriteState(home, state);
			throw error;
		}
		log(`Could not check for updates: ${error.message}. Using the existing preview files.`);
		return { ...state.active, dayz, refreshed: false };
	}
	const key = await GetBuildKey(dayz, app.host);
	if (!force && hasActive && state.active.key === key) {
		await WriteState(home, state);
		return { ...state.active, dayz, refreshed: false };
	}
	if (!force && hasActive && state.failed?.key === key) {
		await WriteState(home, state);
		log(`Using the previous preview files. The current DayZ build did not work with this preview host: ${state.failed.reason}`);
		return { ...state.active, dayz, refreshed: false };
	}
	log('DayZ or the preview host changed. Preparing new preview files...');
	try {
		const runtime = await StageRuntime(home, app, dayz, key, { shell, runScript, verify });
		state.previous = hasActive ? state.active : null;
		state.active = runtime;
		state.failed = null;
		await WriteState(home, state);
		log('New preview files rendered a test layout and are now in use.');
		return { ...runtime, dayz, refreshed: true };
	} catch (error) {
		state.failed = { key, reason: error.message };
		await WriteState(home, state);
		if (!hasActive) throw error;
		log(`The new preview files did not work, so the previous ones stay in use: ${error.message}`);
		return { ...state.active, dayz, refreshed: false };
	}
}
