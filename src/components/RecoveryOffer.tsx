import type { RecoverySession } from "../project/RecoveryStore";

interface RecoveryOfferProps {
	sessions: RecoverySession[];
	busy: boolean;
	onRestore: (session: RecoverySession) => void;
	onDiscard: (session: RecoverySession) => void;
}

export function RecoveryOffer({ sessions, busy, onRestore, onDiscard }: RecoveryOfferProps) {
	return (
		<section className="welcome-recovery" aria-label="Unsaved work">
			<div className="welcome-section-label">Unsaved work</div>
			{sessions.map((session) => (
				<div className="welcome-recovery-row" key={session.id}>
					<div>
						<strong>{session.layouts.map((layout) => layout.fileName).join(", ")}</strong>
						<span>{session.projectName ? `${session.projectName} · ` : ""}{new Date(session.savedAt).toLocaleString([], { dateStyle: "medium", timeStyle: "short" })}</span>
					</div>
					<button disabled={busy} onClick={() => onDiscard(session)}>Discard…</button>
					<button className="primary" disabled={busy} onClick={() => onRestore(session)}>Restore</button>
				</div>
			))}
		</section>
	);
}
