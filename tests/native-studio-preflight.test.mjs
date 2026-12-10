import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CheckNativeStudioPrerequisites, NATIVE_PORT, STUDIO_PORT } from '../scripts/native-studio-preflight.mjs';

async function Fixture(callback) {
	const root = await mkdtemp(join(tmpdir(), 'nih-native-preflight-'));
	const projectDir = join(root, 'staging');
	const dayz = join(root, 'dayz');
	const assets = join(root, 'resources');
	const host = join(root, 'EnfusionPreviewHost.exe');
	const dll = join(root, 'diagnostic.dll');
	const project = join(projectDir, 'trace.gproj');
	await Promise.all([
		mkdir(projectDir, { recursive: true }),
		mkdir(dayz),
		mkdir(assets),
		mkdir(join(root, 'tools/native-unified-host'), { recursive: true }),
		mkdir(join(root, 'node_modules/vite/bin'), { recursive: true })
	]);
	await Promise.all([
		writeFile(host, ''),
		writeFile(dll, ''),
		writeFile(project, ''),
		writeFile(join(root, 'tools/native-unified-host/server.mjs'), ''),
		writeFile(join(root, 'node_modules/vite/bin/vite.js'), '')
	]);
	const env = {
		NIH_VENDOR_PREVIEW_HOST: host,
		NIH_STAGED_DIAG_DLL: dll,
		NIH_DAYZ_ROOT: dayz,
		NIH_NATIVE_PROJECT: project,
		NIH_NATIVE_RESOURCE_ROOT: assets
	};
	try { await callback({ root, env, dayz, project }); }
	finally { await rm(root, { recursive: true, force: true }); }
}

test('valid staged paths and free ports pass; does not claim host validation', async () => {
	await Fixture(async ({ root, env }) => {
		const ports = [];
		const result = await CheckNativeStudioPrerequisites(env, {
			repoRoot: root,
			checkPorts: async port => { ports.push(port); return { ok: true }; }
		});
		assert.equal(result.ok, true, result.errors.join('; '));
		assert.deepEqual(ports, [NATIVE_PORT, STUDIO_PORT]);
		assert.match(result.warnings.join(' '), /disposable/);
	});
});

test('missing environment and missing dependencies fail closed', async () => {
	await Fixture(async ({ root, env }) => {
		delete env.NIH_NATIVE_PROJECT;
		delete env.NIH_VENDOR_PREVIEW_HOST;
		const result = await CheckNativeStudioPrerequisites(env, { repoRoot: root, skipPortChecks: true });
		assert.equal(result.ok, false);
		assert.match(result.errors.join(' '), /NIH_NATIVE_PROJECT/);
		assert.match(result.errors.join(' '), /NIH_VENDOR_PREVIEW_HOST/);
	});
});

test('invalid host/project basename and staging inside DayZ are refused', async () => {
	await Fixture(async ({ root, env, dayz }) => {
		env.NIH_VENDOR_PREVIEW_HOST = env.NIH_STAGED_DIAG_DLL;
		env.NIH_NATIVE_PROJECT = join(dayz, 'trace.gproj');
		await writeFile(env.NIH_NATIVE_PROJECT, '');
		const result = await CheckNativeStudioPrerequisites(env, { repoRoot: root, skipPortChecks: true });
		assert.equal(result.ok, false);
		assert.match(result.errors.join(' '), /enfusionpreviewhost.exe/);
		assert.match(result.errors.join(' '), /inside NIH_DAYZ_ROOT/);
	});
});

test('occupied port fails preflight without launching anything', async () => {
	await Fixture(async ({ root, env }) => {
		const result = await CheckNativeStudioPrerequisites(env, {
			repoRoot: root,
			checkPorts: async port => port === STUDIO_PORT ? { ok: false, detail: 'EADDRINUSE' } : { ok: true }
		});
		assert.equal(result.ok, false);
		assert.match(result.errors.join(' '), /5173.*EADDRINUSE/);
	});
});
