# Agent Guide: the Findings Tracker

The tracker is the **main copy** of our findings. The folder `solidcraft_scx_findings` beside the workspace (`*.md`) is the older copy: don't edit it for new work.

```powershell
$CLI = "<workspace>\tracker\cli.py"            # the folder this guide is in
$env:TRACKER_AGENT = "a-name-for-this-session"   # used for claims and notes
```

A finding can be named `13`, `#13` or `bugs-0013`. Texts can be given as `@file.md`, or `-` for standard input. Most lists have `--json`. In PowerShell, quote `'#13'` and `'@file.md'`.

**Numbers:** `F119` is a finding, `L-119` a lead, `#119` always a GitHub issue or PR. The commands take a finding as `F119` or `119`.

## The loop

```powershell
python $CLI sync-github                 # read all open PRs and all linked ones (about 20 s)
python $CLI attention                   # CI, review threads, maintainers, landed PRs. Handle these first
python $CLI seen 2348                   # hide the news of a PR until something changes there

python $CLI next --limit 15             # leaves out what waits, is blocked or is claimed by others
python $CLI search "union find" --active
python $CLI show 13 --full              # everything, with progress notes
python $CLI clash crates/scx-num/src/   # open PRs of anybody that change these files
python $CLI overlaps crates/scx-num/src/error.rs   # other findings on the same file
python $CLI claim 13                    # 8 hours; claim again to go on, `release` when you stop

python $CLI note 13 "Tried X, measured Y"
python $CLI link-pr 13 fixes 2385
python $CLI update 13 --status in_review
python $CLI land 13 cafe8b1dce --left "two copies in scx-lab"   # without --left: done
```

New bugs outside the current work:

```powershell
python $CLI add --tags bug --severity high --file crates/scx-curve/src/area.rs:42-60 `
  --title "Short description" --problem '@problem.md' --plan "What to change" --found-during 13
```

## What a PR is to a finding

| Role | Meaning | Effect |
|---|---|---|
| `fixes` | It does the work, or part of it | Shown in `attention`: CI, reviews, landing |
| `waits_for` | The finding cannot start before it lands | Left out of `next` until it is on `main` |
| `related` | Worth knowing | None |

A finding can have any number of each.

**Closed does not mean landed, and landed does not mean done.** The maintainers put the commits on `main` themselves and close the PR. `sync-github` looks for the commit on `main`, and never changes the status of a finding. Check what the commit covers, then use `land`, which refuses a commit that is not on `main`.

## Status

- `done` needs a commit (`land`) or a reason (`--why`). `wontfix` and `blocked` need `--why`.
- `partial`: something is on `main` or in a PR, and `--left` says what is missing.
- Tested and found no fault: `update 13 --status wontfix --why "14 cases, no wrong result"`.

## Is a finding still true?

`stale` lists open findings whose files changed since somebody checked them. Look at the code again, correct the finding, then `verify 13`. `verify` compares with `repo\`, so run `sync_main.ps1` first.

## The map

Findings, their files, crates, PRs and leads are also one graph, to walk from one thing to what it has to do with. A node is named `F119` (finding), `L-5` (lead), `PR2560`, `file:crates/x/src/a.rs` or `crate:scx-make`. The web page shows the same graph at `http://127.0.0.1:8090/app/map`.

```powershell
python $CLI find-node swept                  # nodes by a word: findings, files, crates, PRs
python $CLI neighbors F52                    # what F52 is connected to, and how
python $CLI neighbors file:crates/scx-blend/src/planar_fill/graph.rs --kind touches,changes   # who else is on this file
python $CLI graph F52 --depth 2              # everything within two steps of F52
python $CLI graph                            # the whole map of the unfinished findings, the most connected first
python $CLI path F13 F52                     # how two things hang together, step by step
```

| Connection | Between |
|---|---|
| `depends_on`, `found_during`, `overlaps`, `supersedes`, `related` | two findings, as somebody entered it (`relate`) |
| `part_of` | a finding and the bundle it is in |
| `fixes`, `waits_for`, `related_pr` | a finding and a PR (`link-pr`) |
| `touches` | a finding and a file it is about |
| `changes` | a PR and a file it changes |
| `promoted_to`, `folded_into`, `led_to` | a lead and its finding |
| `in_crate` | a finding or a file and its crate |

`path` gives the way that means the most, not the shortest: a connection that somebody entered costs 1, a file of a finding 2, a file that a PR also changes 4, the same crate 6. It leaves crates out unless `--through finding,file,pr,lead,crate` names them. A way over `changes` and `in_crate` alone says "near each other", not "belongs together". All four commands have `--json`.

## Leads

Hits of the scanners, not yet findings. Each run takes the next ones, the strongest first.

```powershell
python $CLI add-lead --title "..." --summary "seen while ...; from reading, not reproduced" --file crates/x/src/a.rs:10-20 --tags bug --commit <main>
python $CLI ingest-leads --tools rca,jscpd --limit 30
python $CLI leads --full
python $CLI collisions                       # leads about the same lines as a finding
python $CLI fold 4 13
python $CLI promote 5 --tags bug
python $CLI dismiss 6 7 --reason "alike by chance"
```

## Ranking

`rank 13 --impact 4 --confidence 5 --effort 2 --conflict-risk 1 --maintainer 3 --reason "..."`. Without it, only the severity counts, and most findings share the same few scores. So rate a finding whenever you have looked at it.
