import { type CSSProperties, useEffect, useLayoutEffect, useMemo, useRef, useState, type DragEvent, type MouseEvent, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { createPortal } from "react-dom";
import { ChevronRight } from "lucide-react";
import type { LayoutNode } from "../model/LayoutTypes";
import { Dialog } from "./Dialog";
import { FilterTree, GetWidgetDisplayName, type TreeFilter } from "./TreeSearch";

interface ParentOption {
	id: string;
	label: string;
	type: string;
}

interface WidgetTreeProps {
	widgetCount: number;
	nodes: LayoutNode[];
	selected: LayoutNode | null;
	selectedIds: string[];
	onSelect: (node: LayoutNode, additive?: boolean) => void;
	onReparent: (nodeId: string, targetId: string) => void;
	onReorder: (nodeId: string, targetId: string, placement: "before" | "after") => void;
	onGetParentOptions: (node: LayoutNode) => ParentOption[];
	onMove: (nodeId: string, direction: -1 | 1) => void;
	onCopy: (node: LayoutNode) => void;
	onPasteChild: (node: LayoutNode) => void;
	onDuplicate: (node: LayoutNode) => void;
	onDelete: (node: LayoutNode) => void;
}

interface TreeNodeProps extends Omit<WidgetTreeProps, "nodes" | "widgetCount"> {
	node: LayoutNode;
	/** The layout root this widget belongs to. */
	root: LayoutNode;
	filter: TreeFilter | null;
	depth: number;
	/** Name path from the root. Node ids change on every parse, so folding follows names. */
	path: string;
	collapsedPaths: ReadonlySet<string>;
	onToggle: (path: string) => void;
}

type DropZone = "before" | "inside" | "after";

function GetParentLabel(label: string): { name: string; immediateParent: string; fullPath: string } {
	const parts = label.split(" › ").map((part) => part.trim().replace(/^"(.*)"$/, "$1"));
	return {
		name: parts[parts.length - 1] ?? label,
		immediateParent: parts.length > 1 ? parts[parts.length - 2] : "Root",
		fullPath: parts.join(" › ")
	};
}

function GetDropZone(event: DragEvent<HTMLButtonElement>): DropZone {
	const rect = event.currentTarget.getBoundingClientRect();
	const y = (event.clientY - rect.top) / Math.max(1, rect.height);
	if (y < 0.28)
		return "before";
	if (y > 0.72)
		return "after";
	return "inside";
}

function TreeNode({ node, root, filter, depth, path, collapsedPaths, onToggle, selected, selectedIds, onSelect, onReparent, onReorder, onGetParentOptions, onMove, onCopy, onPasteChild, onDuplicate, onDelete }: TreeNodeProps) {
	const [dropZone, setDropZone] = useState<DropZone | null>(null);
	const [menuPosition, setMenuPosition] = useState<{ top: number; left: number } | null>(null);
	const [parentPickerOpen, setParentPickerOpen] = useState(false);
	const [search, setSearch] = useState("");
	const [parentTargetId, setParentTargetId] = useState("");
	const menuRef = useRef<HTMLDivElement>(null);
	const menuAnchorRef = useRef<{ x: number; y: number } | null>(null);
	const isPrimary = selected?.id === node.id;
	const isSelected = selectedIds.includes(node.id);
	const widgetLabel = GetWidgetDisplayName(node);
	const isTopLevel = node === root || root.children.includes(node);
	const visibleChildren = filter ? node.children.filter((child) => filter.visibleIds.has(child.id)) : node.children;

	const expanded = filter !== null || !collapsedPaths.has(path);

	function CloseMenu() {
		menuAnchorRef.current = null;
		setMenuPosition(null);
	}

	// Position the floating menu using its actual rendered dimensions, not an
	// estimated menu height. Flip above the pointer when there is insufficient
	// room below and keep the entire menu inside the browser viewport.
	useLayoutEffect(() => {
		if (!menuPosition || !menuRef.current || !menuAnchorRef.current)
			return;
		const rect = menuRef.current.getBoundingClientRect();
		const anchor = menuAnchorRef.current;
		const margin = 8;
		const width = rect.width;
		const height = rect.height;
		const left = Math.max(margin, Math.min(anchor.x, window.innerWidth - width - margin));
		const desiredTop = anchor.y + height + margin > window.innerHeight
			? anchor.y - height
			: anchor.y;
		const top = Math.max(margin, Math.min(desiredTop, window.innerHeight - height - margin));
		if (Math.abs(menuPosition.left - left) > 0.5 || Math.abs(menuPosition.top - top) > 0.5)
			setMenuPosition({ left, top });
	}, [menuPosition]);

	useEffect(() => {
		if (!menuPosition)
			return;
		function OnPointerDown(event: PointerEvent) {
			const target = event.target as Node;
			if (!menuRef.current?.contains(target))
				CloseMenu();
		}
		function OnKeyDown(event: globalThis.KeyboardEvent) {
			if (event.key === "Escape")
				CloseMenu();
		}
		function OnViewportChange() {
			CloseMenu();
		}
		document.addEventListener("pointerdown", OnPointerDown);
		document.addEventListener("keydown", OnKeyDown);
		window.addEventListener("resize", OnViewportChange);
		window.addEventListener("scroll", OnViewportChange, true);
		return () => {
			document.removeEventListener("pointerdown", OnPointerDown);
			document.removeEventListener("keydown", OnKeyDown);
			window.removeEventListener("resize", OnViewportChange);
			window.removeEventListener("scroll", OnViewportChange, true);
		};
	}, [menuPosition]);

	useEffect(() => {
		if (!parentPickerOpen)
			return;
		function OnKeyDown(event: globalThis.KeyboardEvent) {
			if (event.key === "Escape")
				setParentPickerOpen(false);
		}
		document.addEventListener("keydown", OnKeyDown);
		return () => document.removeEventListener("keydown", OnKeyDown);
	}, [parentPickerOpen]);

	function OpenMenu(event: MouseEvent<HTMLButtonElement>) {
		event.preventDefault();
		event.stopPropagation();
		onSelect(node);
		menuAnchorRef.current = { x: event.clientX, y: event.clientY };
		setMenuPosition({ left: event.clientX, top: event.clientY });
	}

	function OpenKeyboardMenu(event: ReactKeyboardEvent<HTMLButtonElement>) {
		if (event.key !== "ContextMenu" && !(event.shiftKey && event.key === "F10"))
			return;
		event.preventDefault();
		const rect = event.currentTarget.getBoundingClientRect();
		menuAnchorRef.current = { x: rect.left + 16, y: rect.bottom };
		setMenuPosition({ left: rect.left + 16, top: rect.bottom });
		onSelect(node);
	}

	function Drop(event: DragEvent<HTMLButtonElement>) {
		event.preventDefault();
		event.stopPropagation();
		setDropZone(null);
		const nodeId = event.dataTransfer.getData("text/nih-layout-node");
		if (!nodeId || nodeId === node.id)
			return;
		const zone = GetDropZone(event);
		if (zone === "inside")
			onReparent(nodeId, node.id);
		else
			onReorder(nodeId, node.id, zone);
	}

	const allTargets = parentPickerOpen ? onGetParentOptions(node) : [];
	const availableTargets = allTargets.filter((target) => `${target.label} ${target.type}`.toLowerCase().includes(search.trim().toLowerCase()));
	const targetNameCounts = new Map<string, number>();
	for (const target of allTargets) {
		const name = GetParentLabel(target.label).name.toLocaleLowerCase();
		targetNameCounts.set(name, (targetNameCounts.get(name) ?? 0) + 1);
	}

	return (
		<div className="tree-node" data-tree-node={node.id}>
			<div className={`tree-row${isPrimary ? " selected" : isSelected ? " multi-selected" : ""}${dropZone ? ` drop-${dropZone}` : ""}${filter && !filter.matchIds.has(node.id) ? " filtered-context" : ""}`} style={{ "--tree-depth": depth } as CSSProperties}>
				{visibleChildren.length > 0
					? <button className="tree-toggle" aria-label={`${expanded ? "Collapse" : "Expand"} ${widgetLabel}`} aria-expanded={expanded} disabled={filter !== null} onClick={() => onToggle(path)}><ChevronRight size={13} /></button>
					: <span className="tree-toggle-spacer" />}
				<button
					className="tree-row-main"
					draggable
					onClick={(event) => onSelect(node, event.ctrlKey || event.metaKey)}
					onContextMenu={OpenMenu}
					onKeyDown={OpenKeyboardMenu}
					onDragStart={(event) => { event.dataTransfer.setData("text/nih-layout-node", node.id); event.dataTransfer.effectAllowed = "move"; }}
					onDragOver={(event) => { event.preventDefault(); event.dataTransfer.dropEffect = "move"; setDropZone(GetDropZone(event)); }}
					onDragLeave={(event) => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDropZone(null); }}
					onDragEnd={() => setDropZone(null)}
					onDrop={Drop}
					title={`${widgetLabel} · ${node.type.replace(/Class$/, "")} · Right-click for actions; top/bottom drop to reorder; center drop to reparent.`}
				>
					<span className="tree-name">{widgetLabel}</span>
					<span className="tree-type">{node.type.replace(/Class$/, "")}</span>
				</button>
			</div>
			{expanded && visibleChildren.length > 0 && (
				<div className="tree-children">
					{visibleChildren.map((child) => <TreeNode key={child.id} node={child} root={root} filter={filter} depth={depth + 1} path={`${path}/${child.name}`} collapsedPaths={collapsedPaths} onToggle={onToggle} selected={selected} selectedIds={selectedIds} onSelect={onSelect} onReparent={onReparent} onReorder={onReorder} onGetParentOptions={onGetParentOptions} onMove={onMove} onCopy={onCopy} onPasteChild={onPasteChild} onDuplicate={onDuplicate} onDelete={onDelete} />)}
				</div>
			)}
			{menuPosition && createPortal(
				<div ref={menuRef} role="menu" className="tree-context-menu" aria-label={`Actions for ${widgetLabel}`} style={{ top: menuPosition.top, left: menuPosition.left }} onPointerDown={(event) => event.stopPropagation()}>
					<button role="menuitem" onClick={() => { onMove(node.id, -1); CloseMenu(); }}>Move Up</button>
					<button role="menuitem" onClick={() => { onMove(node.id, 1); CloseMenu(); }}>Move Down</button>
					<button role="menuitem" onClick={() => { CloseMenu(); setParentTargetId(""); setSearch(""); setParentPickerOpen(true); }}>Move to Parent…</button>
					<button role="menuitem" disabled={isTopLevel} title={isTopLevel ? "Already at the top level" : `Move directly under ${GetWidgetDisplayName(root)}`} onClick={() => { onReparent(node.id, root.id); CloseMenu(); }}>Move to Top Level</button>
					<div className="tree-menu-separator" />
					<button role="menuitem" onClick={() => { onCopy(node); CloseMenu(); }}>Copy<span>Ctrl C</span></button>
					<button role="menuitem" onClick={() => { onPasteChild(node); CloseMenu(); }}>Paste Child</button>
					<button role="menuitem" onClick={() => { onDuplicate(node); CloseMenu(); }}>Duplicate</button>
					<button role="menuitem" className="danger" onClick={() => { onDelete(node); CloseMenu(); }}>Delete<span>Del</span></button>
				</div>, document.body
			)}
			{parentPickerOpen && (
				<Dialog
					title="Move to Parent"
					label={`Move ${widgetLabel} to parent`}
					subtitle={<>Move <strong>{widgetLabel}</strong>. All child widgets move with it.</>}
					hint="Esc to cancel"
					onClose={() => setParentPickerOpen(false)}
					footer={<>
						<button onClick={() => setParentPickerOpen(false)}>Cancel</button>
						<button className="primary" disabled={!allTargets.some((target) => target.id === parentTargetId)} onClick={() => { onReparent(node.id, parentTargetId); setParentPickerOpen(false); }}>Move widget</button>
					</>}
				>
					<input autoFocus aria-label="Search parent widgets" placeholder="Search destination widgets…" value={search} onChange={(event) => setSearch(event.target.value)} />
					<div className="nih-option-list" role="listbox" aria-label="Available parent widgets">
						{availableTargets.length === 0 && <p>No eligible parent widgets.</p>}
						{availableTargets.map((target) => {
							const presentation = GetParentLabel(target.label);
							const duplicated = (targetNameCounts.get(presentation.name.toLocaleLowerCase()) ?? 0) > 1;
							return <button key={target.id} type="button" className="nih-option" role="option" aria-selected={parentTargetId === target.id} title={presentation.fullPath} onClick={() => setParentTargetId(target.id)}>
								<span>{presentation.name}<small>{duplicated ? presentation.fullPath : `${presentation.immediateParent} · ${target.type.replace(/Class$/, "")}`}</small></span>
							</button>;
						})}
					</div>
					<p className="nih-dialog-subtitle">Only valid destinations are listed. Local position is kept, so the screen position may change. Undo reverses the move.</p>
				</Dialog>
			)}
		</div>
	);
}

/** Name paths of the widgets above the given widget. */
function GetAncestorPaths(nodes: LayoutNode[], targetId: string, parentPath = ""): string[] | null {
	for (const node of nodes) {
		const path = parentPath ? `${parentPath}/${node.name}` : node.name;
		if (node.id === targetId)
			return [];
		const below = GetAncestorPaths(node.children, targetId, path);
		if (below)
			return [path, ...below];
	}
	return null;
}

export function WidgetTree({ nodes, widgetCount, ...props }: WidgetTreeProps) {
	const [collapsedPaths, setCollapsedPaths] = useState<ReadonlySet<string>>(new Set());
	const [query, setQuery] = useState("");
	const treeRef = useRef<HTMLDivElement>(null);
	const filter = useMemo(() => FilterTree(nodes, query), [nodes, query]);
	const selectedId = props.selected?.id;
	const currentMatch = filter?.matches.findIndex((node) => node.id === selectedId) ?? -1;
	const isFiltered = filter !== null;

	// Clearing the search shows the whole tree again, so bring the chosen widget back into view.
	useEffect(() => {
		if (!isFiltered && selectedId)
			treeRef.current?.querySelector(`[data-tree-node="${CSS.escape(selectedId)}"] > .tree-row`)?.scrollIntoView({ block: "nearest" });
	}, [isFiltered]);

	// A widget picked in the preview or by search must never stay hidden in a folded branch.
	useEffect(() => {
		const ancestors = selectedId ? GetAncestorPaths(nodes, selectedId) : null;
		if (ancestors?.some((path) => collapsedPaths.has(path)))
			setCollapsedPaths((current) => new Set([...current].filter((path) => !ancestors.includes(path))));
	}, [selectedId]);

	function TogglePath(path: string) {
		setCollapsedPaths((current) => {
			const next = new Set(current);
			if (!next.delete(path))
				next.add(path);
			return next;
		});
	}

	function OnSearchKeyDown(event: ReactKeyboardEvent<HTMLInputElement>) {
		if (event.key === "Escape") {
			event.preventDefault();
			setQuery("");
		} else if (event.key === "Enter" && filter && filter.matches.length > 0) {
			event.preventDefault();
			const step = event.shiftKey ? -1 : 1;
			const start = currentMatch < 0 && step < 0 ? 0 : currentMatch;
			const next = filter.matches[(start + step + filter.matches.length) % filter.matches.length];
			props.onSelect(next);
			treeRef.current?.querySelector(`[data-tree-node="${CSS.escape(next.id)}"] > .tree-row`)?.scrollIntoView({ block: "nearest" });
		}
	}

	return (
		<div ref={treeRef} className="tree-panel-content">
			<div className="tree-search">
				<div className="tree-search-field">
					<input type="search" aria-label="Search widgets" placeholder="Search widgets…" title="Enter selects the next match, Shift+Enter the previous, Esc clears" value={query} onChange={(event) => setQuery(event.target.value)} onKeyDown={OnSearchKeyDown} />
					{filter && <span role="status">{filter.matches.length === 0 ? "No matches" : currentMatch >= 0 ? `${currentMatch + 1} of ${filter.matches.length}` : `${filter.matches.length} found`}</span>}
				</div>
				<div className="nih-panel-summary"><span>WIDGETS</span><span>{widgetCount}</span></div>
			</div>
			{nodes.filter((node) => !filter || filter.visibleIds.has(node.id)).map((node) => <TreeNode key={node.id} node={node} root={node} filter={filter} depth={0} path={node.name} collapsedPaths={collapsedPaths} onToggle={TogglePath} {...props} />)}
		</div>
	);
}
