# Hanakura — working notes for agents

Everything needed to work on this repository is in this file. It is self-contained on purpose:
do not rely on anything outside it, and when you learn something durable, write it here.

## 1. What this is

A tool for downloading and managing Stable Diffusion models, with two ends over one core:

- **A command line** (`hanakura`, Typer) that does everything, including starting the web UI.
- **A web UI** (Vue 3, served by the same Python process) with five screens: Browse, Hubs,
  Link, Library, Settings.

What it does:

- **Browse and download** from Civitai, OpenModelDB and GitHub Releases over plain HTTP, with
  resume, SHA256 verification, preview images and metadata sidecars.
- **Hubs:** download files or whole repositories from Hugging Face (and mirrors such as
  hf-mirror) and ModelScope, through their own libraries.
- **Link:** download any http(s) address typed by hand into a folder chosen by hand, with an
  optional file name and SHA256 — the `url` form of a download job.
- **Library:** manage ComfyUI and Stable Diffusion WebUI model folders — identify each model's
  kind and base architecture from the file header, browse with previews, and import, move,
  rename and delete models together with their companion files.

Package, distribution and command are all `hanakura`; Python 3.10 or newer. The web
UI is built into the wheel, so users never need Node.

## 2. Layout and the layer rule

```
hanakura/
  core/        all logic. Imports no web or CLI framework.
    settings/  pydantic models + TOML file + env overrides
    auth/      Civitai credentials: manual token or OAuth (PKCE)
    db/        SQLite, numbered migrations
    detection/ header reading, kind rules, base-model rule tables (rules_data/*.json)
    library/   roots, layouts, browsing, path safety, file operations, sidecars, thumbnails
    sources/   Civitai, OpenModelDB, GitHub Releases (httpx)
    hubs/      Hugging Face, ModelScope metadata + the download worker
    downloads/ queue, HTTP downloader, hub runner
    net/       port binding, runtime file, shared httpx client
    context.py build_services(): builds everything once
  api/         FastAPI: routers/, security.py, sockets.py, static.py. Thin.
  cli/         Typer: app.py (the whole command tree), commands/, factory.py. Thin.
  webui/       the Vue project; dist/ is git-ignored and shipped as package data
scripts/       dev.py (task runner), build_wheel.py, generate_openapi.py, extract_header_fixture.py
tests/         core/, api/, cli/, fixtures/headers/
```

**The command line's shape.** `cli/app.py` has one `get_app()` that registers every command and
group, so the whole tree is readable in one place and a test can compare it with an expected
list. Command functions in `cli/commands/` are plain and undecorated — importable and testable
without Typer — and their name and help text are given at registration, not taken from the
function. `cli/factory.py` owns the shared settings and adds `--debug` and `--data-dir` (which sets
`HANAKURA_DATA_DIR` for the command and the processes it starts; `webui` keeps its own) at every level through
custom command and group classes; it is the only module that may import the private
`typer._click`; Typer upgrades must remain compatible with this integration. `main()` does
its own error handling so exit codes and messages are uniform. Heavy imports (FastAPI, uvicorn,
the hub libraries) go inside the command functions, which keeps `hanakura version` fast.

**The layer rule, enforced by `tests/core/test_architecture.py`:** `core` may import the standard
library, `httpx`, `pydantic` and the hub libraries, and must not import `fastapi`, `starlette`,
`typer`, `click`, `socketio`, `uvicorn` or `rich`, nor anything from `hanakura.api` or
`hanakura.cli`. The API and the CLI are wrappers: parse input, call one core method, map a
domain error to a status or exit code, shape the output. No file access, HTTP calls or business
decisions in a route or a command.

Every operation exists once, as a core method taking and returning pydantic models, so the API's
JSON and the CLI's `--json` have the same shape.

**Pydantic compatibility:** the dependency has no version constraint. `core/record.py` supplies
the project's v2-style model methods and computed-property serialization on native v1 models;
v2 uses its own. Keep nested events, `can_pause`, persistence exclusions and hash validation
working on both. Pydantic v1 needs Python 3.10–3.13 and FastAPI <0.126, and CI
tests it separately there, ty included. Run `check` and generate the committed API types under
v2: v1's JSON Schema differs and cannot tell a validation schema from a serialization one.

## 3. Commands

```bash
python scripts/dev.py              # list the tasks
python scripts/dev.py dev          # API + Vite together, hot reload, Ctrl+C stops both
python scripts/dev.py check        # what CI runs: lint, ty, both test suites, generated types
python scripts/dev.py typecheck-py # ty for the Python package (Python 3.10 by default)
python scripts/dev.py test         # pytest + vitest + vue-tsc
python scripts/dev.py format       # ruff fixes and formatting
python scripts/dev.py typegen      # regenerate webui/src/api/schema.d.ts (commit the result)
python scripts/build_wheel.py      # web UI, then wheel and sdist
```

There is no Makefile on purpose: this project is developed on Windows as often as on Linux.
The web UI uses **bun**. **`python scripts/dev.py check` is what CI runs, and it must pass before
you call a change done.**

**CI** (`.github/workflows/ci.yml`) runs every check above on a push to `main`, a pull request
or by hand. Release calls it as its checks (`workflow_call`), so a push to `main` that changes
`hanakura/version.py` would run them twice; its `gate` job skips CI's own run of such a push
(inside the call `github.workflow` is "Release", so the gate passes there).

**Releasing** (`.github/workflows/release.yml`) runs on a push to `main` changing
`hanakura/version.py`, on a `v*` tag, or by hand: `ci.yml`, then the wheel is built
with the UI inside it and verified (UI present, rules present, installs, runs), and only then
published to PyPI with Twine on the runner — `TWINE_USERNAME=__token__`, the `TWINE_PASSWORD`
secret, no OIDC, `--skip-existing --non-interactive`. A tag must match `hanakura/version.py`;
every trigger publishes, only a tag also creates a GitHub release. So a release is: bump
`VERSION`, commit, push to `main`. Python 3.10 is the floor, so `typing.Self`, `tomllib` without
the `tomli` fallback and other 3.11+ APIs are out.

## 4. Conventions

- **Python:** ruff with line length 180, indent 4, `E402` ignored (see `pyproject.toml`). Ruff's
  default rule set is kept clean; do not add blanket ignores to silence a finding.
- **Python types:** ty checks `hanakura`, excluding the generated web UI and its dependencies.
  It targets Python 3.10 locally; CI overrides the target for each Python matrix entry.
  `typecheck-py` passes its own interpreter with `--python` so dependencies resolve consistently.
  The `dev` extra includes `keyring` for the optional credential-store import and `tomli` for
  checking the Python 3.10 fallback on newer hosts. Runtime dependencies keep their optional
  or version-specific behavior. Verify dependency fixes in an isolated environment, since a
  shared interpreter can hide undeclared packages.
- **Comments explain why, never what.** Do not narrate the diff or leave "changed X" notes.
- **Docstrings** on modules and non-obvious functions; one line where one line does.
- **Use the file tools to edit code.** A scripted mass rewrite (sed and friends) needs the user's
  agreement first; it has only been given for renaming the project throughout.
- **TypeScript is pinned to 6.x.** `vue-tsc` and `openapi-typescript` need the JavaScript
  compiler API that TypeScript 7 removed; do not "upgrade" it without checking both.
- **Vue:** `<script setup lang="ts">`, strict TypeScript. Views and composite components import
  only from `src/ui/`; `src/ui/` is the only place that may import `@material/web` or
  `@lucide/vue`. No literal colours, radii or durations outside `src/theme/` — a test enforces
  the colours (`src/tokens.test.ts`).
- **Commit messages and PRs:** only when the user asks.

## 5. Settings, secrets and errors

Settings are a pydantic model saved as `settings.toml` in the data directory
(`~/.local/share/hanakura`, `%APPDATA%` on Windows, or `HANAKURA_DATA_DIR`). Groups:
`server`, `paths.model_roots`, `sources.<id>`, `auth.civitai`, `network`, `downloads`, `content`,
`library`.

Every setting can be overridden by an environment variable named `HANAKURA_<GROUP>__<FIELD>`,
for example `HANAKURA_SERVER__PORT=8000`. Overrides win over the file and are never written
back to it.

**Secrets never leave the server.** The settings API returns `token_configured: true` in place of
a token and accepts a new value or an explicit clear; OAuth tokens live in the credential store,
not in settings. A token is attached only to requests to its own source's host. Never log a
token, a code, a `state` value or a URL containing one, and never store credentials in download
records.

Domain errors live in `core/errors.py` and both wrappers translate them:

| Exception | HTTP | Exit code |
| --- | --- | --- |
| `NotFoundError` | 404 | 2 |
| `ConflictError` | 409 | 3 |
| `InvalidPathError`, `ValidationError` | 400 | 4 |
| `AuthRequiredError` | 401 | 5 |
| `SourceError` / `RateLimitedError` | 502 / 429 | 6 |
| `HanakuraError` (base) | 500 | 1 |

The API's single error shape is `{"code", "message", "detail"}`.

## 6. Model detection

Detection reads **only the file header** — tensor names and shapes — never the weights, and never
unpickles anything.

- safetensors: an 8-byte little-endian length then that many bytes of JSON. The length is
  untrusted input: cap it (100 MB) and compare it with the file size.
- GGUF: the metadata and tensor table are parsed; shapes are reversed into PyTorch order.
- `.ckpt`, `.pt`, `.pth`, `.bin`, `.pkl` are **never** unpickled. They are `unknown` unless a
  sidecar or the folder says otherwise.

Two stages: `kinds.py` decides what kind of file it is, then `rules.py` matches data-driven rules
in `detection/rules_data/*.json` for the base architecture. Order matters, and every pattern is
anchored to an exact key or a prefix — loose substrings such as `blocks.0.` match the insides of
unrelated models. The kind tests, in order: LoRA (`.lora_up.`, `.lora_down.`, `.lora_A.`,
`.lora_B.`, `.hada_w1`, `.lokr_w1`, `.lora_mid.`), ControlNet, checkpoint
(`model.diffusion_model.` together with `first_stage_model.`/`cond_stage_model.`/
`conditioner.embedders.`), embedding, VAE (at least 90% of keys under `encoder`/`decoder`, at
least one under `decoder`, and no T5 marker), text encoder (exact marker keys such as
`encoder.block.0.layer.0.SelfAttention.q.weight`), bare diffusion model (marker keys under no
prefix, or under `model.diffusion_model.`, `model.` or `net.`), upscaler.

A rule carries `kinds`, `required_keys`, `absent_keys`, `any_key_prefixes`, `shapes`,
`regex_shapes`, `prediction`, `priority` and `confidence`. Adding an architecture means adding a
rule, not code. Results are cached in the `file_index` table by path, size and mtime, so deleting
the database only costs time. When the detected kind disagrees with the folder or a sidecar, the entry is
flagged rather than one of them winning.

These rules were run over 555 real files in local ComfyUI and Forge installs; the fixtures in
`tests/fixtures/headers/*.json.gz` are real headers (names and shapes only) from that set,
including two video/audio VAEs that naive substring rules misclassified. ControlNet, embedding
and upscaler rules are only covered by synthetic fixtures — no real samples were available.

**Licence note:** ComfyUI is GPL-3.0. The marker keys are facts about file formats and were
reimplemented; never copy code from it.

## 7. The library

A **root** is a folder plus a layout preset. `settings.toml` keeps a root inside the data directory relative to it
(`LibraryService._stored` / `_path`), so it moves with the data directory; any other root is absolute. Nothing else
in the data directory records a path inside it, so the data directory can be moved or copied as it is. Layout maps folder names to kinds and is a hint and a
default download destination, never an override of detection. The three presets are tables in
`library/layouts.py`, which is where the full lists live; what matters here is how they behave:

- `comfyui`: `checkpoints`, `loras`, `vae`, `text_encoders`, `diffusion_models`, … plus the
  legacy aliases (`clip`, `unet`, `t2i_adapter`) that stand for the same kinds.
- `sd-webui`: `models/Stable-diffusion`, `models/Lora` and `models/LyCORIS`, the upscaler
  folders, … and `embeddings`, which sits **beside** `models/`, so a WebUI root is the
  installation folder.
- `custom`: no mapping.

Every name also works under a `models/` prefix, so a root may be an install folder or its
`models` folder.

**Kind filters apply to models**, while folders stay visible so the screen can still be
navigated. The Library lists roots without a kind hint before the ones dedicated to a single
kind, keeping the configured order within each group, and opens on the first (§12).

**All folders.** `library.combined_view` (**off by default**) puts "All folders" ahead of every
root and opens the Library on it. `LibraryService.list_combined()` returns **folders only**:
a root that holds only folders lends its first-level folders, while a root with files at its
top level — whatever its own listing would show there: models, a diffusers folder, and with
`show_all_files` any file — becomes **one entry named after its directory** (`is_root`, path
`""`), so its files and folders stay together instead of scattering among every other root's.
A WebUI's `models/Lora` root therefore shows as `Lora`. Nothing deeper is ever pulled up, and no
model detection runs for this listing. A root inside another is left out (the outer one reaches
it), a directory reached twice through links is listed once where it really is, and a missing or
unreadable root is reported in `missing_roots` instead of failing. Names that collide — compared
case-insensitively — are labelled `name (root name)`, and two roots with one name become `name`
and `name 2`. Every entry carries its `root_id`, so each action goes to its own root; a whole
root has no rename, move or delete. Opening an entry moves into that root, and a leading
breadcrumb leads back. Upload, import, new folder and the kind filter are hidden there: there is
no single folder to put anything in, and no model to filter. The interface uses `*` for this
entry, so `*` is refused as a root id.

**Downloading a file to the browser** goes through `export_file()`: a regular file inside the
root, under the same path and link rules as every other operation, never an ignored name such as
a `.part` still being written. A diffusers folder cannot be one download and is not offered.

**Companions.** A model's companions are the files sharing its stem, assigned to the longest
matching stem so `a.b.png` belongs to `a.b.safetensors` and not to `a.safetensors`. Every
operation — move, rename, delete, import — carries them along.

**Previews** follow the WebUI's lookup: for each of `png`, `jpg`, `jpeg`, `webp`, `gif`, try
`<stem>.<ext>` then `<stem>.preview.<ext>`; first hit wins. Served through a thumbnail endpoint
that resizes with Pillow and caches in the data directory.

**Sidecars.** This project writes `<stem>.hanakura.json`. `<stem>.json` belongs to the WebUI's
metadata editor: it is read for display and only ever created when `downloads.write_webui_metadata`
is on and no file exists. Also read: `<stem>.txt`, `<stem>.description.txt`, `<stem>.civitai.info`.

**Ignored** everywhere: dot entries, `*.incomplete`, `*.part`, `*.tmp`. A folder containing
`model_index.json` is one diffusers model, not a folder.

**Files that are not models.** `library.show_all_files` is **off by default**: the library is a
model browser first, and notes, archives and extensionless files would bury the models. On, every
file no model claimed as a companion is listed as well, so a folder can be managed like one in a
file manager. Such an entry carries `is_model: false`: it is never detected, has no sidecar hint,
never counts towards `pending_detection`, is skipped by `walk_models` and by a kind filter, and
shows a file icon and its extension in the interface. Move, rename and delete work on it as on
anything else inside a root.

**Deleting** goes to the system trash through `send2trash`, which works on a headless machine: it
falls back to its own implementation of the FreeDesktop specification, moving the file to
`~/.local/share/Trash/files/` or to a `.Trash-<uid>` folder at the top of another filesystem.
Where it cannot (no permission to create that folder), a trash folder in the data directory is
used instead. On a server nobody empties the trash, so the settings page names the location and
offers permanent deletion: `LibraryService.trash_location()` reaches it as `trash` in `GET /app/meta`
(the system trash — `$XDG_DATA_HOME/Trash`, `~/.Trash`, or `None` for the Recycle Bin — and the
data-directory fallback).

**Path safety** is one function every operation calls (`library/safety.py`): components are
validated (no `..`, no absolute paths, no separators, no control characters, no Windows-reserved
names, no trailing dot or space), and the result must stay inside the root — "inside" meaning
reachable from the root by a path the client may write, a link the user put inside it included.

`library.follow_symlinks` is **on by default**: a linked model folder is what the user put there
— a WebUI's LoRAs on another disk — and hiding it only looks like the files are missing.
Following a link keeps the path relative to the root, walks a loop of links only once, and makes
operations act on the files where they really are. The setting covers browsing, the download
destination and every file operation together: a folder that can be opened can also be downloaded
into. Turned off, a path that a link leads outside its root is refused, and both folders and model
files it leads out are hidden from listings — listing something that cannot be opened only moves
the error to the way in.

Nothing is ever overwritten: a clash raises `ConflictError`, and callers may ask for an automatic
numeric suffix.

## 8. Downloads

One `DownloadManager` owns a queue and worker threads, shared by the CLI and the API. States:
`queued → running → completed`, plus `paused`, `failed`, `cancelled`. Jobs are persisted, and jobs
left `running` by a crash become `paused` (HTTP) or `failed` (hub) at the next start, so a restart
never silently repeats a download.

**HTTP downloads** (`downloads/http_downloader.py`):

The shared client in `core/net/http.py` inspects the HTTPX constructor to select `proxies`
for older releases such as 0.24.1 and `proxy` when supported (0.26+); 0.28 removed `proxies`.
Keep both parameter paths covered when changing proxy setup.

1. Resolve the URL immediately before each attempt — Civitai's links expire.
2. Stream into `<name>.part`, following redirects; take the name from `Content-Disposition` and
   sanitise it.
3. Resume with `Range`, sending `If-Range` when the source gives an `ETag`. Civitai sends none, so
   there a resume is only attempted when the total size still matches, with the SHA256 check as
   the backstop. A 200 answer to a range request restarts from zero.
4. Hash while streaming; a mismatch fails the job and removes the partial file.
5. Rename atomically; never overwrite unless the job says so.
6. Then write the preview and the sidecars, and fill the detection cache.
7. Retry transient failures with backoff, honouring 429 and `Retry-After`. A 401 gets one
   credential renewal and one retry.

Creating a download that matches a paused or failed HTTP job — same source file or URL, same
folder — resumes that job instead of making a second one, so re-running a command after Ctrl+C
continues from the `.part` file.

A job in a root writes to `root_id` + `rel_dir`, resolved when it runs (`DownloadManager._dest`), never to the
absolute `dest_dir` it was created with: a root moved and re-pointed meanwhile takes the job (and its `.part`) along,
and "same folder" compares root and relative folder. A root whose folder is gone fails the job; creating the old
folder again would download into a place nobody looks. `dest_dir` is rewritten to where the job ran, for display.

**Hub downloads** run in a **child process** (`core/hubs/worker.py`) because raising from either
library's progress hook does not stop the transfer: Hugging Face's default path ran to completion,
and ModelScope treated it as a network failure, retried, and then returned normally. Cancelling
means terminating that process. Consequences, all implemented:

- **No pause and no resume for hub jobs** — neither library resumes into `local_dir`. The UI
  offers cancel and restart and says a restart begins from zero. `can_pause` is false and pausing
  returns 409.
- After a cancel or a failure, delete the leftovers: `*.incomplete` under
  `<local_dir>/.cache/huggingface/download/` and `<name>.incomplete` beside the target.
- **Never trust a normal return:** check every expected file exists with its expected size.
  ModelScope returns cleanly even when a file failed.
- The worker removes its own directory from `sys.path` before importing, or `hubs/modelscope.py`
  shadows the real `modelscope` package.
- Progress comes from polling file sizes; the libraries' own hooks are too coarse.

Progress events are throttled to four per second per job. High-frequency values go to a Pinia
store, not the query cache.

## 9. Sources and hubs

Adapters normalise everything into `ModelSummary` / `ModelDetail` / `ModelVersion` / `ModelFile`,
and declare `capabilities` so the filter bar only offers filters that work.

- **Civitai** (`https://civitai.com/api/v1`): cursor pagination; `downloadUrl` answers 307 to a
  signed storage link; the token goes in `Authorization: Bearer`, never in a URL, and httpx drops
  it when the redirect leaves civitai.com; `GET /model-versions/by-hash/{sha256}` identifies a
  local file. Rate limits are undocumented, so honour 429 and `Retry-After`. Its licence is a set of
  flags, not a name: `ModelDetail.permissions` lists them in the order Civitai's page does
  (`allowCommercialUse` is a list of uses, or in older answers one level that includes those
  below it), a missing field is left out rather than read as forbidden, and `license` stays for
  sources with a named licence. `components/ModelLicense.vue` shows both.
- **OpenModelDB:** one JSON file of upscalers, fetched once and cached, searched locally. Skip
  mega.nz and Google Drive links; verify the published SHA256.
- **GitHub Releases:** a curated repository list plus any `owner/repo` typed in; no search.
- **CivitAI Archive** is only a fallback for identifying a file Civitai no longer lists.
- All five HTTP sources answered byte-range requests when tested, so resume can be relied on;
  only Civitai sends no validator. Hugging Face states its limit in `ratelimit` headers (500
  requests per 300 seconds when measured). GitHub release assets carry no hash, so a download
  from there cannot be verified.
- **Do not try to add Tensor.Art, LibLib or SeaArt.** Their APIs run generation on their own
  servers; none offers model search or download, and an uploader can mark a model online-only.
  Unofficial direct-link tricks are not interfaces and must not be built on. Modelers, OpenXLab
  and WiseModel mainly host LLMs and each needs its own SDK: out of scope unless that changes.
- **Hugging Face and ModelScope** are repositories, not single files, so they have their own
  screen and adapter interface. Metadata goes over their REST APIs with the shared httpx client so
  the parent process never imports the heavy libraries; only the download worker does. ModelScope's
  default revision is `master`, and its list and file APIs live under different prefixes.

**Civitai authentication** has two methods that never replace each other:

- **manual**: a personal API token in settings or the environment. Works with no OAuth
  application; it is the default and must stay fully functional.
- **oauth**: Authorization Code with **PKCE (S256)**, or the device grant, as a public client —
  no client secret is shipped or stored. The client comes from `core/auth/clients.py`: an explicit
  `auth.civitai.oauth_client_id` always wins and is never replaced, even by a bundled profile with
  the same id (the callback follows the profile's source); without one, the first bundled profile
  marked `verified` is used. That is **Civitai ComfyNodes** (`2d61872c-…`), browser only, with its
  fixed `/civitai/callback`: it refuses the device grant and scope 5, and a scope 1 sign-in and a
  download afterwards succeeded on the user's machine (§15 — user-reported, and the file's account
  requirement and credential source were not recorded). `verified` means that
  configuration was seen to work, not that any permission, download or token lifecycle was
  proven. Its name is shown as the consent identity; never relabel it as Hanakura. With no
  verified profile the feature reports `no_client`; tests that need that inject `profiles = ()`.
  `oauth_enabled = false` stops new sign-ins and leaves credentials alone. The authorization
  service is `https://auth.civitai.com`, a fixed host kept apart from the model API, with
  `/api/auth/oauth/{authorize,token,userinfo,revoke,device,device-token}` (device codes are polled
  at `device-token`, not the token endpoint). The scope is a bitmask, `auth.civitai.oauth_scope`,
  defaulting to `1` (`UserRead`) for every client after 0.1.7 (which had `5`): the bundled client is
  refused `5` (`UserRead | ModelsRead`). Civitai's download route and public v1 REST routes take an
  OAuth bearer as the user's session without checking its scope bits (tRPC procedures do check),
  which is why a `UserRead` token downloads; that is Civitai's behaviour, not a promise, so do not
  build on any other unchecked scope. A saved value is never rewritten — files written before then
  usually hold `5`, since settings are saved whole — and `invalid_scope` is never retried with
  less; the README tells users to set `1`. Ask for more only when an actual call needs it, accept
  a grant that covers the request (a superset is kept as granted), and refuse a connection whose
  token reports less, or no scope at all (`scope` arrives as a number, a decimal string or a
  one-item list). Access tokens last about an hour and refresh tokens about thirty
  days, but the values from the token response are what count. A pair records its `client_id` and
  `issuer`, and refresh and revocation always go through those, whatever is configured now.

  Every sign-in is a session in `core/auth/transactions.py` (`pending → exchanging → connected`,
  or `denied`, `expired`, `cancelled`, `failed`), held in memory, bound to its browser by an
  HttpOnly, SameSite=Lax cookie whose secret is reused across tabs, and carrying a snapshot of its
  client: a settings change that alters the client cancels it, and a disconnect cancels all of
  them. Browser sessions live five minutes, device ones as long as their code. Storing the result
  is one commit point (`begin_commit`): before it a cancel wins and the new pair is handed back;
  after it nothing can cancel, and the session reads `connected` only once the method switched.
  Device polling (`core/auth/device.py`) runs in one thread per session, so reading a session never
  reaches Civitai; it honours `interval`, adds five seconds on a 429 (Civitai's `slow_down`) or a
  `slow_down`, retries network and 5xx failures until the deadline, accepts verification pages only
  on the issuer's host or civitai.com over HTTPS, and is bounded to four per process. Errors carry a
  `reason` (`AuthErrorReason`) so the interface can say what to do. Tokens go to the OS credential
  store when available, else an owner-only file. They refresh a minute before expiry, once even
  across threads and processes (file lock), and the rotated pair is stored whole. **Never let
  `keyring` search its backends off macOS** (`keyring.get_keyring()`, `get_all_keyring()`): the search imports its macOS backend, whose
  `ctypes.util.find_library('Security')` runs `ld -o /dev/null`, and GNU ld deletes its output when
  the link fails, so run as root every start deleted `/dev/null`. `store._system_keyring` uses a
  backend the user configured (`PYTHON_KEYRING_BACKEND`, keyring's config file), else the usable
  platform backend of highest priority (Secret Service, libsecret, KWallet; Windows Credential
  Locker); only macOS searches.

The method changes only when the user saves a manual token, completes an authorization, or asks
explicitly. **A failure, a disconnection or an expiry must never switch method** — the other
credential may belong to a different account. An environment override wins over both, and the UI
says so while it applies.

## 10. API

- One router per resource under `/api/v1`, explicit `operation_id`, pydantic models in and out.
- Routes that touch disk or database are plain `def` so they run in the thread pool.
- The OpenAPI schema also carries the socket event models, so the UI types push and REST from one
  file. `scripts/generate_openapi.py` prints it without starting a server; the generated
  `schema.d.ts` is committed and `dev.py typegen-check` fails when it is stale.
  FastAPI's built-in schemas also affect this file: 0.141.1 includes optional `input` and `ctx`
  fields on `ValidationError` that 0.117.1 omits. When CI reports a generated-type diff, match
  its FastAPI/Pydantic versions before regenerating; API code need not have changed.
- Records that cross the boundary inherit `core/record.py`, which marks defaulted fields as
  required in the output schema so generated types match what the server actually sends.
- **Uploads** (`PUT /api/v1/library/upload`) take the raw request body, not multipart, and stream
  straight into a `.part` file. Nothing is spooled to a temporary directory.
- **`GET /api/v1/library/locate?path=`** names the root holding an absolute path, so a client can
  open a folder it only knows by its place on disk — a finished download's, for instance.
- **`GET /api/v1/library/combined/entries`** is "All folders" (§7), folders only and with no
  kind filter; the setting only decides whether the interface offers it. **`GET /api/v1/library/roots/{id}/file?path=`** sends a file
  as an `attachment` (UTF-8 name, `no-store`, byte ranges answered). The client follows a link
  to it rather than fetching it, so a multi-gigabyte model never sits in a Blob; like a preview,
  it is authenticated by the token cookie, since a navigation carries no bearer header.
- The settings view lists `pinned`: the dotted names a host application pinned (§12). Saving
  one has no effect, so the interface disables its control.
- **socket.io** is mounted at `/ws` (path `/ws/socket.io`); traffic is server to client only. REST
  stays the source of truth: events invalidate or patch the cache, and a reconnect refetches.
  A job event carries a **snapshot** of the job, never the live object the worker keeps writing
  to, because the bridge serializes it later on the event loop — aliasing made `download_started`
  arrive saying `completed`. And a REST answer is only as new as the moment the server received
  the request: the worker claims a job within a millisecond of `POST /downloads` returning, so
  `download_started` regularly overtakes the answer. The client stamps each job with the time of
  the last event and drops an answer to an older request, so a row cannot fall back to "queued"
  for a whole download. A progress event also promotes a job still cached as queued, once.
- **Security:** the default host is `127.0.0.1`. The `Host` header is checked against the bound
  host, which blocks DNS rebinding. A state-changing request whose `Origin` names another site, or
  whose `Sec-Fetch-Site` says cross-site, is refused; a request with neither header cannot come
  from a browser page and is allowed. A non-loopback host requires `server.access_token` on every
  request and on the socket handshake (bearer header, `hanakura_token` cookie or `?token=`).
  The only exemptions are the OAuth callbacks — exactly those paths with GET — because the browser
  arrives from Civitai with no header; they are still validated against the session and the Host.
  One is `/api/v1/auth/civitai/callback` under any prefix. The other, `/civitai/callback`, is a
  bundled client's fixed loopback path: it exists only on a server owning its root (no
  `api_prefix`, no mount, no `public_base_url`, loopback bind), answers 404 unless the effective
  client uses it, only completes a session sent there, and has its own cookie
  (`hanakura_oauth_cb`, path `/civitai/callback`). Both binding cookies must survive a callback
  while another sign-in from that browser is pending. The callback is built from the bound port and
  the loopback name the browser used (`localhost` and `127.0.0.1` do not share cookies), never
  from forwarding headers; a browser reaching a `0.0.0.0` server by another address gets no
  callback, only the device flow, unless `redirect_uris` lists one. `uvicorn.access` has a filter
  that drops callback query strings.
- **Serving the built UI:** the folder is found through `hanakura.webui.__path__`, so a
  source checkout and an installed wheel both work with no configuration. The mount is
  registered last, after every API route and the socket. A missing `dist/` is a warning, not an
  error — that is the normal state while working on the back end. `index.html` is never cached,
  so a browser cannot pair an old UI with a new server, while hashed files under `assets/` are
  cached for a year. An unknown path falls back to `index.html` only when the request accepts
  HTML, so a mistyped asset or API path still gets a 404.
- The server binds the listening socket itself and hands it to uvicorn, so the port that was
  tested is the port that serves. It moves up on collision unless `server.strict_port` (with no
  attempt cap: up to 65535, then wrapping round to 1024; it fails only when no port binds), prints
  `SERVER_READY url=…` on stdout, and writes `server.json` in the data directory.

## 11. Web UI

Vue 3 + Vite + TypeScript, Pinia, TanStack Vue Query, `openapi-fetch` with generated types,
socket.io-client, Lucide icons, `@material/web` wrapped inside `src/ui/`. Modules under `src/`
import each other by absolute path through the `@/` alias (`vite.config.ts` and `tsconfig.json`
agree on it), never relatively; `imports.test.ts` holds that. Hash-history routing, so
one build works under any sub-path; the API base URL is derived from the running script's URL,
and Vite's `base` is `'./'` so assets resolve wherever the app is mounted. Fonts and icons are
bundled: nothing is fetched from a third-party origin at run time, except preview images, which
load straight from each source's CDN, and the images a hub model card embeds, which load lazily
with no referrer.

**Text from a source is never trusted as HTML.** A Browse model description (HTML from Civitai,
Markdown from GitHub and OpenModelDB) and a hub model card both go through
`components/MarkdownContent.vue`, which renders with `src/markdown.ts`: cards need HTML for what Markdown
cannot express (centred banners, image rows, `<details>`), so markdown-it's `html` option is on
and the output is sanitised with DOMPurify against the allowlist in that file — document markup
only, no `class` or `style`, and every link and image hardened the same way whether it came from
Markdown or from a raw tag. Nothing reaches `v-html` unsanitised; `markdown.test.ts` holds that
promise. Widen the allowlist only for tags that cannot execute, load a script, frame another
page, or restyle the app.

Material Design 3 in two layers. Colour roles are generated from one source colour with
`@material/material-color-utilities` (Tonal Spot, light and dark, contrast level) and written to
`:root` as `--md-sys-color-*`. Static tokens live in `src/theme/tokens.css`: the 15 type styles,
shape radii (4, 8, 12, 16, 28, full), elevation by surface tone first, motion durations
(short 50–200, medium 250–400, long 450–600 ms) and easings (emphasized
`cubic-bezier(0.2, 0, 0, 1)`, decelerate `cubic-bezier(0.05, 0.7, 0.1, 1)`, accelerate
`cubic-bezier(0.3, 0, 0.8, 0.15)`), and state layers — **hover 8%, focus 12%, pressed 12%,
dragged 16%** (Google's token files say 12%, not the 10% some pages show). Spacing is a 4px base
unit, mostly in steps of 8.

One motion system in `src/ui/motion/`: `fade-through` between screens, `shared-axis-x` for folders
and tabs, `container` for card-to-dialog, `sheet` for drawers, `list` for grids (20 ms stagger,
capped), `collapse`, `snackbar`. Under `prefers-reduced-motion` everything becomes a short fade and
ripples are off. Navigation follows the window size classes: bottom bar below 600 px, rail above
(rvc-next's: Settings is the shell's `footer`, last in the bar and at the foot of the rail; only
the rail's destinations scroll when the window is too short, so Settings stays in the bottom-left
corner).

**The Hubs detail pane** uses that system rather than appearing and vanishing: `shared-axis-x`
carries it in from the right and back out (`--axis-dir` is flipped when closing), the pane leaves
inside its own column instead of the motion's default full-width absolute position, and the
column is held by a leaving flag until the pane is gone so the list widens after it rather than
under it. Both column states declare two tracks, so the widths interpolate; where the list is
hidden below 900 px the open state must keep the sized track **first**, because the hidden list
is out of the grid and the pane is then the first item. Picking another repository while the pane
is open is a `fade-through` on the pane's content, which is keyed by repository id.

**The Library's folder panel** follows Hanaikada's Browse panel. Below 840 px (a phone, a tablet
held upright) it is a `drawer` over the contents, closed at first: it opens below the toolbar,
whose height is measured (`ui/useElementHeight`) because it wraps, so the folder button before
the breadcrumbs (`aria-expanded` through `IconButton`'s `expanded`) can always close it again; a
tap on the scrim, Escape, a picked folder or narrowing the window closes it too. The layout
follows `useMediaQuery` through the `narrow` class, not a CSS media query, so the layout and the
button cannot disagree. In "All folders" each entry is a `FolderTree` of its own with its root's
name as a label; given a `rootId`, a node takes its subfolders from that root's tree, fetched only
once it is first opened, and a folder picked in it opens inside that root. An up button before the
breadcrumbs leads to the parent folder, and from a root's top to "All folders" when it is offered.

**Selection mode** follows Hanaikada's. While anything is selected, `components/SelectionBar.vue`
slides in below the toolbar (`collapse`, so the contents slide down rather than jump) with clear,
select all, move, delete and "Keep selection"; the toolbar itself never changes. Every card then
shows its checkbox (with a mouse it otherwise shows on hover; a folder's replaces its icon), a
click toggles an item instead of opening it, and the menu of an item that is part of a larger
selection offers only what applies to all of it. A kept selection survives opening other folders,
since each entry carries its root; a whole root is never selectable.

The grid's keyboard is Hanaikada's too (`components/gridKeyboard.ts`), on real focus rather than
a drawn one: the cards and folders are focusable already, so the keys act on the item holding the
focus and never on its menu button or checkbox. Arrows, Home/End and PageUp/PageDown move (columns
are counted from the laid-out first row), Shift selects the way, Enter opens even while
selecting, Space toggles, Ctrl/Cmd+A selects all, Escape clears, Delete deletes the selection or
the item, Backspace goes up. Ctrl/Cmd-click toggles and Shift-click selects a range from the last
toggled item, replacing the selection unless Ctrl/Cmd is held or the selection is kept. The
listener is on the capture phase, because a card turns Enter into a click before it bubbles.

**Dragging moves.** A model card or a folder dragged onto a folder — in the grid or any tree row —
moves there through the ordinary move operation, taking the selection along when the dragged item
is part of it (`components/libraryDrag.ts`). The payload has a type of its own, so the upload drop
zone, which takes only `Files`, ignores it; preview images are not draggable, or a drag starting
on the picture would carry the image instead. A whole root is never dragged, but is a target, and
a folder is never dropped into itself.

**Dialogs on a phone.** `AppDialog` becomes a bottom sheet below 600 px, with the phone's own
gutters and `env(safe-area-inset-bottom)` under the last row. Its centring grid declares
`minmax(0, 1fr)`: with the default `auto` track, a panel whose content has a wide minimum — a long
file name, a metadata table, a trigger word — grew the track past the window and pushed the whole
dialog off screen. Inside a dialog the same rule applies to every row: label-and-value tables stack
into one column, rows of controls wrap, and long names get `overflow-wrap: anywhere`. Nothing but
the image gallery scrolls sideways, and nested vertical scroll areas are dropped below 600 px so
the sheet itself takes the gesture.

**Overlays are layers (`ui/layers.ts`).** A dialog, a side sheet, an anchored menu, the
Library's drawer and the image viewer each register with `useLayer` while open instead of
listening on the document themselves, and only the topmost receives keys: one Escape closes one
layer, and a dialog's Tab trap cannot pull focus out of the viewer above it. A handled key is
`preventDefault`-ed, and a key something inside the layer already claimed is left alone. A
kept-alive view gives up its layer while hidden.

**Model images open larger.** `PreviewImage` with `openLabel` lays a button over the picture (a
sibling, since the NSFW reveal button cannot sit inside it) and emits `open` with its rectangle;
`ui/ImageViewer.vue` grows from it above the dialog, at z-index 45/46 — over dialogs, under the
snackbar. Browse's detail dialog passes its gallery (arrows, Home/End), and a reveal in the
gallery or the viewer holds in both. The Library's info dialog shows the preview file itself
(`previewUrl(…, 0)`). Closing a dialog closes its viewer.

The viewer's interaction and slide are Hanaikada's: the wheel, a pinch, a double-click and the
`+ - 0 1` keys zoom about the pointer, dragging pans a zoomed image with mouse or finger, and a
sideways drag of a fitted one pulls the page along before it slides out and the neighbour slides
in (`swipe-out`/`swipe-in` in `motion.css`); the arrows play the same slide, and a press during
one lands it and steps on. The image is placed by script — size and `translate` from the measured
stage and an invisible `.fit-area` that carries the gutters for the bar and the arrows — never by
percentage `max-height`, which inside a grid resolved against a row the image itself had grown, so
a tall image in a wide window overflowed it. A click beside the image closes, but not the click
that ends a drag. Two steps in one tick are one change of `index`: the `v-model` prop catches up
only when the owner renders.

**A path cut at its start goes through `ui/PathText.vue`.** The left-side ellipsis comes from
`direction: rtl`, but a leading `/` has no direction of its own, so in a right-to-left line it is
drawn at the far end: `/root/model` read `root/model/`. PathText isolates the path as
left-to-right inside that line; `ui.test.ts` fails on `direction: rtl` anywhere else.

**An example in an empty field is drawn in `--app-color-placeholder`** (the outline role), not
Material's on-surface-variant, which sat so close to typed text that an example read as a value
already entered. Only the colour changes: the text field's input is in its shadow root, and an
oblique face would not suit CJK text.

**A field and its buttons go in `ui/FieldRow.vue`** (Kodama's): the `end` slot is centred on the
field's own box (`--app-field-height`, 56px), not on the box and its supporting text, so a hint
never pulls a button out of line (Hubs' Open and Refresh, `TokenField`'s Save and Clear). Text
fields and selects keep their own height (`height: fit-content`) and field grids
`align-items: start`, so fields side by side keep their boxes aligned when only one has a hint.
`layout.test.ts` holds both. `Tabs` is a rounded bar on surface-container with a pill indicator
and no divider; Hubs sets it in the page's gutter.

**The Hubs model card opens expanded** for every repository shown, even after it was collapsed
for the last one: it is what the repository is about.

**A row that pairs a name with a control needs `min-width: 0` on the item holding the text.** A
model file name is one long unbreakable word, so the row's min-content width is the whole name,
and a flex item keeps `min-width: auto` by default: the card's overflow menu was pushed out and
clipped away, and the snackbar's buttons went off the screen. `layout.test.ts` lists the rows
that carry a name and holds the rule.

Preferences (theme, source colour, contrast, language, last source, hub and root, view mode) are
client state: `localStorage` plus the server's client-state endpoint, with an early script in
`index.html` applying the theme before the bundle loads to avoid a flash. The language defaults
to `auto`, which follows `navigator.language` (and its `languagechange` event): any `zh` tag
gives `zh-CN`, anything unsupported gives English. `useI18n().locale` is always the resolved
locale; only the preference holds `auto`.

**Widths follow the window.** A fixed pixel `max-width` (or `width: min(Npx, …)`) outside a media
query leaves a wide screen mostly margin; caps scale with the viewport through `clamp()` or
`max()` instead — form dialogs up to a comfortable bound, large dialogs, the Library's folder side
and the model cards with the window. `layout.test.ts` holds this for every `.vue` style block.

**Views keep their state in memory, never on disk.** `App.vue` wraps the routed views in
`<KeepAlive>`, so a search, an open folder, a tab or an expanded panel survives switching views,
and a reload starts afresh. Two pieces live in `src/viewState.ts`: the last location of each view,
which the navigation links open (choosing the destination already on screen still returns it to
its start), and scroll positions, captured in `router.beforeEach` and restored in the transition's
`enter` hook — only when the view returns to the same URL, since a browser resets scrolling on
elements that leave the document. A kept-alive view goes on reacting in the background, so a view
that reads or writes its URL query must use `useViewQuery()`: it follows the URL only while
the view is on screen, and a change made while hidden updates the remembered location instead of
another view's URL.

Uploads reach the library two ways: files or a whole folder dropped on the screen, and the same
through the system file picker behind the **Upload** button, which uses one throwaway
`<input type="file">` (`webkitdirectory` for a folder, `webkitRelativePath` for the structure).
A finished download offers **Show in the library**, which opens the folder it landed in, asking
`locate` (§10) when the job was given an absolute folder and so carries no root.

**Signing in with Civitai opens a new tab** (`components/CivitaiAuthPanel.vue`), for the browser
flow as for the device one. The tab is opened in the click handler, before the start request is
awaited, because a browser blocks a new tab opened after an `await`; it gets no `opener`, and is
closed again if the start fails. The settings tab follows the session (`useCivitaiSession`), as
it does a device sign-in. The browser flow's `return_to` carries `civitai_tab=1`, so the page the
callback lands on closes itself; a browser that refuses leaves it showing the outcome. With the
new tab blocked, the browser flow navigates the current tab instead, as it used to.

In development, Vite proxies `/api`, `/openapi.json` and `/ws`. Proxy failures that mean "the API
server is restarting" (ECONNRESET, ECONNREFUSED, EPIPE…) are collapsed into one throttled line by
a custom logger; everything else is still printed in full.

## 12. Embedding in another application

`hanakura/embed.py` is the public façade, re-exported lazily from the package so
`hanakura version` does not pay for FastAPI. Its module docstring carries the worked example;
in short:

```python
from hanakura import HanakuraServer, ModelRoot

hub = HanakuraServer(data_dir=..., settings_path=..., model_roots=[ModelRoot(path, layout="comfyui")],
                     lock_model_roots=True, combined_view=True, port=0, api_prefix="/tools/hanakura", settings={...})
url = hub.start()   # non-blocking, returns the URL; hub.run() blocks; it is a context manager too
hub.stop()
```

How each part works, so it stays that way:

- **Live managed roots.** An embedding application passes a complete, stable-ID root snapshot to
  HanakuraServer.replace_model_roots. It replaces the in-memory pinned override, never the saved
  settings or user files. RootsChangedEvent invalidates the root list and library queries, including
  the combined view. An optional opaque ModelRoot.group scopes the browser view's root list,
  combined listing and download suggestions. HanakuraServer.view_url(group) preserves this scope
  across SPA navigation; unknown/removed groups remain empty. Group selection is a UI convenience,
  not a separate security principal. Queued or resumed downloads on a managed root fail if that
  root was moved rather than writing to the replacement directory.
- **Embedded authentication.** HanakuraServer accepts a CredentialStore and BrowserTransport
  supplied by its caller. The transport reserves an exact loopback callback path, opens the
  browser, returns the raw callback query once, and ends the flow; Hanakura alone implements
  Civitai PKCE, state, provider errors, token exchange and refresh. The UI polls its own existing
  binding-cookie session; an external browser does not need that cookie. Tokens never appear in
  the API response or provider-independent host UI. The service access token in view_url is
  passed in a fragment, removed before the SPA mounts and used by its normal authenticated client.
- **Pinned settings.** `SettingsService(overrides=…)` holds a layer above the file and the
  environment that is never written back, so `settings={...}` and locked `model_roots` cannot be
  changed through the API. `build_services(settings_overrides=…, roots_locked=…)` passes them on.
- **All folders.** `combined_view=True` or `False` pins `library.combined_view` (§7) through the
  same override layer, merged with any other `library` values in `settings`; `None` leaves it
  to the user. The settings page shows a pinned value disabled, from the view's `pinned` list.
- **Locked roots.** `LibraryService.roots_locked` makes add, update and remove raise
  `ConflictError`; `GET /app/meta` reports `roots_locked` and the interface hides the actions.
  Unlocked roots are merely seeded at start-up, so the user may add their own.
- **Ports.** `port=0` binds any free port, a number asks for that one, `None` takes the settings'
  port; binding works as in §10.
- **Prefix.** `create_app(api_prefix=…)` moves the API, the socket and the static UI under one
  path. The web UI needs no change: it derives its base URL from its own script's URL. Security
  paths (public health, the OAuth callback exemption, protected prefixes) are built from the
  prefix, and the OAuth redirect and callback URL include it.
- **Lifecycle.** `start()` runs uvicorn in a thread and waits for `server.started`; `stop()` sets
  `should_exit`, joins, closes the socket and the services, and is safe to call twice.
- **Host directories.** Roots may carry a `kind` fallback hint; layout mappings and detected
  file kinds remain separate. `downloads.kind_destinations` selects a root and relative folder
  per kind. UI suggestions and downloads share `LibraryService.suggest_destination`; explicit
  destinations win and invalid configured targets fail rather than falling back. Explicit host
  IDs survive seeding, and generated host IDs must not depend on Python's randomized `hash()`.
  A host that exposes a whole model directory must register it as a root of its own with no kind
  hint: the Library then leads with it and opens on it, ahead of the per-kind folders (§7).
- **Direct ASGI embedding.** A host can mount `create_app(services)` without another listener.
  It owns entering/exiting the child lifespan on its event loop and closing the services, and
  must protect both HTTP and WebSocket access using its own authentication. Mounted security
  and Socket.IO paths account for both old and new Starlette mount semantics. `public_base_url`
  is a trusted host-supplied external UI URL for OAuth behind a proxy, not a routing prefix.
  OAuth binding cookies, callbacks and return paths share the same public deployment prefix.

## 13. Testing

Both suites run offline.

- **Python (pytest):** detection against real saved headers plus synthetic ones; path safety
  (traversal, absolute paths, symlink escapes, reserved names, clashes); library operations in a
  temporary directory (companions follow, nothing is overwritten); the download manager against
  `httpx.MockTransport` (redirects, `Content-Disposition`, range resume, hash mismatch, 429,
  cancel mid-stream, pause and resume, crash recovery); source and hub parsing from recorded
  responses; the five port cases; OAuth (PKCE, every refusal, refresh, rotation, concurrency,
  revocation, the manual/OAuth matrix, no credential in any response, client resolution, scope
  checks, issuing-client ownership, cancellation and disconnect races, and the device flow on a
  fake clock — `FakeClock` in `tests/core/test_auth.py`, so no test waits out an interval); the API with `TestClient`;
  the CLI with `CliRunner`, including a snapshot of the whole command tree; the architecture rule.
- **Web (vitest + vue-tsc):** the base-URL helper, `ui/` components, theme generation, i18n,
  formatting, the no-literal-colours and absolute-import rules, the dev proxy filter, the
  model-card sanitising, the download cache's event ordering, and the views and components whose
  logic is worth holding — the destination picker, the link form, the library screen, a
  download row and the Civitai sign-in panel — mounted with `@vue/test-utils` and their queries and stores mocked. The default
  environment is happy-dom, but DOMPurify is a no-op there
  (its walk stops when happy-dom's `NodeIterator` loses the removed walk root), so
  `markdown.test.ts` and `MarkdownContent.test.ts` set `@vitest-environment jsdom` in their docblocks. Any future test that
  renders a model card needs the same line, or it will assert against unsanitised HTML.
- Tests that need the network are marked `live` and deselected by default.
- When you fix a bug, add the test that would have caught it.

## 14. Invariants worth keeping

One line each; the section in brackets explains why.

- `core` imports no web or CLI framework, and the API and CLI stay thin. [§2]
- Never unpickle a model file, and never copy code from ComfyUI (GPL-3.0). [§6]
- Never overwrite a user's file silently, and never write or delete outside a root. [§7]
- A credential is never returned to a client, written into a job record, logged, or sent to a host
  other than the one it belongs to. [§5, §9]
- Manual API tokens keep working with no OAuth configured, and nothing switches authentication
  method by itself. [§9]
- Nothing from a source reaches `v-html` unsanitised, and no source's text is trusted as HTML.
  [§11]
- Hub downloads cannot pause; do not add a pause button that promises otherwise. [§8]
- The generated `schema.d.ts` is committed and regenerated whenever the API changes. [§10]
- A host application's pinned settings and locked model folders cannot be overridden from the UI,
  the API or the command line. [§12]
- `websockets` stays a declared dependency: uvicorn speaks WebSocket only with it or `wsproto`,
  and without one the socket silently drops to long polling.
- An anchored menu renders at the end of the document, never inside a card or row that clips it.

## 15. Known gaps

- The bundled sign-in rests on one user-reported run (2026-10-21): Civitai ComfyNodes refused
  scope 5 with `invalid_scope` and signed in with scope 1, and a download then succeeded — through
  a temporary launcher, not a normal start, and without recording the model, whether it needed an
  account, or whether another credential was in use. Still unchecked live: the normal start-up
  path, refresh, restart recovery, revocation, the production credential store, an
  account-only download with OAuth as the confirmed credential, and the device flow. No complete
  Civitai file was ever downloaded end to end by an agent (they run to hundreds of megabytes); a
  mock test covers the flow, including the token being dropped on the redirect to storage.
- What else is known about candidate clients, from anonymous probes of
  `POST https://auth.civitai.com/api/auth/oauth/device` on 2026-10-21 and from source
  (civitai/civitai `50edece`, civitai-comfy-nodes `1bcb195`, civitai-link-desktop `9f39a5d`):
  ComfyNodes answers `unauthorized_client` (no device grant); Civitai Link Desktop
  (`civitai-link-desktop`) and the Civitai CLI (`civitai-cli`) issue a code for scope 1 and refuse
  5 as exceeding their permissions, but no one has signed in through them. The authorization
  endpoint sends an anonymous browser to `/login` before checking client, redirect or scope, and it
  enforces a per-client access mode (open, testers only, disabled) for third-party clients. A
  loopback redirect matches a registered one on any port and any of `localhost`, `127.0.0.1`,
  `::1`, with the same scheme and path; anything else must match exactly. Revocation always
  answers 200.
- ControlNet, embedding and upscaler detection rules have only synthetic fixtures.
- hf-mirror and Gitee AI endpoints were never tested from a network that needs them.
- Uploads — dropped files and the file picker — are covered at the API level and in unit tests,
  not by dropping or choosing a file in a real browser. Saving a library file through the
  browser is covered the same way, and so is the "All folders" screen.
- The Windows credential store, and the app on Windows generally, is untested.
- **Packaging:** the root `LICENSE` is the GPLv3 text copied from `sd-webui-all-in-one`, and
  `pyproject.toml` declares no `license` and no `urls`, so the published releases carry neither.
  Releasing itself works by pushing to `main`, but no `v*` tag has ever been pushed, so the tag
  check and the GitHub release job have never run.
- "Select similar models" from the original plan is implemented as filters for kind and base
  model; nobody has confirmed that is what was meant.
