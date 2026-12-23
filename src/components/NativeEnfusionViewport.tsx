import { useEffect, useRef, useState, useSyncExternalStore, type PointerEvent } from "react";
import type { LayoutNode } from "../model/LayoutTypes";
import type { Rect } from "../renderer/LayoutMath";
import { BuildNativeWidgetIdentityMap } from "../renderer/NativeWidgetIdentity";
import { GetGuideTargets, SnapToGuides, type GuideLine, type GuideRect } from "./SmartGuides";
import { NATIVE_ENDPOINT, type NativeConnection, type NativeCaptureToken } from "./NativeConnection";

// Groups edits made in the same moment. Renders are serialized and only the newest
// queued one runs, so no longer wait is needed to protect the native host.
const CAPTURE_DELAY_MS = 40;
// A normal update finishes sooner than this, so its notice would only flicker.
const BUSY_NOTICE_DELAY_MS = 500;
/** How close an edge must be to a guide, in pixels on the user's screen at any zoom. */
const GUIDE_DISTANCE_PX = 6;

type NativeRect = {
	path: string;
	name: string;
	x: number;
	y: number;
	width: number;
	height: number;
	visible?: boolean;
};
type PreviewState = {
	phase: "pending" | "rendering" | "ready" | "error";
	message: string;
	frameUrl: string | null;
};
type GeometryState = {
	phase: "pending" | "measuring" | "ready" | "unavailable";
	message: string;
	rows: NativeRect[];
	sourceKey: string;
	epoch?: number;
};
type DragMode = "move" | "nw" | "n" | "ne" | "e" | "se" | "s" | "sw" | "w";
type DragState = {
	pointerId: number;
	mode: DragMode;
	path: string;
	sourceKey: string;
	startX: number;
	startY: number;
	initial: NativeRect;
	current: NativeRect;
	parent: Rect;
	node: LayoutNode;
	/** Parent position on screen, which layout coordinates are relative to. */
	parentOrigin: { x: number; y: number };
	guideTargets: GuideRect[];
	guides: GuideLine[];
	/** Layout pixels per screen pixel at the current zoom. */
	pixelSize: number;
};

export function GetManipulatedRect(initial: NativeRect, mode: DragMode, dx: number, dy: number): NativeRect {
	let { x, y, width, height } = initial;
	if (mode === "move") { x += dx; y += dy; }
	else {
		if (mode.includes("w")) { x += dx; width -= dx; }
		if (mode.includes("e")) width += dx;
		if (mode.includes("n")) { y += dy; height -= dy; }
		if (mode.includes("s")) height += dy;
		if (width < 2) { if (mode.includes("w")) x -= 2 - width; width = 2; }
		if (height < 2) { if (mode.includes("n")) y -= 2 - height; height = 2; }
	}
	return { ...initial, x, y, width, height };
}

/**
 * Snaps the edges being dragged to a grid measured from the parent, as layout positions are.
 * An axis the pointer has not moved along keeps its exact value.
 */
export function SnapRect(rect: NativeRect, initial: NativeRect, mode: DragMode, origin: { x: number; y: number }, grid: number): NativeRect {
	if (!(grid > 0)) return rect;
	function SnapAxis(start: number, size: number, initialStart: number, initialSize: number, offset: number, movesStart: boolean, movesEnd: boolean): [number, number] {
		if (start === initialStart && size === initialSize) return [start, size];
		const Snap = (value: number) => Math.round((value - offset) / grid) * grid + offset;
		if (mode === "move") return [Snap(start), size];
		const nextStart = movesStart ? Snap(start) : start;
		const nextEnd = movesEnd ? Snap(start + size) : start + size;
		return nextEnd - nextStart >= 2 ? [nextStart, nextEnd - nextStart] : [start, size];
	}
	const [x, width] = SnapAxis(rect.x, rect.width, initial.x, initial.width, origin.x, mode.includes("w"), mode.includes("e"));
	const [y, height] = SnapAxis(rect.y, rect.height, initial.y, initial.height, origin.y, mode.includes("n"), mode.includes("s"));
	return { ...rect, x, y, width, height };
}

function FindSourceParent(roots: readonly LayoutNode[], target: LayoutNode): LayoutNode | null {
	function Search(nodes: readonly LayoutNode[], parent: LayoutNode | null): LayoutNode | null | undefined {
		for (const node of nodes) {
			if (node === target) return parent;
			const found = Search(node.children, node);
			if (found !== undefined) return found;
		}
		return undefined;
	}
	return Search(roots, null) ?? null;
}

function IsManagedContainer(node: LayoutNode | null): boolean {
	return !!node && /(?:gridspacer|wrapspacer|scrollwidget)/i.test(node.type);
}

type NativeResponse = {
	sessionId?: string;
	status?: string;
	nativeOnly?: boolean;
	lastError?: string | null;
	error?: string;
	frame?: { sequence?: number; width?: number; height?: number; url?: string; sha256?: string };
};

// Geometry rectangles come from Enfusion. Hierarchical paint order is used only
// to rank those measured rectangles, never to infer layout geometry.
export function GetNativeHitStack(rows: readonly NativeRect[], x: number, y: number): NativeRect[] {
	return rows.filter(row => row.width > 0 && row.height > 0 &&
		x >= row.x && y >= row.y && x < row.x + row.width && y < row.y + row.height)
		.sort((a, b) => ComparePaths(b.path, a.path));
}

export function FindNativeHit(rows: readonly NativeRect[], x: number, y: number): NativeRect | null {
	return GetNativeHitStack(rows, x, y)[0] ?? null;
}

// A child is above its own parent. Across separate sibling branches, the later
// branch is above the earlier one regardless of their relative nesting depths.
// ComparePaths follows that order by comparing sibling indices first.

function ComparePaths(a: string, b: string): number {
	const left = a.split(".").map(Number);
	const right = b.split(".").map(Number);
	for (let i = 0; i < Math.min(left.length, right.length); ++i) {
		if (left[i] !== right[i]) return left[i] - right[i];
	}
	return left.length - right.length;
}

export function ResolveNodeAtPath(roots: readonly LayoutNode[], path: string): LayoutNode | null {
	const indices = path.split(".").map(Number);
	if (!indices.length || indices.some(index => !Number.isSafeInteger(index) || index < 0)) return null;
	let children: readonly LayoutNode[] = roots;
	let node: LayoutNode | null = null;
	for (const index of indices) {
		node = children[index] ?? null;
		if (!node) return null;
		children = node.children;
	}
	return node;
}

async function ReadGeometry(sequence: number, sourceHash: string, signal: AbortSignal): Promise<NativeRect[]> {
	const response = await fetch(`${NATIVE_ENDPOINT}/geometry/${sequence}`, { cache: "no-store", signal });
	if (!response.ok) throw new Error(`Unified native geometry unavailable (HTTP ${response.status}).`);
	const data = await response.json() as { sequence?: number; sha256?: string; nodes?: NativeRect[] };
	if (data.sequence !== sequence || data.sha256 !== sourceHash || !Array.isArray(data.nodes) || !data.nodes.length)
		throw new Error("Native frame and geometry revision mismatch.");
	if (data.nodes.some(row => !/^\d+(?:\.\d+)*$/.test(row.path) ||
		![row.x, row.y, row.width, row.height].every(Number.isFinite)))
		throw new Error("Invalid native geometry rectangles.");
	return data.nodes;
}

/** Renders a layout and downloads its frame, checking that both belong to the request. */
async function RequestFrame(source: string, width: number, height: number, sessionId: string, signal: AbortSignal) {
	const response = await fetch(`${NATIVE_ENDPOINT}/render`, {
		method: "POST", headers: { "Content-Type": "application/json" },
		body: JSON.stringify({ source, width, height }), cache: "no-store", signal
	});
	const data = await response.json() as NativeResponse;
	if (!response.ok || data.nativeOnly !== true || data.status !== "ready" || !data.frame)
		throw new Error(data.error || data.lastError || `Native service returned HTTP ${response.status}.`);
	if (data.sessionId !== sessionId) throw new Error("Native renderer session changed. Retry native capture.");
	if (data.frame.width !== width || data.frame.height !== height ||
		!Number.isSafeInteger(data.frame.sequence) || !/^\/frame\/[0-9]+\.bmp$/.test(data.frame.url || ""))
		throw new Error("Native service reported invalid frame metadata.");
	const frameResponse = await fetch(`${NATIVE_ENDPOINT}${data.frame.url}`, { cache: "no-store", signal });
	if (!frameResponse.ok) throw new Error(`Native frame unavailable (HTTP ${frameResponse.status}).`);
	const bmp = await frameResponse.blob();
	if (bmp.size < 54) throw new Error("Native frame is truncated.");
	const header = new DataView(await bmp.slice(0, 26).arrayBuffer());
	if (header.getUint16(0, true) !== 0x4d42 || header.getInt32(18, true) !== width || Math.abs(header.getInt32(22, true)) !== height)
		throw new Error("Native frame header or dimensions do not match the requested viewport.");
	return { frame: data.frame, bmp };
}

function IsSameRect(a: NativeRect, b: NativeRect): boolean {
	return a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height;
}

function GetLocalRect({ current, parentOrigin }: DragState): Rect {
	return { x: current.x - parentOrigin.x, y: current.y - parentOrigin.y, width: current.width, height: current.height };
}

export function NativeEnfusionViewport({ connection, source, width, height, roots, selected, onSelect, onGeometryChange, onGeometryPreview, resourceNamespaces, snapSize, guidesEnabled }: {
	connection: NativeConnection;
	source: string;
	width: number;
	height: number;
	roots: readonly LayoutNode[];
	selected: LayoutNode | null;
	onSelect: (node: LayoutNode, additive?: boolean) => void;
	onGeometryChange: (node: LayoutNode, parent: Rect, rect: Rect) => void;
	/** Returns the layout source as it would be after the edit, without applying it. */
	onGeometryPreview: (node: LayoutNode, parent: Rect, rect: Rect) => string;
	resourceNamespaces: readonly string[];
	/** Grid size in layout pixels; 0 turns snapping off. */
	snapSize: number;
	guidesEnabled: boolean;
}) {
	const connectionStatus = useSyncExternalStore(connection.subscribe, connection.getSnapshot);
	const [revision, setRevision] = useState(0);
	const [drag, setDrag] = useState<DragState | null>(null);
	const dragRef = useRef<DragState | null>(null);
	const [interactionNote, setInteractionNote] = useState("");
	const [preview, setPreview] = useState<PreviewState>({ phase: "pending", message: "Native preview initialization pending", frameUrl: null });
	const [geometry, setGeometry] = useState<GeometryState>({ phase: "pending", message: "Native hit geometry pending", rows: [], sourceKey: "" });
	const latestRequestRef = useRef("");
	const captureRef = useRef<{ token: NativeCaptureToken; controller: AbortController } | null>(null);
	const captureControllersRef = useRef(new Set<AbortController>());
	const queueRef = useRef<Promise<void>>(Promise.resolve());
	const imageUrlRef = useRef<string | null>(null);
	const pendingRevokeRef = useRef<string[]>([]);
	const mountedRef = useRef(true);
	const resourcesKey = JSON.stringify(resourceNamespaces);
	const sourceKey = JSON.stringify([source, width, height, resourcesKey]);
	const viewKey = JSON.stringify([width, height, resourcesKey]);
	const viewKeyRef = useRef(viewKey);
	viewKeyRef.current = viewKey;
	// Set while a drag is being rendered live. It keeps the connection from treating
	// those extra frames as an outside change to the verified one.
	const liveRef = useRef<{ token: NativeCaptureToken | null; running: boolean; stopped: boolean }>({ token: null, running: false, stopped: false });
	// Keeps the selection box in place between dropping a widget and measuring it again.
	const [droppedRect, setDroppedRect] = useState<NativeRect | null>(null);
	const [showBusy, setShowBusy] = useState(false);
	const isBusy = preview.phase === "pending" || preview.phase === "rendering";

	useEffect(() => {
		if (!isBusy) { setShowBusy(false); return; }
		const timer = window.setTimeout(() => setShowBusy(true), BUSY_NOTICE_DELAY_MS);
		return () => window.clearTimeout(timer);
	}, [isBusy]);

	function ShowFrame(bmp: Blob): string {
		const nextUrl = URL.createObjectURL(bmp);
		// Revoke the previous URL only after the new image finishes loading.
		if (imageUrlRef.current) pendingRevokeRef.current.push(imageUrlRef.current);
		imageUrlRef.current = nextUrl;
		return nextUrl;
	}

	useEffect(() => {
		mountedRef.current = true;
		return () => {
			mountedRef.current = false;
			captureControllersRef.current.forEach(controller => controller.abort());
			captureControllersRef.current.clear();
			if (imageUrlRef.current) URL.revokeObjectURL(imageUrlRef.current);
			pendingRevokeRef.current.forEach(url => URL.revokeObjectURL(url));
			pendingRevokeRef.current = [];
		};
	}, []);

	useEffect(() => {
		let cancelled = false;
		let capture: NativeCaptureToken | null = null;
		const controller = new AbortController();
		const signal = controller.signal;
		const requestId = JSON.stringify([source, width, height, resourcesKey, revision]);
		latestRequestRef.current = requestId;
		dragRef.current = null;
		setDrag(null);
		// Keep the last completed BMP visible during the next native capture.
		// Its geometry is stale and must not be used for hit-testing or edits.
		setPreview(previous => ({ ...previous, phase: "pending", message: "Updating native preview…" }));
		setGeometry(previous => ({ ...previous, phase: "pending", message: "Native geometry updating…", sourceKey: "" }));
		const timer = window.setTimeout(() => {
			queueRef.current = queueRef.current.catch(() => undefined).then(async () => {
				const isCurrent = () => !cancelled && mountedRef.current && latestRequestRef.current === requestId && (!capture || connection.isCurrent(capture));
				if (!isCurrent()) return;
				if (!source.trim()) {
					setPreview(previous => ({ ...previous, phase: "error", message: "The layout source is empty. Open or create a valid DayZ layout." }));
					return;
				}
				await connection.check();
				if (!isCurrent()) return;
				capture = connection.beginCapture();
				if (!capture) {
					setPreview(previous => ({ ...previous, phase: "error", message: connection.getSnapshot().message }));
					return;
				}
				captureRef.current = { token: capture, controller };
				captureControllersRef.current.add(controller);
				setPreview(previous => ({ ...previous, phase: "rendering", message: "Rendering through the native Enfusion host…" }));
				let renderedFrame: NativeResponse["frame"] | undefined;
				try {
					const syncResponse = await fetch(`${NATIVE_ENDPOINT}/resources/sync`, {
						method: "POST", headers: { "Content-Type": "application/json" },
						body: JSON.stringify({ namespaces: JSON.parse(resourcesKey) }), cache: "no-store", signal
					});
					const syncResult = await syncResponse.json() as { error?: string };
					if (!syncResponse.ok) throw new Error(`Native resource preparation: ${syncResult.error || `HTTP ${syncResponse.status}`}`);
					if (!isCurrent()) return;
					const { frame, bmp } = await RequestFrame(source, width, height, capture.sessionId, signal);
					if (!isCurrent()) {
						// A newer edit is already queued. This frame is still newer than the one on
						// screen, so show it; its geometry is stale and stays unavailable.
						if (mountedRef.current && connection.isCurrent(capture) && viewKeyRef.current === viewKey) {
							const frameUrl = ShowFrame(bmp);
							setPreview(previous => ({ ...previous, frameUrl }));
						}
						return;
					}
					renderedFrame = frame;
					setPreview({ phase: "ready", message: `Native frame #${frame.sequence}`, frameUrl: ShowFrame(bmp) });
				} catch (error) {
					if (!isCurrent()) return;
					const details = error instanceof Error ? error.message : String(error);
					connection.failCapture(capture, details);
					await connection.check();
					if (!isCurrent()) return;
					setPreview(previous => ({ ...previous, phase: "error", message: error instanceof TypeError && /fetch/i.test(details)
						? "Native renderer service is unavailable. Start the service and retry." : details }));
					return;
				}
				if (!isCurrent()) return;
				setGeometry({ phase: "measuring", message: "Measuring native widget hit rectangles…", rows: [], sourceKey: "" });
				try {
					if (!renderedFrame?.sequence || !renderedFrame.sha256) throw new Error("Native service did not bind geometry to the frame source hash.");
					const rows = await ReadGeometry(renderedFrame.sequence, renderedFrame.sha256, signal);
					// Geometry endpoints lack a session ID. Recheck the service after both
					// downloads so sequence numbers reused by a restarted service cannot pass.
					await connection.checkFresh();
					if (!isCurrent()) return;
					if (!connection.completeCapture(capture, renderedFrame.sequence)) throw new Error("Native frame is no longer current. Retry native capture.");
					setGeometry({ phase: "ready", message: `${rows.length} native hit rectangles`, rows, sourceKey, epoch: capture.epoch });
					setDroppedRect(null);
				} catch (error) {
					if (isCurrent()) {
						const message = `Native hit testing unavailable: ${error instanceof Error ? error.message : String(error)}. Check the unified native host and its matching geometry output.`;
						connection.failCapture(capture, message);
						setGeometry({ phase: "unavailable", message, rows: [], sourceKey: "" });
						setPreview(previous => ({ ...previous, phase: "error", message }));
					}
				}
			}).finally(() => {
				captureControllersRef.current.delete(controller);
				if (capture) connection.cancelCapture(capture);
			});
		}, CAPTURE_DELAY_MS);
		return () => {
			cancelled = true;
			window.clearTimeout(timer);
			// Let an obsolete POST finish before the queued capture starts: aborting
			// HTTP does not cancel native work and would make the next POST race it.
			if (!mountedRef.current) controller.abort();
			if (!mountedRef.current && capture) connection.cancelCapture(capture);
			if (captureRef.current?.controller === controller) captureRef.current = null;
		};
	}, [connection, source, width, height, revision, sourceKey, resourcesKey]);

	useEffect(() => {
		if (connectionStatus.phase === "disconnected" || (geometry.epoch !== undefined && geometry.epoch !== connectionStatus.epoch) || (captureRef.current && captureRef.current.token.epoch !== connectionStatus.epoch)) {
			captureRef.current?.controller.abort();
			captureRef.current = null;
			dragRef.current = null;
			setDrag(null);
			setGeometry(previous => ({ ...previous, phase: "unavailable", sourceKey: "", epoch: undefined }));
			setPreview(previous => ({ ...previous, phase: "error", message: `${connectionStatus.message} Retry native capture when ready.` }));
		}
	}, [connectionStatus.epoch, connectionStatus.phase, connectionStatus.message, geometry.epoch]);

	const hasGeometry = connectionStatus.phase !== "disconnected" && geometry.epoch === connectionStatus.epoch && preview.phase === "ready" && geometry.phase === "ready" && geometry.sourceKey === sourceKey;
	const canSelect = hasGeometry && connectionStatus.phase === "connected";
	// Live drag frames put the connection in its rendering phase. The geometry measured
	// before the drag still describes the committed source, so the drag stays valid.
	const canEdit = canSelect || (hasGeometry && drag !== null);
	const identity = canEdit ? BuildNativeWidgetIdentityMap(roots, geometry.rows) : null;
	const selectedPath = identity && selected ? identity.bySourceNode.get(selected) : undefined;
	const selectedRectangle = selectedPath ? geometry.rows.find(row => row.path === selectedPath) ?? null : null;
	const selectedParent = selected ? FindSourceParent(roots, selected) : null;
	const managedSelection = !!selectedRectangle && IsManagedContainer(selectedParent);
	const managedParentName = selectedParent?.name?.trim() || selectedParent?.type || "layout container";
	const selectedNativeParentPath = selectedPath?.split(".").slice(0, -1).join(".") ?? "";
	const parentIdentityVerified = !!selectedNativeParentPath && identity?.byNativePath.get(selectedNativeParentPath) === selectedParent;
	const editableSelection = !!selectedRectangle && parentIdentityVerified && !managedSelection;
	const displayedRect = drag && drag.sourceKey === sourceKey ? drag.current : selectedRectangle ?? (geometry.phase === "pending" || geometry.phase === "measuring" ? droppedRect : null);
	const resizeHandles: DragMode[] = ["nw", "n", "ne", "e", "se", "s", "sw", "w"];

	function ToLayoutPoint(event: PointerEvent<HTMLDivElement>): { x: number; y: number } {
		const bounds = event.currentTarget.getBoundingClientRect();
		return { x: (event.clientX - bounds.left) * width / bounds.width, y: (event.clientY - bounds.top) * height / bounds.height };
	}

	function HandlePointerDown(event: PointerEvent<HTMLDivElement>) {
		if (!canSelect || event.button !== 0 || dragRef.current) return;
		const point = ToLayoutPoint(event);
		const target = event.target as HTMLElement;
		const handle = target.closest<HTMLElement>("[data-native-resize-handle]")?.dataset.nativeResizeHandle as DragMode | undefined;
		const selectableRows = geometry.rows.filter(row => identity?.byNativePath.has(row.path));
		const candidates = GetNativeHitStack(selectableRows, point.x, point.y);
		// Alt+click cycles through overlapping native rectangles without moving any widget.
		// This makes background parents selectable without letting them obscure children.
		if (event.altKey && !handle) {
			if (!candidates.length) return;
			const selectedIndex = candidates.findIndex(row => row.path === selectedPath);
			const nextRow = candidates[(selectedIndex + 1) % candidates.length];
			const nextNode = identity?.byNativePath.get(nextRow.path);
			if (nextNode) {
				event.preventDefault();
				onSelect(nextNode);
				setInteractionNote(`Overlap selection ${((selectedIndex + 1) % candidates.length) + 1}/${candidates.length} (Alt+click to cycle)`);
			}
			return;
		}
		// When a widget is already selected, pressing inside its measured rectangle
		// starts a drag of that widget instead of reselecting an overlapping sibling.
		// Alt+click above still allows users to cycle through all overlapping nodes.
		const selectedContainsPoint = !!selectedRectangle && point.x >= selectedRectangle.x &&
			point.y >= selectedRectangle.y && point.x < selectedRectangle.x + selectedRectangle.width &&
			point.y < selectedRectangle.y + selectedRectangle.height;
		const keepSelected = !!selectedRectangle && (handle || (selectedContainsPoint && !event.ctrlKey && !event.metaKey));
		const hit = keepSelected ? selectedRectangle : candidates[0] ?? null;
		if (!hit) return;
		const node = identity?.byNativePath.get(hit.path);
		if (!node) return;
		event.preventDefault();
		onSelect(node, event.ctrlKey || event.metaKey);
		if (event.ctrlKey || event.metaKey) return;
		const parentPath = hit.path.split(".").slice(0, -1).join(".");
		const parentNode = FindSourceParent(roots, node);
		if (!parentPath) { setInteractionNote("Root widgets are not directly movable in this prototype."); return; }
		if (IsManagedContainer(parentNode)) { setInteractionNote(""); return; }
		if (identity?.byNativePath.get(parentPath) !== parentNode) {
			setInteractionNote("Native parent identity is not verified. Direct manipulation is disabled for this widget.");
			return;
		}
		const parentRow = geometry.rows.find(row => row.path === parentPath);
		if (!parentRow) { setInteractionNote("The selected widget has no measured native parent. Direct manipulation is unavailable."); return; }
		const next: DragState = {
			pointerId: event.pointerId, mode: handle || "move", path: hit.path, sourceKey,
			startX: point.x, startY: point.y, initial: { ...hit }, current: { ...hit },
			parent: { x: 0, y: 0, width: parentRow.width, height: parentRow.height },
			node, parentOrigin: { x: parentRow.x, y: parentRow.y },
			guideTargets: GetGuideTargets(geometry.rows, hit.path), guides: [],
			pixelSize: width / event.currentTarget.getBoundingClientRect().width
		};
		liveRef.current.token = null;
		liveRef.current.stopped = false;
		setDroppedRect(null);
		setInteractionNote("");
		dragRef.current = next;
		setDrag(next);
		event.currentTarget.setPointerCapture(event.pointerId);
	}

	function HandlePointerMove(event: PointerEvent<HTMLDivElement>) {
		const active = dragRef.current;
		if (!active || active.pointerId !== event.pointerId || active.sourceKey !== sourceKey) return;
		const point = ToLayoutPoint(event);
		const free = GetManipulatedRect(active.initial, active.mode, point.x - active.startX, point.y - active.startY);
		// Alt places a widget freely without turning the setting off.
		const gridRect = SnapRect(free, active.initial, active.mode, active.parentOrigin, event.altKey ? 0 : snapSize);
		const snapped = guidesEnabled && !event.altKey
			? SnapToGuides(free, gridRect, active.initial, active.mode, active.guideTargets, GUIDE_DISTANCE_PX * active.pixelSize)
			: { rect: gridRect, lines: [] };
		// Between snap positions nothing changed, so keep the object and skip a needless render.
		const isSame = IsSameRect(snapped.rect, active.current);
		if (isSame && snapped.lines.length === active.guides.length) return;
		const next = { ...active, current: isSame ? active.current : snapped.rect, guides: snapped.lines };
		dragRef.current = next;
		setDrag(next);
		StartLiveFrames();
	}

	/** Renders the newest drag position after each finished frame, until the pointer rests. */
	function StartLiveFrames() {
		const live = liveRef.current;
		if (live.running || live.stopped) return;
		live.running = true;
		const controller = new AbortController();
		captureControllersRef.current.add(controller);
		queueRef.current = queueRef.current.catch(() => undefined).then(async () => {
			let rendered: NativeRect | null = null;
			while (mountedRef.current) {
				const active = dragRef.current;
				if (!active || active.current === rendered) return;
				live.token ??= connection.beginCapture();
				const token = live.token;
				if (!token || !connection.isCurrent(token)) { live.stopped = true; return; }
				rendered = active.current;
				const { bmp } = await RequestFrame(onGeometryPreview(active.node, active.parent, GetLocalRect(active)), width, height, token.sessionId, controller.signal);
				if (!mountedRef.current || !dragRef.current || !connection.isCurrent(token)) return;
				const frameUrl = ShowFrame(bmp);
				setPreview(previous => ({ ...previous, frameUrl }));
			}
		}).catch(() => {
			// The outline still follows the pointer, and the render after the drop reports any error.
			live.stopped = true;
		}).finally(() => {
			live.running = false;
			captureControllersRef.current.delete(controller);
		});
	}

	function FinishDrag(event: PointerEvent<HTMLDivElement>, commit: boolean) {
		const active = dragRef.current;
		if (!active || active.pointerId !== event.pointerId) return;
		dragRef.current = null;
		setDrag(null);
		if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
		if (liveRef.current.token) {
			// The screen shows a preview, so render the real source even if nothing is committed.
			// That capture replaces the live token; releasing it earlier would void the geometry.
			liveRef.current.token = null;
			setRevision(value => value + 1);
		}
		if (!commit || active.sourceKey !== sourceKey || !canEdit) return;
		const node = identity?.byNativePath.get(active.path);
		if (!node || IsManagedContainer(FindSourceParent(roots, node))) return;
		const parentPathForIdentity = active.path.split(".").slice(0, -1).join(".");
		if (identity?.byNativePath.get(parentPathForIdentity) !== FindSourceParent(roots, node)) return;
		const { initial, current } = active;
		if (IsSameRect(initial, current)) return;
		setDroppedRect(current);
		// The inverse geometry encoder expects parent-local coordinates, not absolute native screen coordinates.
		onGeometryChange(node, active.parent, GetLocalRect(active));
	}

	return (
		<div data-nih-native-viewport="true" onPointerDown={HandlePointerDown} onPointerMove={HandlePointerMove} onPointerUp={event => FinishDrag(event, true)} onPointerCancel={event => FinishDrag(event, false)} style={{ position: "relative", width, height, overflow: "hidden", background: "#23272e", color: "#fff", fontFamily: "system-ui, sans-serif", cursor: drag ? "grabbing" : canSelect ? "crosshair" : "default", touchAction: "none" }}>
			{preview.frameUrl && (
				<img src={preview.frameUrl} width={width} height={height} alt="DayZ Enfusion native-rendered layout preview" draggable={false} onLoad={() => {
					pendingRevokeRef.current.forEach(url => URL.revokeObjectURL(url));
					pendingRevokeRef.current = [];
				}} style={{ display: "block", width, height, imageRendering: "auto", pointerEvents: "none" }} />
			)}
			{displayedRect && (
				<div data-native-selection="true" style={{ position: "absolute", left: displayedRect.x, top: displayedRect.y, width: displayedRect.width, height: displayedRect.height, border: "1px solid #72c7ff", outline: "1px solid #101820", boxSizing: "border-box", pointerEvents: "none" }} />
			)}
			{drag?.guides.map(({ axis, position, from, to }) => (
				<div key={`${axis}:${position}`} data-native-guide={axis} style={{
					position: "absolute", background: "#ff4fa3", pointerEvents: "none",
					left: axis === "x" ? position - drag.pixelSize / 2 : from, top: axis === "x" ? from : position - drag.pixelSize / 2,
					width: axis === "x" ? drag.pixelSize : to - from, height: axis === "x" ? to - from : drag.pixelSize
				}} />
			))}
			{managedSelection && (
				<div data-native-managed-notice="true" role="status" aria-live="polite" style={{ position: "absolute", top: 12, left: 12, maxWidth: 410, zIndex: 5, background: "#202833f2", border: "1px solid #f7c66c", borderRadius: 6, boxShadow: "0 2px 12px #0009", padding: "11px 14px", pointerEvents: "none", fontSize: 13, lineHeight: 1.45 }}>
					<div style={{ fontWeight: 700, color: "#ffda8a", marginBottom: 5 }}>Managed widget — direct manipulation unavailable</div>
					<div><strong>{selectedParent?.type ?? "Layout container"}</strong>: {managedParentName} controls this widget's placement.</div>
					<div style={{ opacity: 0.88, marginTop: 4 }}>Select the parent to edit its layout properties. The child's own size can still be edited in the property inspector where DayZ supports it. Dragging and resize handles are disabled here until native-managed behavior is validated.</div>
				</div>
			)}
			{editableSelection && displayedRect && resizeHandles.map(mode => {
				const left = mode.includes("w") ? displayedRect.x : mode.includes("e") ? displayedRect.x + displayedRect.width : displayedRect.x + displayedRect.width / 2;
				const top = mode.includes("n") ? displayedRect.y : mode.includes("s") ? displayedRect.y + displayedRect.height : displayedRect.y + displayedRect.height / 2;
				return <div key={mode} data-native-resize-handle={mode} style={{ position: "absolute", left: left - 5, top: top - 5, width: 10, height: 10, border: "1px solid #111", background: "#72c7ff", boxSizing: "border-box", cursor: `${mode}-resize` }} />;
			})}
			{preview.phase !== "ready" && (!preview.frameUrl || preview.phase === "error" || showBusy) && (
				<div role={preview.phase === "error" ? "alert" : "status"} style={preview.frameUrl
					? { position: "absolute", top: 12, right: 12, zIndex: 8, maxWidth: 480, pointerEvents: "auto" }
					: { boxSizing: "border-box", width: "100%", height: "100%", padding: 32, display: "flex", alignItems: "center", justifyContent: "center" }} >
					<div style={{ maxWidth: preview.frameUrl ? 480 : 650, padding: preview.frameUrl ? 10 : 24, background: "#303742", border: "1px solid #566171", borderRadius: 8 }}>
						{!preview.frameUrl && <div style={{ fontWeight: 700, fontSize: 20, marginBottom: 12 }}>DayZ Native Preview</div>}
						<div style={{ fontSize: 15, whiteSpace: "pre-wrap", overflowWrap: "anywhere", marginBottom: 12 }}>{preview.message}</div>
						{preview.phase === "error" && (
							<><div style={{ fontSize: 13, opacity: 0.8, marginBottom: 12 }}>Native rendering is required. Verify DayZ Tools and the renderer host. No browser approximation will be displayed.</div>
							<button type="button" onClick={event => { event.stopPropagation(); setRevision(value => value + 1); }} style={{ padding: "8px 14px", cursor: "pointer" }}>Retry native capture</button></>
						)}
					</div>
				</div>
			)}
			{preview.phase === "ready" && <span aria-live="polite" style={{ position: "absolute", bottom: 8, right: 10, background: "#151a20dd", padding: "4px 8px", fontSize: 12, pointerEvents: "none", maxWidth: 540 }}>{preview.message} · {width}×{height} · {geometry.message}{identity && identity.unmatchedNative ? ` · ${identity.unmatchedNative} identity-unmatched (selection disabled)` : ""}{interactionNote ? ` · ${interactionNote}` : ""}</span>}
		</div>
	);
}
