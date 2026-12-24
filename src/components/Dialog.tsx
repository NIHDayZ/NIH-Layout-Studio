import { useEffect, useRef, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { X } from "lucide-react";

interface DialogProps {
	title: string;
	subtitle?: ReactNode;
	/** Accessible name when the visible title alone is not specific enough. */
	label?: string;
	/** While busy the dialog cannot be dismissed. */
	busy?: boolean;
	hint?: string;
	wide?: boolean;
	footer: ReactNode;
	children: ReactNode;
	onClose: () => void;
}

export function Dialog({ title, subtitle, label, busy = false, hint = "Esc to close", wide = false, footer, children, onClose }: DialogProps) {
	const dialogRef = useRef<HTMLDivElement>(null);

	useEffect(() => {
		const previousFocus = document.activeElement;
		if (!dialogRef.current?.contains(previousFocus))
			dialogRef.current?.focus();
		return () => {
			if (previousFocus instanceof HTMLElement && previousFocus.isConnected)
				previousFocus.focus();
		};
	}, []);

	return createPortal(
		<div className="modal-backdrop" onPointerDown={(event) => { if (event.target === event.currentTarget && !busy) onClose(); }}>
			<div
				ref={dialogRef}
				className={`nih-dialog${wide ? " wide" : ""}`}
				role="dialog"
				aria-modal="true"
				aria-label={label ?? title}
				tabIndex={-1}
				onKeyDown={(event) => {
					// Editor shortcuts such as Delete must not reach the layout behind the dialog.
					event.stopPropagation();
					if (event.key === "Escape" && !busy) {
						event.preventDefault();
						onClose();
					}
				}}
			>
				<header className="nih-dialog-header">
					<h2>{title}</h2>
					<button className="icon-button" aria-label="Close dialog" disabled={busy} onClick={onClose}><X size={16} /></button>
				</header>
				<div className="nih-dialog-body">
					{subtitle && <p className="nih-dialog-subtitle">{subtitle}</p>}
					{children}
				</div>
				<footer className="nih-dialog-footer"><span>{hint}</span>{footer}</footer>
			</div>
		</div>, document.body
	);
}
