import test from 'node:test';
import assert from 'node:assert/strict';
import { access, lstat, mkdir, mkdtemp, readFile, readdir, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { NativeResourceManager } from '../tools/native-unified-host/native-resources.mjs';

const PROJECT = 'GameProjectClass {\n imageSets {\n  "gui/a.imageset"\n }\n widgetStyles {\n  "gui/a.styles"\n }\n}\n';

async function Fixture(callback) {
	const root = await mkdtemp(join(tmpdir(), 'nih-native-resources-'));
	const base = join(root, 'P'), stage = join(root, 'stage'), other = join(root, 'other');
	for (const mod of ['MyMod', 'NIH_UI_Assets']) {
		await mkdir(join(base, mod, 'GUI'), { recursive: true });
		await writeFile(join(base, mod, 'GUI', 'ui.imageset'), 'ImageSetClass {\n Name "ui"\n}\n');
	}
	await mkdir(stage);
	await mkdir(other);
	const project = join(stage, 'trace.gproj');
	await writeFile(project, PROJECT);
	const Links = async () => (await readdir(stage, { withFileTypes: true })).filter(entry => entry.isSymbolicLink()).map(entry => entry.name).sort();
	try { await callback({ base, stage, other, project, Links, Manager: () => new NativeResourceManager(project, base) }); }
	finally { await rm(root, { recursive: true, force: true }); }
}

test('a dependency that is no longer requested is unlinked, even after a restart', async () => {
	await Fixture(async ({ base, project, Links, Manager }) => {
		await Manager().Sync(['MyMod', 'NIH_UI_Assets']);
		assert.deepEqual(await Links(), ['MyMod', 'NIH_UI_Assets']);
		const result = await Manager().Sync(['MyMod']);
		assert.equal(result.changed, true);
		assert.deepEqual(await Links(), ['MyMod']);
		assert.doesNotMatch(await readFile(project, 'utf8'), /NIH_UI_Assets/);
		// The mod itself is untouched.
		await access(join(base, 'NIH_UI_Assets', 'GUI', 'ui.imageset'));
		assert.equal((await Manager().Sync(['MyMod'])).changed, false);
	});
});

test('links and folders the studio did not make are kept', async () => {
	await Fixture(async ({ stage, other, Links, Manager }) => {
		await symlink(other, join(stage, 'Elsewhere'), 'junction');
		await mkdir(join(stage, 'NIH_UI_Assets'));
		await Manager().Sync(['MyMod']);
		assert.deepEqual(await Links(), ['Elsewhere', 'MyMod']);
		assert.equal((await lstat(join(stage, 'NIH_UI_Assets'))).isDirectory(), true);
	});
});

test('a link to a deleted mod is removed', async () => {
	await Fixture(async ({ base, Links, Manager }) => {
		await Manager().Sync(['MyMod', 'NIH_UI_Assets']);
		await rm(join(base, 'NIH_UI_Assets'), { recursive: true });
		await Manager().Sync(['MyMod']);
		assert.deepEqual(await Links(), ['MyMod']);
	});
});

test('a failed sync puts removed links back', async () => {
	await Fixture(async ({ base, stage, project, Links, Manager }) => {
		await Manager().Sync(['NIH_UI_Assets']);
		const before = await readFile(project, 'utf8');
		// Make the project rewrite fail after the links have changed.
		await mkdir(join(base, 'Late'));
		const manager = Manager();
		const original = manager.projectPath;
		let reads = 0;
		Object.defineProperty(manager, 'projectPath', { get: () => ++reads > 1 ? join(stage, 'missing', 'trace.gproj') : original });
		await assert.rejects(manager.Sync(['Late']));
		assert.deepEqual(await Links(), ['NIH_UI_Assets']);
		assert.equal(await readFile(project, 'utf8'), before);
	});
});
