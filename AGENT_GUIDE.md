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

## The code index

The symbols of scx and how they refer to each other, from rust-analyzer: every function, type, trait, constant and macro outside the tests, with its file, lines and signature. **Ask it before you open a file**: who calls this, what does it call, where does it stand. Then read only the lines you need. It holds no source text.

```powershell
python $CLI crates                           # every crate: files, lines, symbols, functions
python $CLI files scx-num                    # the files of a crate
python $CLI outline vector3d.rs              # every symbol of a file, in place of reading the file
python $CLI symbols clo end                  # by the beginnings of words: closed_ends, closing_end
python $CLI symbols vector3d point3          # also of the crate, the modules and the type it stands in
python $CLI symbols scx-num                  # the symbols of a crate, the most used first
python $CLI symbols scx-mass::breaks::closed_ends        # a pasted id, or a part of one
python $CLI symbols knot --kind struct,trait --crate scx-nurbs
python $CLI callers breaks::closed_ends      # what refers to it, one step
python $CLI callees breaks::closed_ends      # what it refers to
python $CLI tree breaks::closed_ends --up 3 --down 1     # callers above it, callees below it
python $CLI tree scx-num::vector3d::Point3 --kinds uses,implements
python $CLI callees breaks::closed_ends --no-external    # without the standard library and other crates
python $CLI similar rank::size_of            # the symbols that are like it
python $CLI similar --crate scx-num --across # pairs of similar symbols, here across two crates
python $CLI symbols --sort cognitive --crate scx-num     # its functions that are hardest to follow
python $CLI indexes                          # the commits whose index is loaded
python $CLI code-diff                        # what changed between the newest two, for each crate
```

A symbol is named by its id (`scx-mass::breaks::closed_ends`), or by its name or the end of its id if that fits only one. If it fits several, the command prints them and exits with 1: take an id from that list.

**From the crate to the lines.** If you know no name yet: `crates`, then `files <crate>`, then `outline <file>`, then read the lines you need. An outline names every symbol of the file with its lines and signature and is never cut. What belongs to a type or an impl is set in under its name (`outline crates/scx-base/src/error.rs`, shortened):

```
Index of 73563c1eec, 23 minutes old: crates/scx-base/src/error.rs  166 lines  12 symbols
1-166  mod  error  pub mod error
11-26  enum  ErrorKind  pub enum ErrorKind
ErrorKind
  15-16  variant  Refused
  29-39  fn  name  pub const fn name(self) -> &'static str
<ErrorKind as Display>
  43-45  fn  fmt  fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result
48-80  fn  chain  pub fn chain<'a>(e: &'a dyn std::error::Error + 'static) -> impl fmt::Display + 'a
```

The file is its path or the end of it, in whole names (`vector3d.rs`, `sweep/ends.rs`). If several files fit, the command prints them and exits with 1.

**How `symbols` searches.** A part of the question with `::` or `-` in it is looked for as it is written, at the start of an id or right after a `::` (`scx-num`, `vector3d::Point3`). Any other part is split into words, and each must begin a word of the id: crate, modules, type or name. A symbol must fit all parts, and both kinds go together (`scx-num point3`). The symbol with exactly that id comes first, then exactly that name, then those with all the words in the name itself. Put an id with `<` or `'` in it into double quotes.

How to read a tree (`tree breaks::closed_ends --up 2 --down 1 --no-external`, shortened):

```
Index of 73563c1eec, 23 minutes old. callers: 10 shown, 8 more; callees: 9 shown, 39 more
    calls x3 at 4494  scx-mass::enclose::Passed::over  crates/scx-mass/src/enclose.rs:4467-4517  fn over<E>(…)
    calls at 4195  scx-mass::enclose::Slits::at  crates/scx-mass/src/enclose.rs:4189-4201  fn at(&self, …) -> f64  (+2 more: depth)
  calls at 511  scx-mass::breaks::untold  crates/scx-mass/src/breaks.rs:508-512  pub(crate) fn untold(…) -> bool
fn scx-mass::breaks::closed_ends  crates/scx-mass/src/breaks.rs:656-665  fn closed_ends(s: &Surface, dir: Dir) -> Option<(f64, [f64; {const}])>
  calls at 661  scx-mass::patch::copies  crates/scx-mass/src/patch.rs:32-54  pub(crate) fn copies(…) -> ParamDomain  (+9 more: depth)
  uses at 658  scx-mass::breaks::Dir  crates/scx-mass/src/breaks.rs:23-28  pub(crate) enum Dir
```

- The line without a relation in front is the symbol you asked for. Its callers stand above it, its callees below. Each step further in is one step further from it, and above it the callers of a symbol stand above that symbol: `Passed::over` calls `untold`, which calls `closed_ends`.
- `at 511` is the first line where the one refers to the other, in the file of the symbol that refers. `x3`: it does so three times.
- `calls` leads to a function, `uses` to anything else (a field counts as its struct), `implements` from a type to its trait. Above the symbol, the line's symbol does it to the one it stands under; below, the other way.
- **Trait methods.** A call through a trait may run any method that implements it. So below a trait's method stand its implementations (`implemented_by`), and above such a method stands the trait's method (`implementation_of`), with its callers further up.
- `[std]`, `[crate]` and `[generated]` in place of the file mark a symbol from outside: the standard library, another crate, or code that a derive or macro wrote in a crate of scx. It is shown and never followed. `--no-external` leaves all three out.
- `(+9 more: why)` says that symbols are missing there, and which rule left them out:

| Why | Meaning | To see them |
|---|---|---|
| `depth` | the tree ends here | `--up`, `--down` (10 at most), or ask for that symbol |
| `limit` | more than `--limit` for one symbol; those of scx come first, then outside ones, each the most used first | `--limit` (400 at most) |
| `hub` | more than 200 relations, so it is not followed | ask for that symbol itself |
| `external` | an outside symbol | ask for that symbol itself |
| `size` | a side holds 400 symbols at most | a smaller depth, or ask for that symbol |

**Similar symbols.** `(2 similar, up to 0.89)` at the end of a line says that two other symbols are much like this one, the nearest with a score of 0.89. Look at them with `similar <symbol>` **before you fix a bug in it** (the copy may have the same bug, or already have the fix) and before you write a helper that may be there already. `tree` shows them below the callees (`--no-similar` leaves them out), `symbols --similar --crate scx-num` lists the symbols that have any. `similar scx-sketch::rank::size_of`:

```
Index of 73563c1eec, 23 minutes old: 1 similar to fn scx-sketch::rank::size_of  crates/scx-sketch/src/rank.rs:580-594
(how alike from 0 to 1 and by which scan, size of what was compared, share of equal text)
0.89 semantic, 0.71 token  14 lines  83% equal text  fn  scx-sketch::solve::Lm<'_>::size  crates/scx-sketch/src/solve.rs:760-778
```

`semantic` is how alike a model finds the two, `token` the share of the smaller one's lines that a run of equal tokens covers. Much equal text is a copy; a high score with little equal text is two functions that do alike things in different words. Without a symbol, `similar` lists the pairs, the most alike first (`--crate`, `--kind semantic|token`, `--across`, `--min 0.9`, `--limit`). Read both before you merge them: a small difference may be there on purpose, or be the bug.

**Scores of functions.** `[cognitive 34, cyclomatic 12, ploc 88, mi 14.2]` at the end of a line of `symbols` or `outline`: how hard the function is to follow (branches, more for nested ones; 25 and above is hard), the number of ways through it, its lines with code, and the maintainability index (lower is worse, it can be below 0). `--sort cognitive|cyclomatic|ploc|mi` lists the worst first. An index need not have scores: if it has none, `--sort` says how to load them. A high score says where to look with care. It is not a bug by itself.

**Several commits.** The index of the newest few commits is kept, and the newest answers. `--commit <sha>` (4 characters or more) on any of these commands asks another one. `--since <sha>` on `crates`, `files`, `outline`, `symbols` and `tree` marks what is `added` or `changed` compared with that commit; the outline also names what is gone.

```powershell
python $CLI code-diff --from 73563c1e --crate scx-sketch    # which symbols, with the old signature if it changed
python $CLI code-diff --change changed --kind trait
python $CLI code-diff --symbol rank::size_of                # callers and callees that came and went
python $CLI outline rank.rs --since 73563c1e
python $CLI drop-index 73563c1e                             # removes the index of a commit
```

`code-index\run_index.ps1 -Commit <rev>` makes the index of another commit in a folder of its own, and `index-code --dir code-index-<sha10>` loads it. An old commit has similar symbols only if the scan was run on it. Without `--from` and `--to`, `code-diff` compares the newest commit with the one before it that is loaded. A symbol is the same one if its id is, so a renamed or moved one is removed and added. `changed` means that its own text is another; a module never counts as changed.

What it cannot tell, so an empty list of callers is no proof that nobody calls it:

- The first line of every answer names the commit of the index and its age. The index follows `repo\` only if it was synced with `sync_main.ps1 -Index`: after any other sync, lines may have moved.
- Tests are not in it: a function that only tests call has no callers here.
- A call through a function pointer or a closure is recorded where the function is named, not where it is finally called. Code under another feature set than the default one on Linux is missing.
- A method of an impl of a trait from outside scx (`Display::fmt`, `From::from`) is not tied to that trait, so `x.to_string()` does not lead to `X`'s `fmt`.
- In a signature an array length reads `{const}`; that is how rust-analyzer writes it.

All these commands have `--json`. The same tree as a picture: `http://127.0.0.1:8090/app/code`.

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
