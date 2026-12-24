import type { LayoutProblem } from "../model/LayoutTypes";
import type { NativeCompatibilityDiagnostic } from "../renderer/engine/NativePropertyCompatibility";
import { NativeCompatibilityWarnings } from "./NativeCompatibilityWarnings";

interface ProblemsPanelProps {
	problems: LayoutProblem[];
	summary: string;
	nativeWarnings: NativeCompatibilityDiagnostic[];
	location: string;
	onNormalize: (problem: LayoutProblem) => void;
	onNormalizeAll: () => void;
}

const SOURCE_LABELS: Record<LayoutProblem["type"], string> = { format: "Formatting", duplicate: "Layout source", parse: "Layout parser", resource: "Resource resolver" };

export function ProblemsPanel({ problems, summary, nativeWarnings, location, onNormalize, onNormalizeAll }: ProblemsPanelProps) {
	return (
		<div className="problems-pane">
			<div className="problems-toolbar">
				<span>{summary}</span>
				<button disabled={!problems.some((problem) => problem.canNormalize)} onClick={onNormalizeAll}>Normalize All</button>
			</div>
			{problems.length > 0 && <div className="problem-columns" aria-hidden="true"><span>Severity</span><span>Message</span><span>Source</span><span>Location</span></div>}
			{problems.map((problem, index) => (
				<div className={`problem-row ${problem.severity}`} key={`${problem.line}-${problem.message}-${index}`}>
					<b className="problem-severity">{problem.severity === "error" ? "Error" : "Warning"}</b>
					<div className="problem-message">
						<span>{problem.message}</span>
						{problem.detail && <div className="problem-detail">{problem.detail}</div>}
					</div>
					<span className="problem-source">{SOURCE_LABELS[problem.type]}</span>
					<span className="problem-location">{location}:{problem.line}{problem.canNormalize && <button onClick={() => onNormalize(problem)}>Normalize Line</button>}</span>
				</div>
			))}
			{nativeWarnings.length > 0 && (
				<section className="native-compatibility-problems" aria-label="Native compatibility warnings">
					<div className="native-compatibility-problems-heading">
						Native loader compatibility · {nativeWarnings.length} warning{nativeWarnings.length === 1 ? "" : "s"}
					</div>
					<p>Native DayZ tests found class/property-order risks. These findings are read-only. Normalizing formatting does not repair them.</p>
					<NativeCompatibilityWarnings warnings={nativeWarnings} />
				</section>
			)}
		</div>
	);
}
