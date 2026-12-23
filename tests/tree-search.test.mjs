import test from "node:test";
import assert from "node:assert/strict";
import { FilterTree } from "../.dependency-test-build/components/TreeSearch.js";

const Node = (name, type, children = [], properties = []) => ({ id: name, name, type: `${type}Class`, children, properties });
const TREE = [Node("Root", "FrameWidget", [
	Node("Header", "PanelWidget", [Node("CloseButton", "ButtonWidget"), Node("Title", "TextWidget")]),
	Node("Raw", "ButtonWidget", [], [{ name: "name", value: '"Save Button"' }])
])];
const Names = (query) => FilterTree(TREE, query).matches.map((node) => node.id);

test("matches names and types without case, in tree order", () => {
	assert.deepEqual(Names("BUTTON"), ["CloseButton", "Raw"]);
	assert.deepEqual(Names("textwidget"), ["Title"]);
	assert.deepEqual(Names("save"), ["Raw"]);
	assert.deepEqual(Names("button close"), ["CloseButton"]);
});

test("keeps the parents of a match visible but not its siblings", () => {
	assert.deepEqual([...FilterTree(TREE, "title").visibleIds].sort(), ["Header", "Root", "Title"]);
});

test("an empty query does not filter and an unknown one matches nothing", () => {
	assert.equal(FilterTree(TREE, "  "), null);
	assert.equal(FilterTree(TREE, "class").visibleIds.size, 0);
});
