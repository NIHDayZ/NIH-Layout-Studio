import { useEffect, useLayoutEffect, useMemo, useRef, useState, type DragEvent, type MouseEvent, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { createPortal } from "react-dom";
import type { LayoutNode } from "../model/LayoutTypes";
import { FilterTree, GetWidgetDisplayName, type TreeFilter } from "./TreeSearch";

interface ParentOption {
	id: string;
	label: string;
	type: string;
}

interface WidgetTreeProps {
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

interface TreeNodeProps extends Omit<WidgetTreeProps, "nodes"> {
	node: LayoutNode;
	/** The layout root this widget belongs to. */
	root: LayoutNode;
	filter: TreeFilter | null;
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

function TreeNode({ node, root, filter, selected, selectedIds, onSelect, onReparent, onReorder, onGetParentOptions, onMove, onCopy, onPasteChild, onDuplicate, onDelete }: TreeNodeProps) {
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
	const buttonStyle = { display: "block", width: "100%", textAlign: "left" as const, padding: "9px 12px", border: "0", background: "transparent", color: "#e2e8f0", cursor: "pointer", font: "inherit" };

	return (
		<div className="tree-node" data-tree-node={node.id} style={{ minWidth: 0 }}>
			<div className={`${isPrimary ? "tree-row selected" : isSelected ? "tree-row multi-selected" : "tree-row"}${dropZone ? ` drop-${dropZone}` : ""}`} style={{ display: "flex", width: "100%", minWidth: 0, boxSizing: "border-box", overflow: "hidden", opacity: filter && !filter.matchIds.has(node.id) ? 0.55 : 1 }}>
				<button
					className="tree-row-main"
					style={{ display: "flex", flex: "1 1 0", minWidth: 0, width: "100%", alignItems: "center", gap: 6, padding: "3px 6px", minHeight: 37, boxSizing: "border-box", overflow: "hidden", boxShadow: dropZone === "before" ? "inset 0 3px #55b4ff" : dropZone === "after" ? "inset 0 -3px #55b4ff" : undefined, backgroundColor: dropZone === "inside" ? "rgba(85, 180, 255, 0.16)" : undefined }}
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
					<span style={{ display: "flex", flex: "1 1 0", minWidth: 0, flexDirection: "column", textAlign: "left", gap: 1 }}>
						<span className="tree-name" style={{ display: "block", width: "100%", minWidth: 0, overflow: "hidden", whiteSpace: "nowrap", textOverflow: "ellipsis", lineHeight: "16px", fontSize: 12 }}>{widgetLabel}</span>
						<span style={{ display: "block", color: "#91a0ad", fontSize: 10, lineHeight: "12px", overflow: "hidden", whiteSpace: "nowrap", textOverflow: "ellipsis" }}>{node.type.replace(/Class$/, "")}</span>
					</span>
				</button>
			</div>
			{visibleChildren.length > 0 && (
				<div className="tree-children">
					{visibleChildren.map((child) => <TreeNode key={child.id} node={child} root={root} filter={filter} selected={selected} selectedIds={selectedIds} onSelect={onSelect} onReparent={onReparent} onReorder={onReorder} onGetParentOptions={onGetParentOptions} onMove={onMove} onCopy={onCopy} onPasteChild={onPasteChild} onDuplicate={onDuplicate} onDelete={onDelete} />)}
				</div>
			)}
			{menuPosition && createPortal(
				<div ref={menuRef} role="menu" aria-label={`Actions for ${widgetLabel}`} style={{ position: "fixed", top: menuPosition.top, left: menuPosition.left, zIndex: 12000, width: 198, maxWidth: "calc(100vw - 16px)", maxHeight: "calc(100vh - 16px)", overflowY: "auto", background: "#171c20", border: "1px solid #53606b", borderRadius: 5, boxShadow: "0 10px 32px rgba(0,0,0,.6)", padding: "4px 0" }} onPointerDown={(event) => event.stopPropagation()}>
					<button role="menuitem" style={buttonStyle} onClick={() => { onMove(node.id, -1); CloseMenu(); }}>Move Up</button>
					<button role="menuitem" style={buttonStyle} onClick={() => { onMove(node.id, 1); CloseMenu(); }}>Move Down</button>
					<button role="menuitem" style={buttonStyle} onClick={() => { CloseMenu(); setParentTargetId(""); setSearch(""); setParentPickerOpen(true); }}>Move to Parent…</button>
					<button role="menuitem" disabled={isTopLevel} title={isTopLevel ? "Already at the top level" : `Move directly under ${GetWidgetDisplayName(root)}`} style={{ ...buttonStyle, opacity: isTopLevel ? 0.45 : 1 }} onClick={() => { onReparent(node.id, root.id); CloseMenu(); }}>Move to Top Level</button>
					<div style={{ borderTop: "1px solid #38434b", margin: "4px 0" }} />
					<button role="menuitem" style={buttonStyle} onClick={() => { onCopy(node); CloseMenu(); }}>Copy</button>
					<button role="menuitem" style={buttonStyle} onClick={() => { onPasteChild(node); CloseMenu(); }}>Paste Child</button>
					<button role="menuitem" style={buttonStyle} onClick={() => { onDuplicate(node); CloseMenu(); }}>Duplicate</button>
					<button role="menuitem" style={{ ...buttonStyle, color: "#ff9696" }} onClick={() => { onDelete(node); CloseMenu(); }}>Delete</button>
				</div>, document.body
			)}
			{parentPickerOpen && createPortal(
				<div role="presentation" style={{ position: "fixed", inset: 0, zIndex: 12010, background: "rgba(0,0,0,.68)", display: "grid", placeItems: "center", padding: 16 }} onMouseDown={(event) => { if (event.target === event.currentTarget) setParentPickerOpen(false); }}>
					<div role="dialog" aria-modal="true" aria-label={`Move ${widgetLabel} to parent`} style={{ width: "min(560px, 100%)", maxHeight: "min(660px, calc(100vh - 32px))", display: "flex", flexDirection: "column", gap: 12, padding: 16, background: "#171c20", border: "1px solid #53606b", borderRadius: 8, color: "#e2e8f0", boxShadow: "0 16px 56px rgba(0,0,0,.7)" }}>
						<div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10 }}>
							<strong>Move {widgetLabel} to parent</strong>
							<button aria-label="Close parent picker" onClick={() => setParentPickerOpen(false)}>✕</button>
						</div>
						<input autoFocus aria-label="Search parent widgets" placeholder="Search parent widgets…" value={search} onChange={(event) => setSearch(event.target.value)} style={{ width: "100%", boxSizing: "border-box", padding: 10, background: "#0d1115", color: "#e2e8f0", border: "1px solid #53606b", borderRadius: 4 }} />
						<div role="listbox" aria-label="Available parent widgets" style={{ overflowY: "auto", minHeight: 100, maxHeight: "min(370px, 48vh)", border: "1px solid #36414a", borderRadius: 4 }}>
							{availableTargets.length === 0 && <p style={{ padding: 12, margin: 0 }}>No eligible parent widgets.</p>}
							{availableTargets.map((target) => {
								const presentation = GetParentLabel(target.label);
								const duplicated = (targetNameCounts.get(presentation.name.toLocaleLowerCase()) ?? 0) > 1;
								return <button key={target.id} type="button" role="option" aria-selected={parentTargetId === target.id} title={presentation.fullPath} onClick={() => setParentTargetId(target.id)} style={{ ...buttonStyle, background: parentTargetId === target.id ? "#28506b" : "transparent", borderBottom: "1px solid #2b343c", overflowWrap: "anywhere" }}>
									<strong style={{ display: "block", fontWeight: 500 }}>{presentation.name}</strong>
									<small style={{ display: "block", color: "#a5b4c2", marginTop: 2 }}>{duplicated ? presentation.fullPath : `${presentation.immediateParent} · ${target.type.replace(/Class$/, "")}`}</small>
								</button>;
							})}
						</div>
						<small style={{ color: "#a5b4c2" }}>Source-local position is retained; screen position may change. Undo reverses the move.</small>
						<div style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}>
							<button onClick={() => setParentPickerOpen(false)}>Cancel</button>
							<button disabled={!parentTargetId || !allTargets.some((target) => target.id === parentTargetId)} onClick={() => { if (allTargets.some((target) => target.id === parentTargetId)) { onReparent(node.id, parentTargetId); setParentPickerOpen(false); } }}>Move to Parent</button>
						</div>
					</div>
				</div>, document.body
			)}
		</div>
	);
}

export function WidgetTree({ nodes, ...props }: WidgetTreeProps) {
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
		<div ref={treeRef}>
			<div className="tree-search">
				<input type="search" aria-label="Search widgets" placeholder="Search name or type…" title="Enter selects the next match, Shift+Enter the previous, Esc clears" value={query} onChange={(event) => setQuery(event.target.value)} onKeyDown={OnSearchKeyDown} />
				{filter && <span role="status">{filter.matches.length === 0 ? "No matches" : currentMatch >= 0 ? `${currentMatch + 1} of ${filter.matches.length}` : `${filter.matches.length} found`}</span>}
			</div>
			{nodes.filter((node) => !filter || filter.visibleIds.has(node.id)).map((node) => <TreeNode key={node.id} node={node} root={node} filter={filter} {...props} />)}
		</div>
	);
}
