## v0.16.1 (2026-12-23)

### Bug Fixes

- bulk window and item pane no longer act on the same item twice

## v0.16.0 (2026-12-23)

### Chores

- keep ticks in finished bulk rows while later rows run
- count jobs stopped before they started
- address the review of the bulk window
- share the Assistant's per-item action and state between modules

### Docs

- README explains the Assistant actions on many selected items
- implementation plan for bulk selections, Part B

### Features

- apply ticked suggestions from the bulk window
- tick suggestions in the bulk window, and discard them
- Assistant menu actions run on up to 100 selected items in a review window
- planBulkApply turns ticked suggestions into tool calls
- runBatch runs jobs a few at a time, with skip and cancel

## v0.15.0 (2026-12-22)

### Bug Fixes

- name parent_item_keys in the collections refusal
- allow Zotero 11 in the plugin manifest
- zotero_cite works on Zotero 11, whose citation engine has no free()

### Docs

- tool descriptions and the usage guide say how item_keys behaves
- implementation plan for bulk selections, Part A
- design for bulk selections
- CLAUDE.md: search ordering and why there's no progress stream

### Features

- zotero_add_note takes parent_item_keys
- zotero_set_related takes item_keys
- zotero_update_item takes item_keys, all or nothing
- read tools take item_keys, one entry per key
- key-pair schemas and perKey for calls on many items

### Tests

- cover a mixed related-items outcome and a real creators update
- pass item_keys as a list in the never-both live test

## v0.14.0 (2026-11-23)

### Features

- zotero_search_items ranks by relevance, with a sort option

## v0.13.2 (2026-11-22)

### Bug Fixes

- actions hint no longer mentions an Apply button

## v0.13.1 (2026-11-22)

### Bug Fixes

- actions default to sonnet, and the Z.ai preset's sonnet tier is glm-5.3

### Docs

- README: model comparison results for the actions
- CLAUDE.md: related items and long-running zotero-dev jobs
- README explains which model each Assistant feature uses

## v0.13.0 (2026-11-22)

### Docs

- README rewritten around the plugin's two parts and who can use what
- CLAUDE.md: both API formats, OpenAI-format live tests, Claude Desktop guide

### Features

- related items: show them, link and unlink them, and suggest them

## v0.12.0 (2026-11-22)

### Docs

- ChatGPT can reach the plugin privately through OpenAI's Secure MCP Tunnel
- use the plugin from the Claude desktop app with a Claude subscription

### Features

- OpenAI chat-completions support: OpenAI, OpenRouter, Ollama, LM Studio

## v0.11.0 (2026-11-22)

### Features

- add a local gateway or proxy in Settings, with an optional key

## v0.10.0 (2026-11-22)

### Features

- set up the assistant with an API key in Settings; https providers and x-api-key keys

## v0.9.0 (2026-11-22)

### Docs

- CLAUDE.md covers the assistant and undo, with stale parts fixed

### Features

- choose the chat and actions model per backend

## v0.8.0 (2026-11-22)

### Features

- plugin changes can be undone with Zotero's Edit → Undo

## v0.7.0 (2026-11-22)

### Bug Fixes

- delete an item's saved conversation when the item is permanently deleted

### Features

- assistant keeps conversations across restarts, formats replies, and remembers changes when stopped

## v0.6.0 (2026-11-22)

### Docs

- CLAUDE.md: the uncaught exception on install is Zotero's L10n re-translation

### Features

- library assistant window: changes run only after you approve each one

## v0.5.0 (2026-11-22)

### Features

- chat about the open item in Zotero, with streaming, Stop and a settings pane

## v0.4.0 (2026-11-22)

### Features

- in-Zotero assistant: summarise to note, suggest tags, suggest collections

### Refactors

- run tools through a shared runner

## v0.3.0 (2026-11-22)

### Features

- find unfiled items, and collections by name with their full paths

## v0.2.4 (2026-11-22)

### Builds

- ship LICENSE inside the .xpi

### Chores

- license under MIT

### Docs

- repo is public, so Zotero's automatic updates work

### Security

- upgrade eslint and typescript-eslint so minimatch is patched (GHSA-g3hv-75wg-m249)

## v0.2.3 (2026-11-22)

### Bug Fixes

- strict tool inputs, paging fields, missing-file fulltext, failed metadata runs, half-applied renames
- overlapping add_file calls keep autoRecognizeFiles; stable search paging; batch writes in one transaction

### Docs

- README, CLAUDE.md and usage for strict inputs, paging fields, stable search order, all-or-nothing batch writes
- expand install, upgrade, and release docs

## v0.2.2 (2026-11-18)

### Bug Fixes

- load the bundle uncached so an upgrade never runs the previous version

### Chores

- track .gitattributes for graphify's graph.json merge driver

## v0.2.1 (2026-11-17)

### Bug Fixes

- zotero_retrieve_metadata reports slow items as pending instead of timing out

### Docs

- CLAUDE.md for agents; README covers pending results and the wait pref

## v0.2.0 (2026-11-17)

### Features

- zotero_retrieve_metadata runs Zotero's "Retrieve Metadata for PDF"

## v0.1.1 (2026-11-14)

### Builds

- cz bump updates updates.json and commits as 🚀 RELEASE

### Docs

- worked examples with real calls and replies; singular/plural in tool summaries
- usage guide for the whole Zotero library (connect, ask, dry run, tools, troubleshooting)

## v0.1.0 (2026-11-14)

### Builds

- zip the plugin with fflate instead of the system zip tool

### Features

- Zotero plugin serving MCP on Zotero's own localhost server
