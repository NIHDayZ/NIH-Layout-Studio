import { useEffect, useRef } from "react";
import { Plus, X } from "lucide-react";

export interface LayoutTabItem {
	id: string;
	fileName: string;
	folder: string | null;
	title: string;
	dirty: boolean;
}

interface LayoutTabsProps {
	items: LayoutTabItem[];
	activeId: string | null;
	onActivate: (id: string) => void;
	onClose: (id: string) => void;
	onNew: () => void;
}

export function LayoutTabs({ items, activeId, onActivate, onClose, onNew }: LayoutTabsProps) {
	const activeRef = useRef<HTMLDivElement>(null);

	useEffect(() => { activeRef.current?.scrollIntoView({ block: "nearest", inline: "nearest" }); }, [activeId]);

	return (
		<nav className="nih-document-strip" aria-label="Open layouts">
			{items.map((item) => {
				const active = item.id === activeId;
				return (
					<div
						key={item.id}
						ref={active ? activeRef : undefined}
						className={`nih-document-tab${active ? " active" : ""}`}
						title={item.title}
						onMouseDown={(event) => { if (event.button === 1) event.preventDefault(); }}
						onAuxClick={(event) => { if (event.button === 1) onClose(item.id); }}
					>
						<button className="nih-document-open" aria-current={active ? "page" : undefined} onClick={() => onActivate(item.id)}>
							<span className="nih-document-filename">{item.fileName}</span>
							{item.folder && <span className="nih-document-folder">{item.folder}</span>}
							{item.dirty && <span className="nih-unsaved-dot" role="img" aria-label="Unsaved changes">●</span>}
						</button>
						<button className="nih-document-close" aria-label={`Close ${item.fileName}`} onClick={() => onClose(item.id)}><X size={13} /></button>
					</div>
				);
			})}
			<button className="icon-button" aria-label="New layout" title="New layout" onClick={onNew}><Plus size={16} /></button>
		</nav>
	);
}
