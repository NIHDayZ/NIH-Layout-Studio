import { stat } from 'node:fs/promises';
import { basename, dirname, resolve, relative, isAbsolute } from 'node:path';
import { createServer } from 'node:net';
import { fileURLToPath } from 'node:url';

export const NATIVE_PORT = 48762;
export const STUDIO_PORT = 5173;

const REQUIRED = [
	['NIH_VENDOR_PREVIEW_HOST', 'file', 'enfusionpreviewhost.exe'],
	['NIH_STAGED_DIAG_DLL', 'file', null],
	['NIH_DAYZ_ROOT', 'directory', null],
	['NIH_NATIVE_PROJECT', 'file', 'trace.gproj']
];

export async function IsLoopbackPortAvailable(port, host = '127.0.0.1') {
	return await new Promise(resolvePort => {
		const server = createServer();
		server.once('error', error => resolvePort({ ok: false, detail: error.code || error.message }));
		server.listen({ port, host, exclusive: true }, () => {
			server.close(() => resolvePort({ ok: true }));
		});
	});
}

export async function CheckNativeStudioPrerequisites(env, options = {}) {
	const errors = [];
	const warnings = [];
	const root = resolve(options.repoRoot || fileURLToPath(new URL('..', import.meta.url)));
	const checkPorts = options.checkPorts || IsLoopbackPortAvailable;
	const minimumNodeMajor = 20;
	const nodeParts = process.versions.node.split('.').map(Number);
	if (nodeParts[0] < minimumNodeMajor || (nodeParts[0] === 20 && nodeParts[1] < 19))
		errors.push('Node.js 20.19+ required');
	const paths = {};

	for (const [name, kind, expectedBase] of REQUIRED) {
		const value = env[name];
		if (!value?.trim()) {
			errors.push(`Missing ${name}`);
			continue;
		}
		if (!isAbsolute(value)) {
			errors.push(`${name} must be an absolute path`);
			continue;
		}
		const path = resolve(value);
		paths[name] = path;
		if (expectedBase && basename(path).toLowerCase() !== expectedBase)
			errors.push(`${name} must reference ${expectedBase}`);
		try {
			const info = await stat(path);
			if (kind === 'file' && !info.isFile()) errors.push(`${name} is not a file: ${path}`);
			if (kind === 'directory' && !info.isDirectory()) errors.push(`${name} is not a directory: ${path}`);
		} catch {
			errors.push(`${name} path does not exist: ${path}`);
		}
	}

	const resourceRoot = env.NIH_NATIVE_RESOURCE_ROOT || (process.platform === 'win32' ? 'P:\\' : null);
	if (resourceRoot) {
		if (!isAbsolute(resourceRoot)) errors.push('NIH_NATIVE_RESOURCE_ROOT must be an absolute directory');
		else {
			try {
				if (!(await stat(resourceRoot)).isDirectory()) errors.push('NIH_NATIVE_RESOURCE_ROOT is not a directory');
			} catch {
				errors.push(`NIH_NATIVE_RESOURCE_ROOT is missing: ${resourceRoot}`);
			}
		}
	}

	for (const path of ['tools/native-unified-host/server.mjs', 'node_modules/vite/bin/vite.js']) {
		try { if (!(await stat(resolve(root, path))).isFile()) errors.push(`Missing repo prerequisite: ${path}`); }
		catch { errors.push(`Missing repo prerequisite: ${path} (run npm ci)`); }
	}

	if (paths.NIH_NATIVE_PROJECT && paths.NIH_DAYZ_ROOT) {
		const projectDir = dirname(paths.NIH_NATIVE_PROJECT);
		const rel = relative(paths.NIH_DAYZ_ROOT, projectDir);
		if (!rel.startsWith('..') && !isAbsolute(rel))
			errors.push('Staged native project must not be inside NIH_DAYZ_ROOT');
		warnings.push('Use a disposable trace.gproj: resource sync changes this staged project and may create junctions/backups.');
	}

	if (!options.skipPortChecks) {
		for (const [port, name] of [[NATIVE_PORT, 'native service'], [STUDIO_PORT, 'Vite']]) {
			const result = await checkPorts(port);
			if (!result.ok) errors.push(`Port ${port} unavailable for ${name}: ${result.detail || 'bind failed'}`);
		}
	}
	return { ok: errors.length === 0, errors, warnings, ports: { native: NATIVE_PORT, vite: STUDIO_PORT } };
}

const entry = process.argv[1] ? resolve(process.argv[1]) : null;
if (entry === fileURLToPath(import.meta.url)) {
	const result = await CheckNativeStudioPrerequisites(process.env);
	for (const warning of result.warnings) console.warn(`WARNING: ${warning}`);
	for (const error of result.errors) console.error(`FAIL: ${error}`);
	if (result.ok) console.log('PASS: Native Studio preflight. Native executable render has NOT been tested.');
	process.exitCode = result.ok ? 0 : 1;
}
