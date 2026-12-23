import type { StoredDependency } from "../project/DependencyStore";
import type { ProjectWorkspaceModel } from "../project/ProjectTypes";

interface DependencyPanelProps {
	projects: ProjectWorkspaceModel[];
	pending: StoredDependency[];
	notice: string | null;
	loading: boolean;
	onMove: (index: number, offset: number) => void;
	onRemove: (index: number) => void;
	onLoadPending: () => void;
	onForgetPending: () => void;
}

export function DependencyPanel({ projects, pending, notice, loading, onMove, onRemove, onLoadPending, onForgetPending }: DependencyPanelProps) {
	if (projects.length === 0 && pending.length === 0 && !notice)
		return null;
	return (
		<section className="dependency-panel" aria-label="Dependency mods">
			{projects.length > 0 && <div className="dependency-heading">Dependencies<span title="When two mods define the same style, font or imageset name, the property pickers list the higher one. The Enfusion view resolves resources itself and ignores this order.">picker order</span></div>}
			{projects.map((project, index) => (
				<div className="dependency-row" key={`${project.name}:${index}`}>
					<span className="dependency-name" title={project.name}>{index + 1}. {project.name}</span>
					<button disabled={loading || index === 0} aria-label={`Move ${project.name} up`} title="Move up" onClick={() => onMove(index, -1)}>↑</button>
					<button disabled={loading || index === projects.length - 1} aria-label={`Move ${project.name} down`} title="Move down" onClick={() => onMove(index, 1)}>↓</button>
					<button disabled={loading} aria-label={`Unload ${project.name}`} title="Unload" onClick={() => onRemove(index)}>×</button>
				</div>
			))}
			{pending.length > 0 && (
				<div className="dependency-pending">
					<div>Used with this project before:</div>
					{pending.map((dependency) => <strong key={dependency.id}>{dependency.name}</strong>)}
					<div className="dependency-pending-actions">
						<button disabled={loading} onClick={onLoadPending}>{loading ? "Loading…" : "Load"}</button>
						<button disabled={loading} onClick={onForgetPending}>Forget</button>
					</div>
				</div>
			)}
			{notice && <div className="dependency-notice" role="alert">{notice}</div>}
		</section>
	);
}
