import test from "node:test";
import assert from "node:assert/strict";
import { FilterImages } from "../.dependency-test-build/components/ImageSearch.js";

const SETS = [
	{ setName: "nih_icons", images: [{ name: "big_gear" }, { name: "gear" }, { name: "heart" }] },
	{ setName: "dayz_gui", images: [{ name: "gear_small" }, { name: "cursor" }] }
];
const Names = (query, setName) => FilterImages(SETS, query, setName).map((item) => `${item.setName}/${item.imageName}`);

test("an empty query lists everything in order, limited to the chosen imageset", () => {
	assert.equal(Names("  ").length, 5);
	assert.deepEqual(Names("", "dayz_gui"), ["dayz_gui/gear_small", "dayz_gui/cursor"]);
});

test("names starting with the query come first", () => {
	assert.deepEqual(Names("GEAR"), ["nih_icons/gear", "dayz_gui/gear_small", "nih_icons/big_gear"]);
});

test("every word must match the image or its imageset", () => {
	assert.deepEqual(Names("dayz gear"), ["dayz_gui/gear_small"]);
	assert.deepEqual(Names("heart", "dayz_gui"), []);
});
