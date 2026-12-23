export interface GuideRect {
	path: string;
	x: number;
	y: number;
	width: number;
	height: number;
	visible?: boolean;
}

/** A line showing what a dragged widget is aligned with. */
export interface GuideLine {
	axis: "x" | "y";
	position: number;
	/** Extent along the other axis, covering the dragged widget and everything it lines up with. */
	from: number;
	to: number;
}

interface Span {
	start: number;
	end: number;
}

const SAME_POSITION = 0.01;

function GetSpan(rect: GuideRect, axis: "x" | "y"): Span {
	return axis === "x" ? { start: rect.x, end: rect.x + rect.width } : { start: rect.y, end: rect.y + rect.height };
}

function GetLines({ start, end }: Span): number[] {
	return [start, (start + end) / 2, end];
}

/** The parent and visible siblings of a widget, as measured by Enfusion. */
export function GetGuideTargets(rows: readonly GuideRect[], path: string): GuideRect[] {
	const parentPath = path.split(".").slice(0, -1).join(".");
	if (!parentPath)
		return [];
	return rows.filter((row) => row.path !== path && row.visible !== false && row.width > 0 && row.height > 0 &&
		(row.path === parentPath || row.path.slice(0, row.path.lastIndexOf(".")) === parentPath));
}

/**
 * Finds the nearest alignment on one axis. Moving considers both edges and the center;
 * resizing considers only the edge being dragged. Returns null when nothing is close enough.
 */
function FindOffset(span: Span, edge: "all" | "start" | "end", targets: readonly GuideRect[], axis: "x" | "y", threshold: number): number | null {
	const lines = edge === "all" ? GetLines(span) : [span[edge]];
	let best: number | null = null;
	for (const target of targets) {
		for (const position of GetLines(GetSpan(target, axis))) {
			for (const line of lines) {
				const offset = position - line;
				if (Math.abs(offset) <= threshold && (best === null || Math.abs(offset) < Math.abs(best)))
					best = offset;
			}
		}
	}
	return best;
}

function CollectLines(rect: GuideRect, edge: "all" | "start" | "end", targets: readonly GuideRect[], axis: "x" | "y"): GuideLine[] {
	const span = GetSpan(rect, axis);
	const across = axis === "x" ? "y" : "x";
	const own = GetSpan(rect, across);
	const result: GuideLine[] = [];
	for (const position of edge === "all" ? GetLines(span) : [span[edge]]) {
		const aligned = targets.filter((target) => GetLines(GetSpan(target, axis)).some((line) => Math.abs(line - position) < SAME_POSITION));
		if (aligned.length === 0)
			continue;
		const spans = [own, ...aligned.map((target) => GetSpan(target, across))];
		result.push({ axis, position, from: Math.min(...spans.map((item) => item.start)), to: Math.max(...spans.map((item) => item.end)) });
	}
	return result;
}

/**
 * Aligns a dragged rectangle with its targets. `free` follows the pointer exactly and
 * `fallback` is what applies on an axis without a nearby guide, such as the grid position.
 */
export function SnapToGuides<T extends GuideRect>(free: T, fallback: T, initial: T, mode: string, targets: readonly GuideRect[], threshold: number): { rect: T; lines: GuideLine[] } {
	const rect = { ...fallback };
	const snapped: Array<["x" | "y", "all" | "start" | "end"]> = [];
	for (const axis of ["x", "y"] as const) {
		const size = axis === "x" ? "width" : "height";
		// An axis the pointer has not moved along must not jump to a guide.
		if (free[axis] === initial[axis] && free[size] === initial[size])
			continue;
		const edge = mode === "move" ? "all" : mode.includes(axis === "x" ? "w" : "n") ? "start" : "end";
		const offset = FindOffset(GetSpan(free, axis), edge, targets, axis, threshold);
		if (offset === null)
			continue;
		const nextSize = edge === "all" ? free[size] : edge === "start" ? free[size] - offset : free[size] + offset;
		if (nextSize < 2 && edge !== "all")
			continue;
		rect[axis] = (edge === "end" ? free[axis] : free[axis] + offset) as T[typeof axis];
		rect[size] = nextSize as T[typeof size];
		snapped.push([axis, edge]);
	}
	// Collected last so each line reaches the widget's final position on both axes.
	return { rect, lines: snapped.flatMap(([axis, edge]) => CollectLines(rect, edge, targets, axis)) };
}
