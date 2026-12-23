---
name: zotero-wrap-up
description: End-of-day wrap-up for the aiops-zotero-mcp repo, so the next session starts from worklog.md alone. Collects the day's commits, worktrees and open PRs/issues, checks the release matches main (tag, updates.json, release asset, CI) and that the Zotero on this machine runs that build, finds test state left in Zotero (prefs, fixture collections, stand-in server, bridge globals, open windows) and cleans only what this session created, then writes today's worklog stages, the Zotero baseline and the live Next list in the git-ignored worklog.md. Use when Sacha says "wrap up", "end of day", "I'm stopping", "we continue tomorrow" in this repo. Not for a single deferred item.
---

# Zotero MCP wrap-up

Run from the repo root (`~/Documents/repos/tvl/aiops/aiops-zotero-mcp`). Every step ends with a read-back of the
thing it checked or changed; report what the read-back returned, not that a command ran. The repo's CLAUDE.md
applies throughout (commit format, release steps, Zotero quirks).

`worklog.md` is git-ignored (Sacha, 2026-12-23): the repo is public, and the worklog holds fixture keys, pref values
and half-done work. Never commit it, never quote it in an issue, PR or release note. No hours or timesheet.

## 1. Collect the day (no questions yet)

1. `git fetch -q --all --prune`. Commit window in SAST across all branches:
   `TZ=Africa/Johannesburg git log --all --since='<YYYY-MM-DD> 00:00' --until='<YYYY-MM-DD> 23:59' --format='%ad %h %s' --date=format-local:'%H:%M' | sort`
   First and last commit and the count; breaks are not known, say so.
2. `git status -sb` in this checkout and `wt list` for every worktree: uncommitted files, commits not on
   `origin/main`, worktrees whose branch is already merged. List them; commit, push or remove nothing unless Sacha
   asks. The untracked `fnox.toml` is Sacha's own: leave it, and never `git add` it.
3. GitHub (`sachajw/aiops-zotero-mcp`): open PRs with their checks
   (`gh pr list -R sachajw/aiops-zotero-mcp --state open`, then `gh pr checks <n>`), Dependabot included; open
   issues (`gh issue list -R sachajw/aiops-zotero-mcp --state open`). New since the last wrap-up are marked new.

## 2. Release and the running plugin (all reads)

1. **Tag:** `git describe --tags --abbrev=0 origin/main` and `git log --format='%h %s' <tag>..origin/main`.
   Commits after the tag are unreleased; a `✨ FEATURE` or `🐛 FIX` among them is a finding (installed copies
   won't get it until a release). `package.json` `version` equals the tag without `v`.
2. **Update path:** `curl -sL https://raw.githubusercontent.com/sachajw/aiops-zotero-mcp/main/updates.json`: its
   `version` equals the tag, and its `update_link` answers 200 (`curl -sIL -o /dev/null -w '%{http_code}'`).
3. **Release asset:** `gh release view <tag> -R sachajw/aiops-zotero-mcp --json assets` lists
   `aiops-zotero-mcp-<version>.xpi`. If `build/aiops-zotero-mcp-<version>.xpi` exists, download the asset into a
   new temp directory (`gh release download <tag> -p '*.xpi'`) and compare `shasum` with it.
4. **CI:** `gh run list -R sachajw/aiops-zotero-mcp --commit <origin/main sha> --json workflowName,conclusion,url`:
   `ci` and `commitizen` succeeded (a run still going is reported as such, with its URL).
5. **Running plugin:** an MCP `initialize` against `http://127.0.0.1:23119/aiops-mcp` with the token from fnox,
   passed on stdin so it never sits on a command line:

   ```bash
   mise exec -- fnox exec -P shell -- sh -c 'printf "header = \"Authorization: Bearer %s\"\n" "$ZOTERO_MCP_TOKEN" | curl -s -K - -H "Content-Type: application/json" -H "Accept: application/json, text/event-stream" -d "{\"jsonrpc\":\"2.0\",\"id\":1,\"method\":\"initialize\",\"params\":{\"protocolVersion\":\"2025-06-18\",\"capabilities\":{},\"clientInfo\":{\"name\":\"wrap-up\",\"version\":\"1\"}}}" -w "\nHTTP %{http_code}\n" http://127.0.0.1:23119/aiops-mcp'
   ```

   HTTP 200 and `serverInfo.version` = the tag's version. Anything else (not running, 401, an older or a
   locally built version) is a finding. Also `shasum` of
   `~/Library/Application Support/Zotero/Profiles/*/extensions/aiops-zotero-mcp@sachajw.github.io.xpi` against the
   release asset: a local build with the same version number shows up here.

Fix nothing here; findings go in the worklog and the Next list.

## 3. Test state left in Zotero

Through the zotero-dev bridge (`zotero_execute_js`; a first call sometimes answers "Could not find Zotero console
actor": retry once). Compare against the **Zotero baseline** recorded in the last worklog (step 4.3); without one,
report what you find and ask before changing anything.

- **Prefs:** every `extensions.aiops-zotero-mcp.*` pref that has a user value
  (`Services.prefs.getChildList(...)`, `prefHasUserValue`), values shown except the token (show only whether it is
  set). A test backend such as `bulk-test` on `127.0.0.1:18765` in `llm.backends`, or an `llm.activeProfile`
  pointing at it, is test state.
- **Fixtures:** collections not in the trash whose names start with a test prefix this session used
  (e.g. `aiops-bulk-`, `aiops-live-`), with their item counts.
- **Leftovers from checks:** `Zotero._*` globals a check script set (list them by name), open plugin windows
  (`Services.wm.getEnumerator(null)`, document URI ending `bulk.xhtml` or `assistant.xhtml`), a stand-in model server
  (`curl -s -m 2 http://127.0.0.1:18765/stats`) and its directory under `/tmp`.
- **View:** the selected library/collection and whether the item pane is collapsed
  (`ZoteroPane.itemPane.collapsed`), against the baseline. A selected collection that is in the trash is a finding
  (a check trashed it while Sacha's view was on it).

Clean only what this session created and can name: restore prefs to the values the session recorded before
changing them (clear the user value if there was none), trash (never erase) the session's fixtures and their child
notes, stop the session's stand-in and delete its directory, close its windows, delete its `Zotero._*` globals,
restore the view. Read each back. Anything older or unexplained: list it and ask Sacha in one line.

## 4. Worklog (`worklog.md` at the repo root, git-ignored)

If the file doesn't exist, create it with a `# Worklog — aiops-zotero-mcp` heading and one line: newest day first;
each day's **Next** list is the live one and earlier ones are history; git-ignored, never committed. Confirm it is
ignored: `git check-ignore -q worklog.md` exits 0.

1. Today's `## YYYY-MM-DD` section at the top, one stage per piece of work, headed by area (`### MCP · …`,
   `### Assistant · …`, `### Release · …`, `### Docs · …`, `### Ops · …`), each with: what (one line), why (who
   asked, quoted, or the finding it fixes), how (commits, release tag), checks with the figures read back (tests
   run and their counts, what was checked in Zotero and what it returned), and limits (what was not checked, and
   why).
2. One `### Ops · end-of-day checks` stage from steps 1–3: one line per check with its figure, findings marked.
3. A `### Zotero baseline` block: what the machine's Zotero should look like with no test running, so the next
   session's checks can restore it: Zotero version, plugin version running, the selected library/collection (name
   and key, not just an ID), item pane collapsed or not, and every `extensions.aiops-zotero-mcp.*` user value
   (token: set / not set only). Carry it from the previous day, updated with anything Sacha changed.
4. Work in flight that lives elsewhere: plan or progress files (e.g. `.superpowers/sdd/<plan>/progress.md`,
   `docs/superpowers/plans/...`), worktrees, exported transcripts. Name each path and what state it is in, so
   start-up never needs the transcript.
5. The live **Next** list under today's section and only there:
   - First line: how to start ("Claude in this repo, prompt `start up`; Zotero running with the plugin").
   - "Order for <next working day>": numbered, the first things to do, each with the exact thing to check.
   - Then every open item by owner: **Sacha** (decisions, GitHub approvals, anything in the Zotero UI only Sacha
     can do), **Claude** (code, docs, checks). Carry from the previous Next with today's changes applied; drop what
     was done today. Open Dependabot PRs and failing CI runs are items.
   - Relabel the previous day's `### Next` heading "Next (as at the end of <date>)".

Read back the new section (print it) and `git status --short` (worklog.md must not appear).

## 5. Reply to Sacha

Lead with what Sacha must do, numbered (PRs or Dependabot updates to merge with full URLs, a release to cut, test
state found that needs a decision, with numbered options and the recommended one marked). Then one line per step
above with what the read-back showed (commit window and count; worktrees and uncommitted work; PRs and issues; tag,
updates.json, asset, CI, running version; test state found and cleaned; worklog stages added). Then the first item
of tomorrow's Order. Nothing else.
