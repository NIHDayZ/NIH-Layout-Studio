import test from "node:test";
import assert from "node:assert/strict";
import { GetGuideTargets, SnapToGuides } from "../.dependency-test-build/components/SmartGuides.js";

const Rect = (path, x, y, width, height, visible = true) => ({ path, x, y, width, height, visible });
const PARENT = Rect("0", 0, 0, 1000, 800);
const SIBLING = Rect("0.1", 300, 100, 200, 50);
const START = Rect("0.0", 20, 400, 100, 40);
function Snap(change, mode = "move", targets = [SIBLING], fallback) {
	const free = { ...START, ...change };
	const { rect, lines } = SnapToGuides(free, { ...free, ...fallback }, START, mode, targets, 6);
	return { rect: [rect.x, rect.y, rect.width, rect.height], lines };
}

test("targets are the parent and visible siblings only", () => {
	const rows = [PARENT, START, SIBLING, Rect("0.2", 0, 0, 10, 10, false), Rect("0.3", 0, 0, 0, 10), Rect("0.1.0", 0, 0, 5, 5), Rect("0.10", 0, 0, 5, 5)];
	assert.deepEqual(GetGuideTargets(rows, "0.0").map((row) => row.path), ["0", "0.1", "0.10"]);
	assert.deepEqual(GetGuideTargets(rows, "0"), []);
});

test("moving aligns left, center and right to the nearest line", () => {
	assert.deepEqual(Snap({ x: 304 }).rect, [300, 400, 100, 40]);
	assert.deepEqual(Snap({ x: 347 }).rect, [350, 400, 100, 40]);
	assert.deepEqual(Snap({ x: 398 }).rect, [400, 400, 100, 40]);
	assert.deepEqual(Snap({ x: 307 }).rect, [307, 400, 100, 40], "too far");
});

test("the line spans the widget and everything aligned with it", () => {
	assert.deepEqual(Snap({ x: 304 }).lines, [
		{ axis: "x", position: 300, from: 100, to: 440 },
		{ axis: "x", position: 400, from: 100, to: 440 }
	]);
});

test("resizing moves only the dragged edge", () => {
	assert.deepEqual(Snap({ width: 283 }, "e").rect, [20, 400, 280, 40]);
	const wide = SnapToGuides(Rect("0.0", 303, 400, 297, 40), Rect("0.0", 303, 400, 297, 40), Rect("0.0", 200, 400, 400, 40), "w", [SIBLING], 6);
	assert.deepEqual([wide.rect.x, wide.rect.width], [300, 300]);
});

test("an axis that did not move stays put, and one without a guide uses the fallback", () => {
	const nearRow = Rect("0.1", 300, 402, 200, 50);
	assert.equal(Snap({ x: 304 }, "move", [nearRow]).rect[1], 400);
	assert.deepEqual(Snap({ x: 304, y: 522 }, "move", [SIBLING], { x: 305, y: 520 }).rect, [300, 520, 100, 40]);
});
