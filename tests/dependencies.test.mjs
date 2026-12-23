import test from "node:test";
import assert from "node:assert/strict";
import { InsertInRememberedOrder, MoveItem } from "../.dependency-test-build/project/DependencyOrder.js";
import { FindMissingResources } from "../.dependency-test-build/project/ResourceDiagnostics.js";
import { BuildProjectWorkspace } from "../.dependency-test-build/project/ProjectWorkspace.js";
import { LayoutParser } from "../.dependency-test-build/parser/LayoutParser.js";

async function Workspace(name, files) {
	return BuildProjectWorkspace(Object.entries(files).map(([path, text]) => {
		const file = new File([text], path.split("/").pop());
		Object.defineProperty(file, "webkitRelativePath", { value: `${name}/${path}` });
		return file;
	}));
}

const IMAGESET = `ImageSetClass {\n Name "ui_icons"\n RefSize 64 64\n Images {\n  ImageSetDefClass gear {\n   Name "gear"\n   Pos 0 0\n   Size 32 32\n   Flags 0\n  }\n }\n}\n`;

function Layout(...properties) {
	return new LayoutParser().Parse(properties.map((property, index) => `ImageWidgetClass Image${index} {\n ${property}\n}\n`).join("")).roots;
}

test("moves within bounds and leaves the ends alone", () => {
	const items = ["a", "b", "c"];
	assert.deepEqual(MoveItem(items, 2, -1), ["a", "c", "b"]);
	assert.equal(MoveItem(items, 0, -1), items);
	assert.equal(MoveItem(items, 2, 1), items);
	assert.deepEqual(items, ["a", "b", "c"]);
});

test("a late dependency returns to its remembered priority", () => {
	const Ids = (items) => items.map((item) => item.id);
	const order = ["a", "b", "c"];
	assert.deepEqual(Ids(InsertInRememberedOrder([{ id: "a" }, { id: "c" }], { id: "b" }, order)), order);
	assert.deepEqual(Ids(InsertInRememberedOrder([{ id: "c" }], { id: "a" }, order)), ["a", "c"]);
	assert.deepEqual(Ids(InsertInRememberedOrder([{ id: "a" }], { id: "new" }, order)), ["a", "new"]);
});

test("names the unloaded mod, then clears when it is loaded", async () => {
	const project = await Workspace("MyMod", { "gui/a.layout": "" });
	const nodes = Layout('image0 "NIH_UI_Assets/GUI/gear.edds"', 'image0 "NIH_UI_Assets/GUI/gear.edds"');
	const problems = FindMissingResources(nodes, project, [], null);
	assert.equal(problems.length, 1);
	assert.match(problems[0].message, /isn't loaded: NIH_UI_Assets/);
	assert.match(problems[0].detail, /and 1 more/);
	const dependency = await Workspace("NIH_UI_Assets", { "GUI/gear.png": "x" });
	assert.deepEqual(FindMissingResources(nodes, project, [dependency], null), []);
});

test("a missing file in a loaded mod is not reported as an unloaded mod", async () => {
	const dependency = await Workspace("NIH_UI_Assets", { "GUI/gear.png": "x" });
	const [problem] = FindMissingResources(Layout('image0 "NIH_UI_Assets/GUI/typo.edds"'), null, [dependency], null);
	assert.match(problem.message, /not found in any loaded/);
});

test("checks imagesets and sprite names", async () => {
	const dependency = await Workspace("NIH_UI_Assets", { "GUI/ui_icons.imageset": IMAGESET });
	const vanilla = await Workspace("gui", { "readme.txt": "" });
	const problems = FindMissingResources(Layout('image0 "set:ui_icons image:gear"', 'image0 "set:ui_icons image:nope"', 'image0 "set:other image:gear"', 'image0 "set: image:"', 'image0 ""'), null, [dependency], vanilla);
	assert.deepEqual(problems.map((problem) => problem.detail.split("\n")[0]), ["nope (imageset ui_icons)", "other"]);
});

test("groups possible vanilla resources until the vanilla GUI is loaded", async () => {
	const project = await Workspace("MyMod", { "gui/a.layout": "" });
	const nodes = Layout('image0 "set:dayz_gui image:icon"', "style rover_sim_colorable", 'font "gui/fonts/Metron"');
	const grouped = FindMissingResources(nodes, project, [], null);
	assert.equal(grouped.length, 1);
	assert.match(grouped[0].message, /^3 resources not found\. Load the vanilla GUI/);
	const vanilla = await Workspace("gui", { "readme.txt": "" });
	assert.equal(FindMissingResources(nodes, project, [], vanilla).length, 3);
});

test("a present but undecodable font is not missing, and nothing is reported without roots", async () => {
	const vanilla = await Workspace("gui", { "fonts/Metron.fnt": "not a font" });
	const nodes = Layout('font "gui/fonts/Metron"');
	assert.deepEqual(FindMissingResources(nodes, null, [], vanilla), []);
	assert.deepEqual(FindMissingResources(nodes, null, [], null), []);
});

test("the same relative path in another mod does not satisfy a mod path", async () => {
	const other = await Workspace("OtherMod", { "GUI/gear.edds": "x" });
	const [problem] = FindMissingResources(Layout('image0 "NIH_UI_Assets/GUI/gear.edds"'), null, [other], null);
	assert.match(problem.message, /isn't loaded: NIH_UI_Assets/);
});

test("vanilla styles from the native service are known without the vanilla GUI folder", async () => {
	const project = await Workspace("MyMod", { "gui/a.layout": "" });
	const catalog = [{ name: "rover_sim_colorable", widgetType: "ImageWidget" }];
	assert.deepEqual(FindMissingResources(Layout("style rover_sim_colorable"), project, [], null, catalog), []);
	const [problem] = FindMissingResources(Layout("style nope"), project, [], null, catalog);
	assert.match(problem.message, /^Style not found in any loaded/);
});
