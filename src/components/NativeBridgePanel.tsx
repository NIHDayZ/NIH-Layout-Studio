import { useState } from "react";
import type { LayoutDocument } from "../model/LayoutTypes";
import { CompareNativeGeometry, type NativeBridgeRect, type NativeGeometryReport } from "../renderer/NativeGeometryComparison";
import { AttributeNativeDifferences, type NativeAttributionReport } from "../renderer/NativeGeometryAttribution";

type NativeResponse = { state: string; sequence?: number; error?: string; note?: string; nodes?: NativeBridgeRect[] };

/** Optional diagnostic bridge; the native result never changes the editor's layout solver or document. */
export function NativeBridgePanel({ source, document }: { source: string; document: LayoutDocument }) {
	const [status, setStatus] = useState("Not connected");
	const [sequence, setSequence] = useState<number | null>(null);
	const [submittedSource, setSubmittedSource] = useState<string | null>(null);
	const [submittedRoots, setSubmittedRoots] = useState<LayoutDocument["roots"] | null>(null);
	const [nodes, setNodes] = useState<NativeBridgeRect[]>([]);
	const [report, setReport] = useState<NativeGeometryReport | null>(null);
	const [attribution, setAttribution] = useState<NativeAttributionReport | null>(null);
	const [comparedSettings, setComparedSettings] = useState<{ width: number; height: number; tolerance: number } | null>(null);
	const [busy, setBusy] = useState(false);
	const [width, setWidth] = useState(1920);
	const [height, setHeight] = useState(1080);
	const [tolerance, setTolerance] = useState(1);
	const endpoint = "http://127.0.0.1:48761";
	const isStale = submittedSource !== null && submittedSource !== source;

	async function Send() {
		setBusy(true);
		setReport(null);
		setAttribution(null);
		setComparedSettings(null);
		setNodes([]);
		setSequence(null);
		setSubmittedSource(null);
		setSubmittedRoots(null);
		try {
			const currentSource = source;
			const currentRoots = structuredClone(document.roots);
			const response = await fetch(`${endpoint}/reload`, {
				method: "POST", headers: { "Content-Type": "text/plain; charset=utf-8" }, body: currentSource
			});
			const result = await response.json() as NativeResponse;
			if (!response.ok || result.sequence === undefined)
				throw new Error(result.error || `HTTP ${response.status}`);
			setSequence(result.sequence);
			setSubmittedSource(currentSource);
			setSubmittedRoots(currentRoots);
			setStatus(`Command #${result.sequence}: queued (native acknowledgment pending)`);
		} catch (error) {
			setStatus(`Bridge error: ${String(error)}`);
		} finally { setBusy(false); }
	}

	async function Check() {
		if (sequence === null || submittedSource === null || submittedRoots === null) return;
		setBusy(true);
		setReport(null);
		setAttribution(null);
		setComparedSettings(null);
		try {
			const response = await fetch(`${endpoint}/status?sequence=${sequence}`);
			const result = await response.json() as NativeResponse;
			if (!response.ok) throw new Error(result.error || `HTTP ${response.status}`);
			setNodes(result.nodes ?? []);
			setStatus(`Command #${sequence}: ${result.state}${result.note ? ` — ${result.note}` : ""}`);
			if (result.state === "measured" && result.nodes && !isStale) {
				const compared = CompareNativeGeometry(submittedRoots, result.nodes, { width, height }, tolerance);
				setReport(compared);
				setAttribution(AttributeNativeDifferences(submittedRoots, compared, { width, height }));
				setComparedSettings({ width, height, tolerance });
			}
		} catch (error) { setStatus(`Status error: ${String(error)}`); }
		finally { setBusy(false); }
	}

	function Recompare() {
		if (!submittedRoots || isStale || nodes.length === 0) return;
		try {
			const compared = CompareNativeGeometry(submittedRoots, nodes, { width, height }, tolerance);
			setReport(compared);
			setAttribution(AttributeNativeDifferences(submittedRoots, compared, { width, height }));
			setComparedSettings({ width, height, tolerance });
		}
		catch (error) { setStatus(`Comparison error: ${String(error)}`); }
	}

	function ExportReport() {
		if (!report || !attribution || !comparedSettings || sequence === null || isStale || !submittedRoots) return;
		const payload = {
			schema: "nih-native-attribution-v1", sequence,
			viewport: { width: comparedSettings.width, height: comparedSettings.height }, tolerance: comparedSettings.tolerance,
			sourceLength: submittedSource?.length ?? 0,
			comparisonBasis: "authored-snapshot (not guaranteed to match visual preview)",
			...report, attribution
		};
		const blob = new Blob([JSON.stringify(payload, null, 2) + "\n"], { type: "application/json" });
		const url = URL.createObjectURL(blob);
		try {
			const link = window.document.createElement("a");
			link.href = url;
			link.download = `NIH-Native-Attribution-${sequence}.json`;
			link.click();
		} finally { setTimeout(() => URL.revokeObjectURL(url), 1000); }
	}

	return <section aria-label="Native DayZ preview" style={{ padding: 8, borderTop: "1px solid #7775", fontSize: 12 }}>
		<strong>Native DayZ (experimental)</strong>
		<div style={{ display: "flex", gap: 6, marginTop: 6 }}>
			<button type="button" disabled={busy || !source.trim()} onClick={() => void Send()}>Send to Native</button>
			<button type="button" disabled={busy || sequence === null} onClick={() => void Check()}>Check result</button>
		</div>
		<div role="status" style={{ marginTop: 6, overflowWrap: "anywhere" }}>{status}</div>
		{isStale && <p role="alert">Source changed after this command. Comparison disabled until you send the current version again.</p>}
		<div style={{ display: "flex", flexWrap: "wrap", gap: 7, marginTop: 8 }}>
			<label>Native width <input style={{ width: 60 }} type="number" min="1" value={width} onChange={event => setWidth(Number(event.target.value))} /></label>
			<label>Height <input style={{ width: 60 }} type="number" min="1" value={height} onChange={event => setHeight(Number(event.target.value))} /></label>
			<label>Tolerance ±px <input style={{ width: 46 }} type="number" min="0" step="0.25" value={tolerance} onChange={event => setTolerance(Number(event.target.value))} /></label>
			<button type="button" disabled={busy || isStale || nodes.length === 0} onClick={Recompare}>Compare</button>
		</div>
		<p style={{ opacity: 0.8 }}>Viewport must match Buldozer's actual screen resolution. Comparison uses Studio's existing authored snapshot; unresolved Grid/Wrap/Scroll cases remain diagnostic, not parity claims.</p>
		{report && <div>
			<button type="button" disabled={isStale || !attribution} onClick={ExportReport}>Export native comparison JSON</button>
			{attribution && <details open><summary>First divergent ancestors — {attribution.groups.length} groups; {attribution.counts.firstObserved} first-observed; {attribution.counts.downstream} downstream; {attribution.counts.unresolvedAffected} affected by unresolved strategies</summary><div style={{ maxHeight: 260, overflow: "auto" }}>
				{attribution.groups.map(group => <div key={group.rootPath} style={{ padding: "4px 0", borderBottom: "1px solid #7773" }}>
					<strong>{group.rootPath} {group.name}</strong> — {group.affectedPaths} affected; {group.unresolvedAffectedPaths} with unresolved ancestor; max |Δ| {group.maxAbsoluteDelta?.toFixed(2) ?? "n/a"} px
				</div>)}
			</div><small>Ancestor grouping is diagnostic: a difference in a parent does not prove it caused child differences.</small></details>}
			<strong>{report.withinTolerance}/{report.matchedCount} matched paths within tolerance</strong>
			<div>{report.studioCount} Studio / {report.nativeCount} native; {report.differences.length} discrepancies; {report.issues.length} diagnostic warnings.</div>
			{report.differences.length > 0 && <details open><summary>Geometry differences</summary><div style={{ maxHeight: 260, overflow: "auto" }}>
				{report.differences.map(item => <div key={`${item.kind}:${item.path}`} style={{ padding: "4px 0", borderBottom: "1px solid #7773", overflowWrap: "anywhere" }}>
					<strong>{item.path} {item.name}</strong> — {item.kind}
					{item.delta && <div>Studio − native: x {item.delta.x.toFixed(2)}, y {item.delta.y.toFixed(2)}, w {item.delta.width.toFixed(2)}, h {item.delta.height.toFixed(2)} px</div>}
				</div>)}
			</div></details>}
			{report.issues.length > 0 && <details><summary>Unresolved / invalid geometry warnings</summary><pre style={{ whiteSpace: "pre-wrap" }}>{report.issues.join("\n")}</pre></details>}
		</div>}
		{nodes.length > 0 && <details><summary>{nodes.length} native rectangles</summary><pre style={{ whiteSpace: "pre-wrap", maxHeight: 240, overflow: "auto" }}>{nodes.map(n => `${n.path} ${n.name}: ${n.x},${n.y} ${n.width}×${n.height}`).join("\n")}</pre></details>}
	</section>;
}
