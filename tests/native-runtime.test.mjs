import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { EnsureRuntime, MissingFolderError, ParseSteamLibraries, ReadState } from '../tools/native-unified-host/native-runtime.mjs';

const PROJECT = 'GameProjectClass {\n imageSets {\n }\n widgetStyles {\n }\n}\n';

async function Fixture(callback) {
	const root = await mkdtemp(join(tmpdir(), 'nih-native-runtime-'));
	const home = join(root, 'home'), app = join(root, 'app'), dayz = join(root, 'library/steamapps/common/DayZ');
	await mkdir(join(app, 'EnfusionRuntime/fixture'), { recursive: true });
	await mkdir(dayz, { recursive: true });
	await writeFile(join(app, 'EnfusionRuntime/fixture/EnfusionPreviewHost.exe'), 'host-1');
	await writeFile(join(app, 'EnfusionRuntime/stage_diag.ps1'), '');
	await writeFile(join(app, 'EnfusionRuntime/prepare_dayz_resources.ps1'), '');
	await writeFile(join(dayz, 'DayZDiag_x64.exe'), 'diag-1');
	const calls = [], logs = [];
	const Run = (options = {}) => EnsureRuntime({
		home, env: {}, appFolder: app, dayzFolder: dayz, log: message => logs.push(message),
		verify: async () => {},
		runScript: async (shell, script, args) => {
			calls.push(script);
			if (script.endsWith('stage_diag.ps1')) { await writeFile(args[3], 'dll'); return ''; }
			await mkdir(join(args[3], 'key'));
			await writeFile(join(args[3], 'key', 'trace.gproj'), PROJECT);
			return 'key';
		},
		...options
	});
	const Update = () => writeFile(join(dayz, 'DayZDiag_x64.exe'), 'diag-2 is larger');
	try { await callback({ root, home, app, dayz, calls, logs, Run, Update }); }
	finally { await rm(root, { recursive: true, force: true }); }
}
const Fail = async () => { throw new Error('Unsupported DayZDiag renderer ABI.'); };

test('stages once, then reuses the result until DayZ or the host changes', async () => {
	await Fixture(async ({ app, calls, Run, Update }) => {
		const first = await Run();
		assert.equal(first.refreshed, true);
		assert.equal(await readFile(first.host, 'utf8'), 'host-1');
		// Remembered folders are enough on later starts.
		assert.equal((await Run({ appFolder: undefined, dayzFolder: undefined })).refreshed, false);
		assert.equal(calls.length, 2);
		await Update();
		assert.equal((await Run()).refreshed, true);
		await writeFile(join(app, 'EnfusionRuntime/fixture/EnfusionPreviewHost.exe'), 'host-2');
		assert.equal((await Run()).refreshed, true);
		assert.equal((await Run({ force: true })).refreshed, true);
	});
});

test('a refresh that cannot render keeps the working set and is not retried', async () => {
	await Fixture(async ({ home, calls, logs, Run, Update }) => {
		const working = await Run();
		await Update();
		const kept = await Run({ verify: Fail });
		assert.equal(kept.diag, working.diag);
		assert.equal(kept.refreshed, false);
		assert.match(logs.join('\n'), /did not work.*Unsupported DayZDiag renderer ABI/);
		assert.equal((await readdir(join(home, 'runtime'))).length, 1);
		const count = calls.length;
		assert.equal((await Run()).diag, working.diag);
		assert.equal(calls.length, count);
		assert.notEqual((await Run({ force: true })).diag, working.diag);
		assert.equal((await ReadState(home)).previous.diag, working.diag);
	});
});

test('adopts the NIH_ variables and falls back to them', async () => {
	await Fixture(async ({ root, home, Run }) => {
		const env = { NIH_VENDOR_PREVIEW_HOST: join(root, 'EnfusionPreviewHost.exe'), NIH_STAGED_DIAG_DLL: join(root, 'old.dll'), NIH_NATIVE_PROJECT: join(root, 'trace.gproj') };
		for (const path of Object.values(env)) await writeFile(path, 'x');
		await assert.rejects(Run({ env, appFolder: undefined }), error => error instanceof MissingFolderError && error.kind === 'app');
		assert.equal((await ReadState(home)).active.diag, env.NIH_STAGED_DIAG_DLL);
		assert.equal((await Run({ verify: Fail })).diag, env.NIH_STAGED_DIAG_DLL);
	});
});

test('a first run that cannot render fails clearly', async () => {
	await Fixture(async ({ Run }) => { await assert.rejects(Run({ verify: Fail }), /Unsupported DayZDiag/); });
});

test('a missing app folder does not stop a working studio', async () => {
	await Fixture(async ({ app, Run }) => {
		const working = await Run();
		await rm(app, { recursive: true });
		assert.equal((await Run({ appFolder: undefined })).diag, working.diag);
		await assert.rejects(Run(), MissingFolderError);
	});
});

test('finds DayZ through the Steam libraries', async () => {
	await Fixture(async ({ root, dayz, Run }) => {
		const steam = join(root, 'steam');
		await mkdir(join(steam, 'steamapps'), { recursive: true });
		await writeFile(join(steam, 'steamapps/libraryfolders.vdf'), `"libraryfolders"\n{\n "0"\n {\n  "path"  "${join(root, 'library').replaceAll('\\', '\\\\')}"\n }\n}\n`);
		assert.equal((await Run({ dayzFolder: undefined, steamRoots: [steam] })).dayz, dayz);
		await assert.rejects(Run({ dayzFolder: join(root, 'nope') }), error => error.kind === 'dayz');
	});
	assert.deepEqual(ParseSteamLibraries('"path"\t\t"D:\\\\SteamLibrary"'), ['D:\\SteamLibrary']);
});
