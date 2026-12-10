# Phase 0A — Native runtime ownership and packaging audit

**Evidence baseline:** `dc15b489956227964e261b295c3b1fd99ca4842a` (PR #50 draft, based on PR #49 `dd75a297891f20cf5fa349d2bdfb18a71758ee8e`).  
**Audit scope:** repository source and documentation, without executing the external native executable, examining the user's installed binaries, or changing Windows settings.  
**Disposition:** **RELEASE BLOCKED**, not a verdict that the native implementation is unusable.

## Product requirements (fixed decisions)

- NIH Layout Studio is an independent tool; it must not need the Rust Layout Creator executable, installation, configuration, or runtime.
- The DESIGN viewport uses genuine Enfusion rendering. No approximate fallback is presented as an equivalent editor.
- The final editor offers a public HTTPS frontend connected to a local NIH companion, and a fully local/offline frontend using the same runtime.
- DayZ and DayZ Tools are installation prerequisites that a guided setup process must discover and validate.
- Vanilla engine resources form the baseline; modded resources are loaded for the project/dependencies that request them.
- Local workspace/session persistence is the default. Accounts are not required; hosted native rendering is not part of the initial release.
- The installer never silently changes the game installation, the original mod, or the canonical project.

## Verified architecture and call chain

| Layer | Source | Contract / observation | Delivery status |
| --- | --- | --- | --- |
| React/Vite UI | `src/App.tsx`, `src/components/NativeEnfusionViewport.tsx`, `src/components/NativeConnection.ts` | Uses `http://127.0.0.1:48762`; native session ID, render revision, stale capture invalidation | NIH source is present; production frontend-to-companion flow is not implemented |
| Local HTTP service | `tools/native-unified-host/server.mjs` | GET status, vanilla styles, frame and geometry; POST resources/sync and render; single service process and session | NIH source present, development-origin restriction only |
| Host adapter | `tools/native-unified-host/native-unified-host.mjs` | Spawns `EnfusionPreviewHost.exe` with diagnostic DLL, DayZ root, `--serve-render`, staged `trace.gproj`, dimensions | NIH adapter present; EXE/DLL supplied externally |
| Native protocol | same adapter | `LC-FRAME READY`, stdin layout filename, `LC-FRAME OK` or `LC-FRAME ERROR`; reads BMP + `.geom` | Protocol consumer present; native protocol producer source not established in repository |
| Resource staging | `tools/native-unified-host/native-resources.mjs` | Namespace junctions and managed `imageSets` / `widgetStyles` registrations in disposable project; backups/rollback | NIH implementation; modifies disposable staged project |
| Lifecycle | `tools/native-unified-host/native-shutdown.mjs`, `scripts/Start-NativeStudio.ps1` | Graceful child stop with bounded force fallback; launcher owns Vite and foreground service | Developer workflow accepted on one workstation; no installed service or production launcher |
| Prerequisites | `scripts/native-studio-preflight.mjs`, `docs/NATIVE-HOST-SETUP.md` | Host EXE, DLL, DayZ root, staged project, optional `P:\` resources, Node and Vite, free ports | Preflight exists; it tests paths/shape, not binary provenance or native execution |
| Distribution | `docs/DEPLOYMENT.md`, `package.json` | Frontend can build to `dist/`; no installer/native binary manifest | Static UI delivery only |

### Host invocation contract

```text
NIH_VENDOR_PREVIEW_HOST = path to EnfusionPreviewHost.exe
NIH_STAGED_DIAG_DLL   = path to staged diagnostic DLL
NIH_DAYZ_ROOT        = DayZ installation root
NIH_NATIVE_PROJECT   = disposable trace.gproj
NIH_NATIVE_RESOURCE_ROOT = resource namespace root (currently defaults to P:\)

EnfusionPreviewHost.exe <diag.dll> <dayz-root> --serve-render <trace.gproj> --size <width> <height>
stdout: LC-FRAME READY
stdin:  <generated-layout-filename>\n
stdout: LC-FRAME OK | LC-FRAME ERROR
artifacts: <generated>.bmp + <generated>.geom
```

The NIH adapter processes those files locally and removes staged artifacts on successful cleanup. It deliberately refuses to silently remove staged layout content if its bytes unexpectedly changed. This call contract is verified in source; the identity and origin of the executable implementing it are **not**.

## Dependency and ownership inventory

| Component | Evidenced source/owner | Bundling decision |
| --- | --- | --- |
| NIH React UI / Node adapter / resource manager | Source tracked in NIH repository | **Candidate for NIH packaging**, subject to project and third-party license notices |
| `EnfusionPreviewHost.exe` | **Unverified**. User-supplied binary by explicit source contract; repository does not include its source/binary | **DO NOT bundle** until provenance, rights, and reproducible build/source are established |
| Staged diagnostic DLL | **Unverified**. File passed as first native host argument | **DO NOT bundle** until origin, rights, compatibility, and distribution authorization are established |
| `trace.gproj` staged project | User-supplied disposable project; generated/updated registration blocks | Installer should create or safely stage NIH-owned template after legal/source review; never use canonical game project |
| DayZ installation and runtime libraries | User's installed game | External prerequisite; detect, never redistribute game files |
| DayZ Tools / Workbench environment | User-installed prerequisite per product requirement; current preflight does not explicitly check DayZ Tools | Setup must detect; use official installation channel |
| `P:\` namespace source | Local user environment / mod source roots | Configurable location; do not presume `P:` or scan/mount all mods |
| Node.js runtime | Node invoked by current developer setup | Evaluate bundling a compatible Node runtime with applicable notices, or a supported installed runtime |
| Browser frontend build | Vite-generated `dist/` | Candidate for both hosted and local packaging; native companion is still mandatory |
| Other JS packages | `package-lock.json` / `package.json` | Produce production SBOM and third-party notice manifest before release |

**Rust independence:** No Rust executable is launched by the NIH JavaScript native adapter, and no Rust package appears among its direct Node dependencies. This does **not** prove that the external `EnfusionPreviewHost.exe`/DLL is independent of the Rust application. Binary source/provenance and runtime-loaded dependencies must be verified separately. Do not claim fully independent native delivery yet.

**License boundary:** This repository declares PolyForm Noncommercial 1.0.0 for NIH software. That license does not grant rights over separately supplied game, tools, executable, or diagnostic DLL components. Verify all third-party terms and any separate authorization before distributing files. The audit is not a legal determination.

## Important public-release security gap

The current HTTP service binds to `127.0.0.1:48762` and checks a fixed development Origin allowlist (`localhost:5173` / `127.0.0.1:5173`). There is no demonstrated pairing authorization on sensitive render/resource endpoints. Origin validation alone is not an authentication model, and requests without an Origin header are accepted by current source. The production design needs explicit origin pairing, authenticated requests, resource/path controls, browser-local-network permission testing, and refusal of unpaired public origins.

Do not deploy the current HTTP server as a public endpoint or loosen CORS to make a hosted site connect.

## Evidence needed from the actual Windows machine

1. Record SHA-256, exact file size, Authenticode signature, product/file version, and timestamp for the EXE and DLL, **without publishing machine-specific paths**.
2. Establish the build/source repository and maintainer for each native binary, plus an independent build recipe or documented vendor distribution channel.
3. Inspect Windows PE imported and delay-loaded modules, local DLL resolution, and whether invocation works with the Rust app uninstalled/absent. Perform the latter only on an isolated test machine or isolated environment, **not** by deleting/modifying the user's app.
4. Identify whether the native protocol and DLL are authored by NIH, vendor-provided, or derived from another application. Resolve licensing/redistribution for each component.
5. Validate a clean Windows user profile with DayZ + DayZ Tools installed and no Rust Layout Creator installation; test first render, namespace sync, native shutdown, restart, and dependency resolution.
6. Establish minimum tested DayZ/DayZ Tools versions, OS versions, CPU/GPU prerequisites, and update compatibility policy.
7. Decide whether the diagnostic `trace.gproj` may be generated from NIH-owned templates; verify required resource files and that staging never changes user content.

Use `scripts/Export-NativeRuntimeEvidence.ps1` for **read-only local metadata**. Its JSON output contains local path metadata; review and redact before sharing. It does not prove provenance or licensing by itself.

## Phase 0B interface proposal (design only)

- `GET /capabilities`: API schema/version, renderer mode, prerequisite status, supported resource types, local vs hosted UI compatibility.
- `GET /status`: connection, service session, child health, last accepted frame and geometry revision.
- `POST /render`: validated layout source + dimensions, returns revision token and downloadable local result.
- `POST /resources/resolve`: workspace dependency graph and explicit missing/conflicting resources; **no implicit arbitrary filesystem access**.
- `POST /resources/sync`: controlled staging only after workspace validation.
- Companion-owned workspace API: recent projects, workspace manifests, recoverable drafts, with authorization and local filesystem permissions.
- Explicit protocol negotiation/unsupported-version error; separate origin pairing and per-session access tokens.
- No native fallback renderer; disconnected UI can show cached frame read-only, clearly marked stale.

This is a proposed contract; do not treat these endpoints as implemented.

## Release decisions and gates

| Gate | Result | Next action |
| --- | --- | --- |
| React and NIH Node adapter source ownership | **Identified** | Preserve tested baseline |
| Research host protocol integration | **Demonstrated on user workstation** | Keep external prerequisites explicit |
| Rust application dependency elimination | **Unproven at binary level** | Obtain provenance + isolated independence test |
| External EXE/DLL redistribution rights | **Unknown** | Block package publication |
| DayZ Tools and game detection | **Not implemented** | Prototype read-only environment discovery |
| Native host reproducible build | **Unknown** | Identify source/build/channel and version fingerprint |
| Full offline/local frontend packaging | **Not implemented** | Define production launcher after host gate |
| Public HTTPS site pairing | **Not implemented** | Dedicated security architecture before enabling |
| Local workspace persistence | **Not implemented** | Phase 3 after ownership model |
| Generic geometry identity match | **Known remaining editing issue** | Keep tracked in native integration; do not weaken selection safety |

**Phase 0A disposition: EVIDENCE GATHERED / NATIVE DISTRIBUTION APPROVAL BLOCKED.** The repository audit is complete, but EXE/DLL provenance, licensing, independent build/distribution, and clean-machine Rust-independence remain open. No production installer, redistribution, or merge is authorized by this document.

## Scope safety

This audit intentionally does not modify `tools/native-unified-host/`, native geometry, existing DLLs/EXEs, the original staged project, PR #49 or PR #50. The local evidence script is read-only; do not commit generated evidence, paths, hashes associated with private binaries, or game assets without a separate review.
