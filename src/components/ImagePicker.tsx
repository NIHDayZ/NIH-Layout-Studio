import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import type { ResolvedImageResource } from "../project/ProjectTypes";
import { Dialog } from "./Dialog";
import type { ImageSetResourceOption } from "./PropertyInspector";
import { FilterImages, type ImageChoice } from "./ImageSearch";

const PAGE_SIZE = 240;
const TILE_SIZE = 64;

/** Draws one atlas region at its own proportions inside a square box. */
export function ImageThumbnail({ preview, size }: { preview?: ResolvedImageResource; size: number }) {
	if (!preview)
		return <span className="image-resource-preview missing" style={{ width: size, height: size }}>?</span>;
	const scale = size / Math.max(1, preview.width, preview.height);
	return (
		<span className="image-resource-preview" style={{ width: size, height: size }}>
			<span style={{
				width: Math.max(1, preview.width * scale),
				height: Math.max(1, preview.height * scale),
				backgroundImage: `url("${preview.url}")`,
				backgroundSize: `${preview.atlasWidth * scale}px ${preview.atlasHeight * scale}px`,
				backgroundPosition: `${-preview.x * scale}px ${-preview.y * scale}px`
			}} />
		</span>
	);
}

interface ImagePickerProps {
	options: ImageSetResourceOption[];
	current: ImageChoice | null;
	onPick: (choice: ImageChoice) => void;
	onClose: () => void;
}

const SOURCE_GROUPS = [["project", "Project"], ["dependency", "Dependencies"], ["vanilla", "Vanilla DayZ"]] as const;

function IsSameChoice(a: ImageChoice | null, b: ImageChoice) {
	return a?.setName === b.setName && a.imageName === b.imageName;
}

export function ImagePicker({ options, current, onPick, onClose }: ImagePickerProps) {
	const [query, setQuery] = useState("");
	const [setFilter, setSetFilter] = useState(current?.setName ?? "");
	const [selected, setSelected] = useState<ImageChoice | null>(current);
	const [limit, setLimit] = useState(PAGE_SIZE);
	const gridRef = useRef<HTMLDivElement>(null);
	const matches = useMemo(() => FilterImages(options, query, setFilter), [options, query, setFilter]);
	const selectedMatch = matches.find((item) => IsSameChoice(selected, item)) ?? null;
	const selectedIndex = selectedMatch ? matches.indexOf(selectedMatch) : -1;
	const shown = matches.slice(0, Math.max(limit, selectedIndex + 1));

	useEffect(() => { gridRef.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: "center" }); }, []);

	function ShowSet(name: string) {
		setSetFilter(name);
		setLimit(PAGE_SIZE);
		gridRef.current?.scrollTo({ top: 0 });
	}

	function OnGridKeyDown(event: KeyboardEvent<HTMLDivElement>) {
		const tiles = [...event.currentTarget.querySelectorAll<HTMLButtonElement>(".image-tile")];
		const index = tiles.indexOf(document.activeElement as HTMLButtonElement);
		if (index < 0)
			return;
		const columns = Math.max(1, tiles.filter((tile) => tile.offsetTop === tiles[0].offsetTop).length);
		const step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -columns, ArrowDown: columns }[event.key];
		if (step === undefined)
			return;
		event.preventDefault();
		const next = index + step;
		if (tiles[next]) {
			tiles[next].focus();
			setSelected(shown[next]);
		}
	}

	return (
		<Dialog
			title="Choose Image"
			wide
			hint={selectedMatch ? `set:${selectedMatch.setName} image:${selectedMatch.imageName}` : "Double-click an image to use it"}
			onClose={onClose}
			footer={<>
				<button onClick={onClose}>Cancel</button>
				<button className="primary" disabled={!selectedMatch} onClick={() => { if (selectedMatch) onPick(selectedMatch); }}>Use image</button>
			</>}
		>
			<div className="image-picker-search">
				<input
					autoFocus
					aria-label="Search images"
					placeholder="Search images or imagesets…"
					value={query}
					onChange={(event) => { setQuery(event.target.value); setLimit(PAGE_SIZE); }}
					onKeyDown={(event) => {
						if (event.key === "ArrowDown") {
							event.preventDefault();
							gridRef.current?.querySelector<HTMLButtonElement>(".image-tile")?.focus();
						} else if (event.key === "Enter" && matches.length > 0)
							onPick(selectedMatch ?? matches[0]);
					}}
				/>
				<span role="status">{matches.length} image{matches.length === 1 ? "" : "s"}</span>
			</div>
			<div className="image-picker-body">
				<nav className="image-picker-sets" aria-label="Imagesets">
					<button aria-current={setFilter === "" ? "true" : undefined} onClick={() => ShowSet("")}>All imagesets</button>
					{SOURCE_GROUPS.map(([source, label]) => {
						const sets = options.filter((option) => option.source === source);
						return sets.length > 0 && (
							<div key={source}>
								<div className="image-picker-group">{label}</div>
								{sets.map((option) => (
									<button key={option.setName} title={option.sourceLabel ? `${option.setName} · ${option.sourceLabel}` : option.setName} aria-current={setFilter === option.setName ? "true" : undefined} onClick={() => ShowSet(option.setName)}>
										<span>{option.setName}</span><small>{option.images.length}</small>
									</button>
								))}
							</div>
						);
					})}
				</nav>
				<div
					ref={gridRef}
					className="image-picker-grid"
					role="listbox"
					aria-label="Images"
					onKeyDown={OnGridKeyDown}
					onScroll={(event) => {
						const { scrollTop, scrollHeight, clientHeight } = event.currentTarget;
						if (shown.length < matches.length && scrollTop + clientHeight > scrollHeight - 400)
							setLimit(shown.length + PAGE_SIZE);
					}}
				>
					{matches.length === 0 && (
						<p>No images match.{setFilter && query && <> <button onClick={() => ShowSet("")}>Search all imagesets</button></>}</p>
					)}
					{shown.map((item) => {
						const width = item.preview?.logicalWidth ?? item.preview?.width;
						const height = item.preview?.logicalHeight ?? item.preview?.height;
						return (
							<button
								key={`${item.setName}/${item.imageName}`}
								className="image-tile"
								role="option"
								aria-selected={IsSameChoice(selected, item)}
								title={`${item.imageName}\n${item.setName}${width && height ? ` · ${width} × ${height}` : ""}${item.preview ? "" : "\nNo preview: its texture is not loaded or could not be read"}`}
								onClick={() => setSelected(item)}
								onDoubleClick={() => onPick(item)}
							>
								<ImageThumbnail preview={item.preview} size={TILE_SIZE} />
								<span>{item.imageName}</span>
								{!setFilter && <small>{item.setName}</small>}
							</button>
						);
					})}
				</div>
			</div>
		</Dialog>
	);
}
