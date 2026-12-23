---
name: zotero-start-up
description: Start-of-day for the aiops-zotero-mcp repo, the counterpart of zotero-wrap-up. Picks up from the live Next list in the git-ignored worklog.md: syncs the repo, reads what landed on GitHub since the wrap-up (commits, PRs, Dependabot, issues, CI), checks the release matches main and that the Zotero on this machine runs that build, checks Zotero against the recorded baseline for leftover test state, then shows today's Order with each item's current status and starts the first item that needs nothing from Sacha. Read-only. Use when Sacha says "start up", "good morning", "let's start", or "continue from the Next section of worklog.md" in this repo.
---

# Zotero MCP start-up

Run from the repo root (`~/Documents/repos/tvl/aiops/aiops-zotero-mcp`). This is the morning half of
`zotero-wrap-up` (`.claude/skills/zotero-wrap-up/SKILL.md`): wrap-up writes the Next list and the Zotero baseline,
start-up reads them back against what changed overnight. Every check reports what it read, not that a command ran.
The repo's CLAUDE.md applies throughout.

Start-up changes nothing: no commits, pulls, branch switches, merges, releases, plugin installs, or changes in
Zotero. The day's stages go into the worklog at wrap-up.

## 1. Repo

1. `git fetch -q --all --prune`, then `git status -sb`: the current branch, ahead/behind `origin/main`, and every
   uncommitted file. Leave them alone. Behind `origin/main` with a clean tree: put "pull" in Sacha's actions (or
   do it when Sacha says so); don't pull here.
2. `wt list`: every worktree, and which branches are already merged into `main` (candidates to remove; ask, don't
   remove).

## 2. The live Next list

Read `worklog.md` from the working tree (it is git-ignored, so it exists only here). The first `### Next` heading
that is not "Next (as at the end of …)", under the newest `## YYYY-MM-DD`: the Start line, "Order for <day>", the
open items by owner (**Sacha**, **Claude**), the `### Zotero baseline` block, and the work-in-flight paths (plan or
progress files, worktrees). Read each named progress file's last entries.

No `worklog.md`, or no wrap-up for the last working day: say so, then rebuild the picture from
`git log --format='%h %ad %s' --date=short -20 origin/main`, the open PRs and issues, and any progress file under
`.superpowers/sdd/`; suggest running `zotero-wrap-up` tonight to start the worklog.

## 3. GitHub since the wrap-up

- Commits on `origin/main` after the wrap-up's date that the worklog doesn't record.
- Open PRs with checks (`gh pr list -R sachajw/aiops-zotero-mcp --state open`, `gh pr checks <n>`), Dependabot
  included; issues opened or commented on since
  (`gh issue list -R sachajw/aiops-zotero-mcp --state open --json number,title,updatedAt`).
- CI on the `origin/main` head:
  `gh run list -R sachajw/aiops-zotero-mcp --commit <sha> --json workflowName,conclusion,url`.

## 4. Release and the running plugin (all reads)

Run every check in `zotero-wrap-up` step 2 (tag and unreleased commits, `updates.json` and its link, the release
asset and its hash, CI, the MCP `initialize` with the fnox token on stdin and `serverInfo.version`, the installed
`.xpi` hash). Also through the zotero-dev bridge (retry once on "Could not find Zotero console actor"):
`Zotero.version`, which must fall in the manifest's range (`addon/manifest.json`: `strict_min_version` 7.0,
`strict_max_version` 11.*). A Zotero update outside it, or the plugin not running, is the first thing to report.

Then answer every check that today's Order names with an expected value: the expected value, what was read, met or
not.

## 5. Zotero against the baseline (reads only)

Run the reads of `zotero-wrap-up` step 3 (prefs with user values, test collections not in the trash, `Zotero._*`
globals, open plugin windows, a stand-in on `127.0.0.1:18765`, the view and the item pane) and compare each with the
worklog's `### Zotero baseline`. A difference is listed with both values; clean nothing here. Leftover test state
goes in Sacha's actions as one decision ("restore to the baseline: 1 yes (recommended) / 2 leave").

## 6. Reply to Sacha, then start

Lead with what Sacha must do, numbered: PRs or Dependabot updates to merge (full URLs), a pull, a release to cut,
leftover test state to restore, decisions with numbered options and the recommended one marked.

Then today's Order as a numbered list, each item with its status from steps 1–5: done, moved (by which commit, PR
or check, with the figure), or still waiting (on whom, since when). Then one line each for repo, GitHub, release
and running plugin, and Zotero against the baseline.

Then start the first Order item that needs nothing from Sacha, saying "Starting item N: …". Code changes follow
CLAUDE.md (commits straight to `main`; `mise run check` before each commit; a check in the running Zotero for
anything user-facing, recording the Zotero state first so it can be restored). If every item waits on Sacha, stop
after the reply.
