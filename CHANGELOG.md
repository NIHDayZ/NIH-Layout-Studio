# Changelog

## Unreleased

- Image picker: **Browse images…** on `image0` to `image7` shows every loaded imageset as thumbnails, with search by image or imageset name. It also opens from **Add known property**.
- Image thumbnails in the inspector keep their proportions instead of stretching to a square.
- Unsaved layouts are backed up in the browser while you work. After a crash the welcome screen offers to restore them, and reopens their project. A file that changed on disk since is never overwritten: your version opens as a separate copy.
- Layout tabs: several layouts can be open at once, each with its own source, selection, undo history and unsaved mark. A file that is already open is shown again instead of opened twice.
- Opening another layout no longer discards unsaved changes. Closing an unsaved tab, opening another project, or leaving the page asks first.
- A standalone layout now opens beside the current project instead of closing the project.
- Added **New Layout** and **Close Layout** to the File menu.
- Finished the Figma redesign: menus moved to the title bar, and the welcome screen, dialogs, menus, hierarchy, inspector, Problems list and status bar now share one theme.
- `src/chrome.css` is now the only place that defines editor colors. The older olive theme that overrode the Figma palette is gone. Preview and widget colors are unchanged.
- Dependency and vanilla resource commands moved from **File** to **Project**. The resolution selector sits above the preview.
- Added title bar buttons for undo, redo and save, and toolbar buttons for smart guides and widget boundaries.
- Hierarchy branches can be folded. Selecting a widget in the preview or by search unfolds its branch.
- Problems can be shown under the DESIGN view by clicking the count in the status bar.
- Fixed Delete and other editor shortcuts acting on the layout while a tool dialog was open.
- Inter and IBM Plex Mono ship with the app, so text looks the same on every PC.
- Smart guides: a dragged widget snaps to the edges and centers of its parent and siblings, with a line showing the alignment. Guides win over the grid, and Alt ignores both.
- Snap to Grid works in the DESIGN view for moving and resizing. Hold Alt to place freely.
- `LayoutStudio.cmd` reinstalls packages after an update changes them.
- Updated Vite to 7.3.8, which fixes a critical flaw in network-exposed development servers.
- The DESIGN view redraws through Enfusion while you drag or resize, and about half a second sooner after every other edit.
- Added search by name or type to the hierarchy. Enter and Shift+Enter step through matches.
- Added **Move to Top Level** to the hierarchy menu, which moves a widget directly under the layout root.
- `LayoutStudio.cmd` starts the studio in one step and can add a desktop shortcut.
- The launcher prepares new native preview files when DayZ or the preview host changes, and keeps the previous set if the new one cannot render.
- Unloading a dependency now also removes its link from the staged native project, so the DESIGN view no longer resolves mods that are not loaded.
- Source-mode projects remember their dependency mods and load order in the browser and offer to load them again.
- Added a dependency list to the Project tab. Its order sets which mod the property pickers prefer; Enfusion ignores it.
- Loading the same dependency folder again refreshes it instead of adding a duplicate.
- The Problems tab lists images, imagesets, styles, and fonts missing from all loaded resources, and names the mod when the path shows it.

## 0.37.0 - Workbench inventory and editor onboarding

- Audited Workbench widget class inventory and expanded layout-facing schema coverage, preserving compatibility aliases.
- Exposed audited advanced and specialized widget types in the Add Widget menu with conservative default properties.
- Added a neutral first-run welcome screen with explicit project, layout, and sample-opening actions instead of loading a sample automatically.
- Fixed welcome-screen sizing and the transition into editing when creating a widget from an empty document.
- Expanded README and user-guide screenshots and workflow explanations.
- Added `resolve.preserveSymlinks: true` to support development from Windows mapped network drives.

## 0.36.0 - Distribution readiness

- Added explicit local-processing/privacy indicator in the application toolbar.
- Added browser capability detection for File System Access API source mode.
- Source-mode menu items are disabled with an explanation when the browser does not support direct filesystem access; Upload mode remains available.
- Added a React error boundary so malformed/unsupported resources cannot take down the entire app without a recovery screen.
- Added `npm run typecheck`, Node engine metadata, license metadata, `.gitignore`, deployment documentation, and GitHub Actions CI.
- Prepared the project for static hosting while retaining fully client-side file processing.

## 0.35.0

- State-aware `.styles` rendering for Normal, Focus, Disabled, hover-like, and pressed-like states.
- Added `disabled` schema support and parser completeness improvements.

## 0.34.0

- Applied resolved project/dependency/vanilla `.styles` definitions in the preview.
- Added style-provided fonts/colors, Normal-state nine-slice rendering, and ProgressBar `BarCenter` support.

## 0.33.0

- Added Workbench/API schema completeness improvements and real `.styles` parsing.

Earlier versions were iterative development builds leading to the public repository baseline.
