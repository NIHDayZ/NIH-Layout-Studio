# User Guide

This guide covers everyday workflows in NIH Layout Studio. For a fast first run, see the [Quick Start](QUICKSTART.md).

> **Note on wording:** NIH Layout Studio is under active development. Menu labels and panel names may change between releases. This guide describes workflows and concepts rather than exact button positions. If something differs in your version, check the [Changelog](../CHANGELOG.md).

## Contents

- [Core concepts](#core-concepts)
- [Loading files](#loading-files)
- [Setting up resource roots](#setting-up-resource-roots)
- [Viewing a layout](#viewing-a-layout)
- [Editing widgets](#editing-widgets)
- [Working with styles](#working-with-styles)
- [Working with imagesets](#working-with-imagesets)
- [Working with textures and fonts](#working-with-textures-and-fonts)
- [Saving your work](#saving-your-work)
- [Good habits](#good-habits)

## Core concepts

**Layout.** A `.layout` file describes a tree of UI widgets: containers, text, images, buttons, and so on. Each widget has properties such as position, size, color, and alignment.

**Resources.** Layouts refer to other files: imagesets, styles, fonts, and textures. NIH Layout Studio finds these for you.

**Resource roots.** The places NIH Layout Studio searches. There are three kinds:

| Root | Purpose | Writable? |
| --- | --- | --- |
| Project | The mod you are working on | Yes, in Source mode |
| Dependency mods | Other mods your project relies on | No |
| Vanilla DayZ GUI (`P:\gui`) | Base game UI resources | No |

**Resolution order.** In the property pickers, when a resource exists in more than one root, the first match wins: project, then dependency mods (in load order), then vanilla, then a fallback placeholder.

**Source mode vs Upload mode.** Source mode opens files directly and can save back to them. Upload mode loads a temporary copy and saves by exporting. See [Loading files](#loading-files).

## Editor overview

![NIH Layout Studio editor with neutral sample and source panel](images/editor-overview.png)

The preview canvas is in the middle, the project and hierarchy panes are on the left, the selected widget's properties are on the right, and **Design** and **Code** above the canvas switch between the preview and the layout source. Click the problem count in the status bar to list problems under the canvas.

## Loading files

Projects and layouts open from **File**. Dependency mods and vanilla GUI resources load from **Project**. The screenshots here still show the older layout.

![File menu with upload and source choices for projects, layouts, dependency mods and vanilla GUI](images/file-menu.png)

### Layout tabs

Each layout opens in its own tab above the canvas, with its own undo history. A dot marks unsaved changes. Close a tab with its × or the middle mouse button. Opening a different project closes the open tabs, after asking about any unsaved ones.

### Recovering unsaved work

Unsaved layouts are backed up in this browser about half a second after each change. If the studio closes before you save, the welcome screen lists them under **Unsaved work**. **Restore** reopens the project and the layouts, and may ask for access to the folder again. Undo history is not kept. Backups are removed when you save, close the tab without saving, or choose **Discard**. Clearing the browser's site data also removes them.

### Choosing images

Select an ImageWidget and click its thumbnail or **Browse images…**. Search by image or imageset name, or pick an imageset on the left. Double-click an image, or select it and press **Use image**. Images come from the project, its dependency mods and vanilla GUI, so load those first. A **?** means the texture is not loaded or could not be read; the image can still be used.

### Source mode

Use Source mode when you work on a real project folder and want **Save** and **Reload** to act on the actual files.

- Requires File System Access API support. Chrome and Edge on desktop are recommended.
- You grant access to specific files or folders. The app can only read and write what you select.
- Use **Reload** if files were changed outside the app (for example by another tool).

### Upload mode

Use Upload mode for quick inspection, or when your browser does not support Source mode.

- Files are read into the current browser session as a temporary copy.
- Your original files are not changed.
- Use **Export** or **Export As** to download your edits.
- Closing or refreshing the tab discards the session, so export before you leave.

## Setting up resource roots

For the most accurate preview, give the app all three kinds of roots:

1. **Project:** your mod's folder.
2. **Dependency mods:** add each mod your layouts use. For the native DESIGN view, the folder name must match the mod folder under the native resource root (`P:\` by default).
3. **Vanilla GUI:** the vanilla `P:\gui` content, or an extracted copy of it.

If an image, font, or style is missing from all roots, the app shows fallback or placeholder behavior instead of failing. The **Problems** tab lists what is missing and, when the path shows it, which mod to load. Without the vanilla GUI loaded, resources that could be vanilla are grouped into one entry.

**Dependency order.** Use the arrows in the dependency list at the top of the Project tab. When two mods define the same style, font or imageset name, the property pickers list the higher one. The native DESIGN view resolves resources through Enfusion and ignores this order.

**Remembered dependencies.** When you open a project with **Project (Source)**, the app remembers its dependency mods and their order in this browser. Next time, choose **Load** in the Project tab; the browser may ask you to allow folder access again. **Forget** drops the entries that are not loaded, and unloading a mod also stops it being remembered. Mods added with **Dependency Mod (Upload)** are remembered by name only, so you must add them again. Clearing site data removes the list.

## Viewing a layout

Open a `.layout` file to see it rendered. You can:

- Browse the **widget hierarchy** to see parent/child structure.
- Select a widget to see its **properties**.
- Check how styles apply, including state-aware previews (Normal, Focus, Disabled, hover-like, pressed-like).

> **Fidelity:** The preview aims for practical DayZ/Enfusion accuracy but is not the game engine. Runtime-only behavior and some specialized control or state behavior may look different in game. Always test final results in DayZ.

## Editing widgets

![ExamplePanel selected on the canvas with resize handles and editable properties](images/widget-properties.png)

Select a widget in the hierarchy or canvas. Its bounding box and inspector values become available; changing a value can affect the preview and source. Save or export according to the current mode.

Typical editing actions:

| Action | What it does |
| --- | --- |
| Drag / resize | Change position and size on the canvas |
| Edit properties | Change values in the property panel |
| Duplicate | Make a copy of a widget |
| Copy / paste | Move or reuse widgets, including between layouts |
| Reparent | Move a widget under a different parent |
| Reorder | Change sibling order in the hierarchy |
| Align / distribute | Line up or evenly space selected widgets |

Available properties and valid values come from a schema derived from Workbench widget definitions. The app validates values against it.

**Unknown content is preserved.** When you edit a file, content the app does not recognize is kept rather than removed, so saving should not silently strip data. If you notice otherwise, please [open an issue](https://github.com/NIHDayZ/NIH-Layout-Studio/issues).

## Working with styles

`.styles` files define fonts, colors, and images for widget states. NIH Layout Studio parses them and applies the resolved definitions in the preview, including:

- style-provided fonts and colors,
- Normal-state nine-slice rendering,
- Normal, Focus, Disabled, hover-like, and pressed-like state previews,
- ProgressBar `BarCenter`.

Styles are resolved through the same root order as everything else, so a style in your project overrides a vanilla style with the same name.

## Working with imagesets

![Imageset / Atlas Builder showing source image selection, imageset name, padding, output format, and mipmap settings](images/atlas-builder.png)

Open **Tools → Imageset / Atlas Builder** to select PNG/TGA images and configure atlas generation. Output formats and mipmap options are shown in the dialog.

An `.imageset` maps named image regions onto a texture atlas.

- **Inspect** the regions and the texture they reference.
- **Edit** region definitions.
- **Generate atlases** from source images.

## Colors, fonts, and widget properties

The property inspector presents the selected widget's editable values. Color controls use 0–255 RGBA channel values; widget font choices include fonts resolved from the loaded project resources where available.

If a property is marked unknown, unsupported, or possibly invalid for a widget, review its original source and Workbench behavior before removing it. Do not assume every parsed property is safe to discard.

## Working with textures and fonts

![PNG/TGA to EDDS converter showing source file, texture format, and mip-chain option](images/edds-converter.png)

Use **Tools → PNG/TGA → EDDS** to select a source image, choose an output format, and optionally generate a full mip chain. Single-mip output is the UI default.

- **EDDS:** the app decodes EDDS textures for display and can encode PNG or TGA files to EDDS. Conversion runs in your browser.
- **Fonts:** native DayZ FNT3 fonts are supported for text rendering.

## Saving your work

| Mode | How to save |
| --- | --- |
| Source | **Save** writes to the files you opened |
| Upload | **Export** or **Export As** downloads the result |

Dependency and vanilla roots are never written to.

## Good habits

- Keep your project in version control (such as Git) so you can review and revert changes.
- Keep a backup before large edits, especially when first trying the tool on important files.
- Compare the saved `.layout` against the original (a diff tool works well) the first time you edit a complex file.
- Test in game. Treat the preview as a fast approximation.
- Report problems with a small example file if you can. See [CONTRIBUTING.md](../CONTRIBUTING.md).