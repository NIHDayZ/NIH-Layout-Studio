# Native DESIGN viewport — Windows developer setup (draft)

> **Release status:** Native integration is under review in PR #49. This is a developer workflow, not a packaged release. The native renderer is **not** delivered by the Vite static build. Do not claim clean-machine install support until the acceptance checklist below passes.

## Architecture and scope

The browser editor (Vite / React) communicates with a locally running Node native service at `http://127.0.0.1:48762`. The service launches a **user-supplied** `EnfusionPreviewHost.exe` and stages temporary layout and resource files into a native diagnostic project. The native executable, DayZ installation, staged diagnostic DLL and native `trace.gproj` project are **external prerequisites** and are not bundled with this repository. The older Buldozer bridge on port `48761` is not used for native DESIGN rendering.

The static web application may still be built and hosted, but **a standalone hosted/static deployment does not provide a functioning native DESIGN viewport**. The native service is bound to loopback and only admits the development frontend origins `http://localhost:5173` and `http://127.0.0.1:5173`. It must not be exposed to the LAN or internet.

## Prerequisites

- Windows workstation with Node.js >= 20.19, npm, and Chrome or Edge.
- Checked-out NIH Layout Studio source, including `tools/native-unified-host/`.
- A working DayZ installation/root and an externally supplied native host binary named `EnfusionPreviewHost.exe`.
- A staged diagnostic DLL accepted by that host.
- A staged native project named `trace.gproj`. **Use a disposable copy:** resource synchronization may update this project, create backup files, and install namespace junctions in its directory.
- Optional resource namespace root (defaults to `P:\`); this must contain any requested namespace folders. The native service may create junctions beside the staged project pointing into this root.

Do not use your canonical DayZ project or irreplaceable files as the staged native project. Keep the staged project, executable and diagnostic DLL paths outside publicly served directories.

## One-click start

Run `LayoutStudio.cmd` in the repository root. It needs PowerShell 7, and it asks once for the folder of your own copy of Layout Studio by lowinclude, which supplies the preview host and its staging scripts. DayZ is found through Steam. Neither is included in this repository.

- If the `NIH_` variables below are already set, the first run adopts those files as the working set.
- On each start it compares DayZDiag and the preview host with the working set. If either changed, it stages new files under `%LOCALAPPDATA%\NIH\LayoutStudio\runtime` and renders a test layout. New files are used only if that succeeds; otherwise the previous set stays in use.
- After installing a newer copy of the preview host, run `LayoutStudio.cmd -AppFolder "C:\Path\To\New\Copy"`.
- `-RefreshPreview` prepares the files again, `-DayZFolder` sets the DayZ folder, and `-CreateShortcut` adds a desktop shortcut.
- To remove old sets, delete their folders in `runtime` with the studio closed. They can contain links to mods under the resource root: delete the links first, or use File Explorer, so nothing follows a link into a mod.

## Manual startup (single PowerShell 7 console)

From the repository root, in **PowerShell 7**, set real absolute paths for your local environment:

```powershell
$env:NIH_VENDOR_PREVIEW_HOST = 'C:\Path\To\EnfusionPreviewHost.exe'
$env:NIH_STAGED_DIAG_DLL = 'C:\Path\To\StagedDiagnostic.dll'
$env:NIH_DAYZ_ROOT = 'C:\Path\To\DayZ'
$env:NIH_NATIVE_PROJECT = 'C:\Path\To\Disposable\trace.gproj'
$env:NIH_NATIVE_RESOURCE_ROOT = 'P:\'
```

Run these commands in **the same PowerShell session** where the environment variables were set:

```powershell
npm ci
.\scripts\Start-NativeStudio.ps1 -CheckOnly
.\scripts\Start-NativeStudio.ps1 -OpenBrowser
```

The preflight checks Node version, required binaries/files, a disposable project outside the DayZ root, the local resource root, Vite installation, and ports `48762` and `5173`. It does **not** execute the native renderer. The launcher owns only its Vite process, runs the native Node service in the foreground, and stops Vite when the foreground service exits. Press Ctrl+C to trigger the service's native shutdown handler. Browser auto-open is optional: omit `-OpenBrowser` to open the URL yourself.

The native child launches **on first render**, not when the HTTP service starts. For troubleshooting you can also run the two processes manually in separate terminals (with the same required environment variables):

```powershell
# Terminal 1
node .\tools\native-unified-host\server.mjs

# Terminal 2
npm run dev -- --host 127.0.0.1 --port 5173 --strictPort
```

Open **http://localhost:5173** (use this exact origin). Verify service reachability from another PowerShell window:

```powershell
Invoke-RestMethod http://127.0.0.1:48762/status | Format-List
```

Initial `host-unverified` is expected before the first render and **does not prove the native executable works**. Open a layout, render, and verify that the connection transitions to a frame with matching geometry revision. If the host fails, inspect the native service terminal output, validate the external prerequisite paths, and use the editor's manual Retry after recovering the service. A returned `/status` is not a substitute for end-to-end render acceptance.

For launcher use, press Ctrl+C in its foreground console. For manual two-terminal use, stop Vite and Node with Ctrl+C in their respective terminals. The native service sends shutdown to its child host and enforces an exit deadline. After an abnormal crash, inspect for orphaned processes and staged artifacts manually; do not delete a user project indiscriminately.

## Operational limits and security

- Port `48762` must be free and accessible locally; the service listens only on `127.0.0.1`. The Vite development origin is fixed to port `5173`. Arbitrary dev ports, LAN addresses, and production web origins are not approved.
- Native HTTP requests contain layout source; the service stages temporary `.layout` files and produces BMP/geometry artifacts on the local workstation. Unlike the legacy browser-only editor, native rendering therefore **does pass the layout through a local Node process and external native child**.
- Resource sync can create project-adjacent namespace junctions, remove its own junctions for mods that are no longer loaded, and rewrite **the staged** `trace.gproj`, creating backup copies as appropriate. Sync is not read-only. Never point it at your authoritative project.
- No download, redistributable binary, installer, Windows service, autostart registration, or portable package is currently supplied by this workflow.
- Do not set permissive CORS, reverse proxy this service, or expose its port publicly. Review the service's origin policy and session model before making any deployment beyond localhost.

## Release acceptance gates

- [ ] External executable and diagnostic DLL provenance, licensing, versions, and availability are documented.
- [ ] Fresh Windows workstation with Node and documented prerequisites completes setup without undocumented environment repair.
- [ ] Startup preflight detects missing binaries, bad paths, and occupied ports clearly (automated tests are not a substitute for Windows acceptance).
- [ ] Both local processes start and stop cleanly; no child native process remains after normal shutdown.
- [ ] First render succeeds and returns matching BMP/frame and geometry revisions; asset namespaces load correctly.
- [ ] Native resource sync is verified against **disposable** `trace.gproj`, including backup and restart behavior.
- [ ] Disconnect, child failure, manual Retry, and stale-geometry edit protection pass.
- [ ] A fixed-origin dev setup and a separately reviewed distribution model are selected; web-only hosting is not described as enabling native rendering.
- [ ] Windows installer/portable packaging, if intended, gets its own verified artifact manifest and tests.
- [ ] PR #49 CI, dependency review, Chromium tests and explicit merge approval are recorded.

**Status:** Documentation baseline only. The checklist is not evidence that the packaged deployment or host environment has been accepted.
