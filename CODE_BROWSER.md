# Code index and browser for the tracker: improved docket

Status: 2026-12-31, third version. Sections 1 and 2 are the reasoning; sections 3 to 7 are what is built. It reworks the "Rust monorepo code-graph and triage index" docket; the last section compares the two point by point.

## 1. What it is for

1. **An agent reads less.** It asks for symbols and relations and gets ids, lines and signatures. It opens the text of one function only when it has decided to, and never a whole file to find its way.
2. **An agent walks call trees fast.** Callers, callees and a whole tree to a set depth come in one answer.
3. **What is known sits on the code.** Findings, leads and open pull requests hang on the symbol they are about.
4. **People get a Code page** in the web app on the same data.

Not a goal: graphs below the level of a function, an MCP server (the CLI and the HTTP API stay the way in).

## 2. What was measured

| Question | Result | What follows |
|---|---|---|
| What does reading cost? | a file has 19,463 characters in the median, 37,183 on average, the largest tenth from 75,497. An outline with one signature line per function is 3.2% of the file. One function is 930 characters on average, 2.5% of a file | outline first, then one function: about 6% of one read of the file, and nothing on the second visit |
| Can call edges be had by name, without a compiler? | no. Of the call sites in a sample of 244 files, a scan by name decides 35% and cannot decide 65%. 923 functions are called `new`, 858 `of`, 680 `fmt` | the proposal is right to build on rust-analyzer. A syntax-only call graph would mislead |
| How unique are names? | a free function's name is unique in the workspace for 42%, a method's for 19%, `Type::name` for 91% of methods | ids must be full paths, with the trait where there is one |
| The clone `repo\` | one commit (depth 1); the tracker image has no git | no ancestor search, no `git diff` between commits |
| Size | 7,197 Rust files, 4.62 million lines, about 158,000 functions, about 58,000 of them outside tests | millions of reference rows for one commit; several snapshots are out of reach |
| What rust-analyzer writes (read on its master branch today) | occurrences only, no call edges; a body range for definitions; no relationships at all; the crate version in every symbol; one name for methods of two inherent impl blocks | calls and "implements" must be derived; the proposal's F1.4 reads an empty field |
| What is installed | the image `scx-cargo-crap` holds Rust 1.100.0 and runs offline with a volume of scx's packages. rust-analyzer is in no image and not on the host | the references need one component, not a new toolchain |
| How findings point at code | of 968 references: 605 lie inside one function, 96 overlap one, 140 cover several, 57 lie outside every function, 16 have no scanner report, 54 name a file only | 62% place cleanly today; the rest must stay visible, see section 9 |
| Hand-written symbol against function found by lines | on fresh files 46 of 55 agree | where they differ, the hand-written one wins and the reference is flagged |
| Leads | 11,022, of which 10,769 are dismissed and 64 new. cargo-crap leads carry a symbol and a line. Of 258 dismissed ones read, 204 say "passed on from the list, code not read" | a dismissed lead is not "ruled out" unless its reason says the code was read |
| The scanner's reports | from 2026-12-29; 174 newer files have none. Its impl blocks carry the type only, not the trait | the scanner runs after each sync; the trait is read from the header line |
| The tracker's graph | built whole and kept in memory; the map shows 317 nodes | symbols never enter that graph as a whole |
| The tracker's tests and backup | tests run on SQLite; the backup dumps every table | portable SQL only; derived tables stay out of the backup |

## 3. The design as decided

Decided by the user on 2026-12-31: relations come from rust-analyzer; tests are left out; the page
shows symbols and relations only, no source text for now; symbols get a view of their own and never
enter the 3D map; that view is a two-sided tree in 2D, callers to one side and callees to the other,
to a depth one chooses; symbols of the standard library and of outside crates are shown but not
followed.

There are three parts, each with one job:

| Part | Where | Job |
|---|---|---|
| The tool | `..\code-index\` (a Docker tool like `cargo-crap`) | runs rust-analyzer over `repo\` offline, takes symbols and relations from its index, writes four files into `..\target\code-index\` |
| The index in the tracker | schema 7, `app/code.py` | reads the four files (`/reports/code-index`), keeps the index of the newest few commits, answers questions about them |
| The view | CLI commands, and the page `/app/code` | the two-sided tree |

One index, of the commit `repo\` is on. A new one is loaded beside the old one and takes its place
in one transaction; a load that fails leaves the old one in place. The index is derived data: it is
not in the backup and one command rebuilds it.

## 4. The tool

`..\code-index\run_index.ps1` starts one container without network. The clone, the scripts and
the package volume are mounted read only. Its README has the usage and the measured figures.

- **Tests are kept out in three steps.**
  1. rust-analyzer reads a copy of the clone that has no `tests`, `benches` and `examples` folders
     beside a `Cargo.toml` and no `[[test]]`, `[[bench]]`, `[[example]]` tables. It loads every
     target cargo names and has no option to leave these out (`cargo.allTargets` and
     `files.exclude` were tried and change nothing for its index command), so they must not be
     there.
  2. `cfg(test)` is not set (`rust-analyzer.json`), which removes every `#[cfg(test)]` module and
     every `#[test]` function inside `src`.
  3. Files of the test crates that `strip_tests.py` names are dropped by the extraction.

  The extraction checks the result from the clone's own text: `meta.json` counts the definitions
  that stand under `#[test]` or `#[cfg(test)]`, and that count must be 0 (it is). A second check
  compares with the test-free mirror `crates\`: definitions on a line the mirror has blank, and
  files the mirror does not have. It is not 0 (81 definitions, 1 file), and every one of them is
  live code: the mirror blanked some by mistake then, see section 9.
- **A relation is derived**, since SCIP knows only occurrences: a reference belongs to the innermost
  definition whose range contains it. To a function it is `calls`, to anything else `uses`.
  `implements` leads from a method of a trait impl to the trait's method, and from the type to the
  trait.
- **Fields** are no symbols of their own: a field read counts as a use of its struct or variant.
  Enum variants are symbols.
- **No relation** comes from a reference to a module (the front part of a path), to an attribute
  or derive, to a parameter or local, or from a reference outside every definition (imports,
  `impl` headers). `meta.json` counts each of these.
- **Symbols without a file** are kept with `external: true` and have no relations of their own.
  `origin` says why there is no file: `std`, a registry `crate`, or `generated` (a derive or a
  macro of scx wrote it, such as `<FaceId as PartialEq<Self>>::eq`). rust-analyzer describes none
  of them, so they have a name and a kind read from how the symbol is written, and no signature.

## 5. The four files

(Two more, for similar symbols, are described in section 6.)

`meta.json`: `format` (1), `commit`, `built_at`, `index` (tool, seconds, peak memory, what was
hidden), `counts`, `checks`. `counts.symbols` are the symbols of scx with a file,
`counts.external_symbols` the others; `symbols.jsonl` has a line for each of both.

`files.jsonl`, one object per line, its line number from 0 is the file's number:

```json
{"path":"crates/scx-a/src/lib.rs","crate":"scx-a","blob":"<git blob id, 40 hex>","lines":23}
```

`symbols.jsonl`, one object per line; `n` is the symbol's number and equals its line number from 0:

```json
{"n":8,"id":"scx-a::scx_a::<Thing as Shape>::area","kind":"fn","name":"area","crate":"scx-a","owner":"<Thing as Shape>","origin":"scx","file":0,"line":21,"start":21,"end":21,"hash":"8f0e2c…16 hex","in":0,"out":1,"sig":"fn area(&self) -> f64"}
{"n":9,"id":"alloc::vec::Vec::push","kind":"fn","name":"push","crate":"alloc","owner":"Vec","origin":"std","external":true,"in":1}
```

- `kind` is one of `fn`, `struct`, `enum`, `union`, `trait`, `type`, `const`, `static`, `mod`,
  `macro`, `variant`, `other`.
- `owner` is the type, trait or impl the symbol stands in, as text (`Thing`, `<Thing as Shape>`);
  left out for what stands in a module.
- `origin` is `scx`, `generated`, `std` or `crate`. `external` is true for all but `scx`.
- `file` is a file's number; `line` is where the name stands, `start` to `end` the whole definition,
  all counted from 1. An external symbol has none of the four and no `hash`.
- `in` and `out` are how many symbols refer to it and to how many it refers, by `calls` and `uses`
  (not `implements`); left out when 0.
- `sig`, `doc` are left out when empty. `id` is unique in the file; two definitions that would get
  one id are told apart by `#2`, `#3` at its end.

`edges.jsonl`, one array per line: `[from n, to n, kind, how often, first line]` with kind `calls`,
`uses` or `implements`. A pair of symbols has at most one line per kind.

## 6. The index in the tracker (schema 7, additive only)

Tables, all derived and all left out of the backup: `code_index` (one row per load), `code_files`,
`code_symbols`, `code_edges`, `code_similar` (pairs of similar symbols, see below). Rows carry the
id of their index, and a symbol is known by its `n` within it. The search does not ask the
database: the tracker keeps id, name, kind, crate and the words of every symbol in memory (read
after each load and when it starts), because a word like `scx` stands in nearly every id.
A new index is loaded beside the current one and takes its place in one transaction; a load that
fails leaves the current one in place.

| Address | Answer |
|---|---|
| `POST /api/code/index` `{"dir": "code-index"}` | starts loading the folder under `REPORTS_DIR`; 202 with the load in the form of `loading` below. 409 if a load runs, 404 if files are missing, 422 if the folder lies outside the reports or the files do not fit each other |
| `GET /api/code/index` | `{"current": {"id", "commit", "built_at", "loaded_at", "tool", "counts": {"files", "symbols", "external_symbols", "edges"}} \| null, "loading": {"id", "commit", "started_at", "read": {"files", "symbols", "edges"}, "of": {…}} \| null, "failed": {"id", "commit", "started_at", "ended_at", "error"} \| null}`. `failed` is the last load that failed, if it is newer than `current` |
| `GET /api/code/symbols?q=&kind=&crate=&external=&origin=&limit=&offset=` | a plain array of symbols and the header `X-Total-Count`, as the other lists; `X-Code-Commit` and `X-Code-Built-At` say which index answered. An exact name comes first, then symbols with a file before those without, then the most referred to |
| `GET /api/code/symbol?id=` | one symbol, with `index` and `relations: {"in": {"calls", "uses", "implements"}, "out": {…}}` |
| `GET /api/code/tree?id=&up=2&down=2&kinds=calls,uses,implements&limit=25&hub=200&external=1` | the two-sided tree |

A symbol in an answer has `n`, `id`, `kind`, `name`, `crate`, `owner` (left out when empty),
`origin`, `external`, `path`, `line`, `start`, `end`, `sig`, `doc`, `in`, `out`.

**Search**: every word of the question must be the beginning of a word (`floor prof` finds
`floor_profile` and `FloorProfile`); "Browsing" below says of what, and in which order.

**`id`** takes a full id, a symbol's `n`, or a name or the end of a path (`closed_ends`,
`breaks::closed_ends`).

**Errors**: `detail` is a string, as everywhere in this API. No index loaded: 404 that names
`python cli.py index-code`. No such symbol: 404. A name that fits several: 409 with
`{"detail": {"message": "…", "candidates": [symbol, …]}}`, at most 20, in search order.

The tree answer:

```json
{
  "index": {"commit": "73563c1e…", "built_at": "2026-12-31T17:20:00Z"},
  "root": {"n": 12, "id": "…", "kind": "fn", "…": "the fields of a symbol"},
  "cut":  {"up": {"more": 0, "why": ""}, "down": {"more": 14, "why": "limit"}},
  "up":   [{"…the fields of a symbol…": "", "depth": 1, "parent": 12, "via": "calls", "times": 2, "at": 233,
            "more": 0, "why": ""}],
  "down": [{"…": "", "depth": 1, "parent": 12, "via": "calls", "times": 1, "at": 215, "more": 14, "why": "hub"}]
}
```

- `up` are the symbols that refer to the root, then those that refer to them; `down` the other way.
  `depth` counts from the root, `parent` is the `n` of the node one step nearer the root, `times`
  and `at` describe that one relation (`at` is the line in the referring symbol's file).
- Each side is a tree: a symbol stands once on a side, at its smallest depth, under the first parent
  that reached it. Under one parent, symbols with a file come before those without, and within
  each the relation that occurs most often comes first. A symbol's call of itself is not shown.
- `via` has five words, each with one meaning:
  - `calls`, `uses`, `implements`: the relation runs with the tree. On the `up` side the node does
    it to its parent, on the `down` side the parent does it to the node.
  - `implemented_by`, only `down` and only between functions: the parent is a trait's method, the
    node a method that implements it. A call of the trait's method may end there.
  - `implementation_of`, only `up` and only between functions: the parent implements the node,
    which is the trait's method; that method's callers follow under it.
  Between two functions `implements` is never walked in its own direction. Between types it is
  walked in its own direction only. All three are on when `implements` is among `kinds`.
- `more` is how many further symbols on that side of a node are not in the answer, and `why`
  says which rule cut them: `depth`, `limit` (more than `limit` per node), `hub` (more than `hub`
  relations on that side, so it is not followed; `more` is then all of them), `external` (never
  followed), `size` (the side reached 400 nodes). `why` is empty when `more` is 0. `cut` says the
  same for the root, which is always followed.
- `external=0` leaves symbols without a file out before `limit` is applied and out of every `more`.

### Browsing: crates, files, outline (added 2026-12-31)

The first version could only be entered through a word of a symbol's name: `scx-num` found
nothing, a pasted id found nothing, and there was no list of crates. Three additions.

**The search understands the whole id.** `q` is split at white space into parts:

- A part that contains `::` or `-` is matched as it is written, without regard to case, against
  the id, at the start of the id or right after a `::`: `scx-num` finds the symbols of that crate,
  `scx-num::vector3d`, `vector3d::Point3` and the full id find what they say.
- Every other part is split into words as before, and each word has to be the beginning of a word
  of the **id** (crate, modules, owner, name), not of the name only: `vector3d point3`,
  `num point3`.
- Order: the id is exactly `q`; the name is exactly `q`; all words are found in the name alone
  (what the search did before); symbols with a file before those without; the most referred to.
- `scx-num point3` mixes both. Nothing else about `symbols` changes.

| Address | Answer |
|---|---|
| `GET /api/code/crates` | a plain array, by name: `{"crate", "files", "lines", "symbols", "kinds": {"fn": 1890, "struct": 120, …}}` for every crate that has files. With `external=1` the crates without files follow (`origin` `std`, `crate`), with `"files": 0`, `"origin"` and their count of symbols. `X-Total-Count` and the two index headers as for `symbols` |
| `GET /api/code/files?crate=&limit=&offset=` | a plain array, by path: `{"path", "crate", "lines", "symbols"}`. `crate` takes several with commas; without it all files, in pages (`limit` 500 at most) |
| `GET /api/code/outline?file=` | `{"index": {…}, "file": {"path", "crate", "lines", "symbols"}, "symbols": [symbol, …]}`: every symbol of the file in the order of the file (`start`, then `n`), with the fields of a symbol (`owner`, `sig`, `doc`, `start`, `end`, `in`, `out`). Never cut: the largest file has 1,248 symbols. `file` is the path, or the end of it if that fits one file only (`vector3d.rs`, `sweep/ends.rs`); 404 if none fits, 409 with `{"detail": {"message", "candidates": [file, …]}}` (at most 20) if several do |

CLI: `crates`, `files <crate>`, `outline <file>`. The outline prints one line for each symbol,
`start-end  kind  name  signature`, and sets what belongs to a type or an impl in under a line
that names the owner. It is what an agent reads in place of the file.

The page: without a symbol in the middle, `/app/code` is the browser. `?crate=` shows a crate
(its files, and its most referred to symbols), `?file=` the outline of a file, and a click on a
symbol puts it in the middle (`?at=`). The search field offers crates beside symbols. In the
tree's fact panel the crate and the file lead back into the browser.

CLI, with `--json` as everywhere: `index-code [--dir] [--no-wait]`, `symbols <words> [--kind]
[--crate] [--limit]`, `tree <symbol> [--up N] [--down N] [--kinds …] [--limit N] [--no-external]`,
`callers <symbol>`, `callees <symbol>`. No source text in any answer.

### Scores of functions (added 2027-01-01)

An index can have the scores that rust-code-analysis gives to functions. It need not: without them
everything else is as before, and no answer has the field. `code-index\metrics.py` finds the symbol
that each function of the reports is (same name, same last line, begins within the symbol), and
writes two more files into the index's folder:

- `metrics.jsonl`, one array per line: `[n, cognitive, cyclomatic, ploc, mi]`. `n` is a symbol with
  a file and has at most one line. The first three are whole numbers from 0 on. `ploc` counts the
  lines with code. `mi` is the maintainability index as first defined: lower is worse, and it can be
  below 0. Each is that of the function with its closures.
- `metrics.json`: `{"format": 1, "commit", "built_at", "made_at", "tool", "counts": {"symbols",
  "functions", …}, "files": {…}}`. `built_at` is that of the extraction whose `n` the lines use.

The reports name no commit. So the tool writes nothing if the index lacks more than 2% of their
functions. Of 64,922 functions in reports of the same commit it lacked 2, and the index of a commit
of the day before lacked 35%. Of the index's 65,660 functions 64,920 have scores; the others are
methods of traits without a body, functions written by a macro, and crates that the scan leaves out.

In the tracker: table `code_metrics` (index, symbol, the four), and `metrics_json` and `metrics_note`
at the index, all from migration 8. It is derived, left out of the backup, and removed with its index.

| Address | Answer |
|---|---|
| `POST /api/code/index` | also reads these two files if they are in the folder. If something is wrong with them the index is loaded without, and `current.metrics_note` says why |
| `POST /api/code/metrics` `{"dir": "code-index"}` | reads them into the index whose `built_at` they name (or the one given by `commit=`), in the place of those it has; answers `current.metrics`. Errors as for `POST /api/code/similar` |
| `GET /api/code/index` | `current` and each of `indexes` have `"metrics": {"symbols", "functions", "tool", "made_at", "loaded_at"} \| null`, `current` also `"metrics_note": ""` |
| every answer with symbols | a function with scores has `"metrics": {"cognitive", "cyclomatic", "ploc", "mi"}`; any other symbol lacks the field |
| `GET /api/code/symbols?sort=cognitive` | only symbols with scores, the worst first: the highest, and for `sort=mi` the lowest. Also `cyclomatic` and `ploc`. With the other filters, and without words too |

CLI: `index-metrics [--dir] [--commit]` (after `code-index\run_scores.ps1`), `symbols --sort cognitive`.
`symbols` and `outline` end the line of a function with its scores. On the page they stand in the
outline of a file, in the facts of a symbol, and in "Most complex functions" of a crate.

### Similar symbols (added 2026-12-31)

Relations say what a function calls. They do not say that another function does nearly the same,
which is what one wants to know before fixing a bug in one of two copies. The duplicate scanner
(`jscpd\`, token runs and embeddings) knows that, but as line ranges of files. `code-index\similar.py`
turns its reports into pairs of symbols of one extraction. Only pairs above a threshold are kept,
so most symbols have none: of 103,475 symbols 2,980 have a similar one (2,973 pairs, a symbol has
9 at most, 1,445 pairs lie across two crates).

Two more files in the index's folder, written after the four others and void when those are
written anew:

- `similar.jsonl`, one array per line: `[a, b, kind, score, lines, same]`. `a` < `b` are the `n`
  of two symbols that have a file. `kind` is `semantic` or `token`, and a pair has at most one
  line per kind. `score` is 0 to 1: for `semantic` how alike the scanner's model finds the two
  (kept from 0.8), for `token` the share of the smaller symbol's lines that a run of equal tokens
  covers (kept from 0.5). `lines` is the size of what was compared. `same` is 0 to 1, the share
  of the shorter one's text that the other has too, counted in runs of three tokens: it tells a
  copy (0.9) from two functions that only do alike things (0.1).
- `similar.json`: `{"format": 1, "commit", "built_at", "made_at", "thresholds": {"semantic": 0.8,
  "token": 0.5}, "reports": [{"kind", "path", "detected_at", …what was left out and why…}],
  "counts": {"pairs", "pairs_by_kind", "symbols_with_a_similar_one", …}}`. `built_at` is that of
  the extraction whose `n` the pairs use; pairs of another extraction mean nothing.

In the tracker: table `code_similar` (index, the two symbols, kind, score, lines, same), part of
migration 7, derived and left out of the backup like the other code tables, and removed with its
index. The index remembers `thresholds`, `reports` (kind and `detected_at`), `made_at` and when
the pairs were loaded.

| Address | Answer |
|---|---|
| `POST /api/code/index` | as before, and it reads the two files with the index if they are in the folder and their `built_at` is the index's. If they belong to another extraction they are not read, and `current.similar_note` says so |
| `POST /api/code/similar` `{"dir": "code-index"}` | reads the two files into the index whose `built_at` they name (or the one given by `commit=`) and replaces its pairs; answers `current.similar`. For a new scan of duplicates without a new index. 404 without an index or without the files, 409 if their `built_at` is not the current index's (the message names both and `code-index\run_index.ps1`) or while an index loads, 422 if the folder lies outside the reports or a line does not fit (no such symbol, a symbol without a file, a score outside 0 to 1) |
| `GET /api/code/index` | `current` gains `"similar": {"pairs", "symbols", "by_kind": {"semantic", "token"}, "thresholds", "reports": [{"kind", "detected_at"}], "made_at", "loaded_at"} \| null` and `"similar_note": "" ` |
| `GET /api/code/similar?id=` | `{"index": {…}, "symbol": symbol, "similar": [{…the fields of a symbol…, "score", "by": {"semantic": 0.93, "token": 0.75}, "lines", "same"}]}`: the symbols similar to one, the most alike first (`score` is the highest in `by`, then `same`). `lines` and `same` are those of the kind with the highest score. `id` as for the tree. At most 100 |
| `GET /api/code/similar?crate=&kind=&across=&min=&min_same=&sort=&limit=&offset=` (no `id`) | the pairs, a plain array in pages with `X-Total-Count` and the index headers: `{"a": symbol, "b": symbol, "score", "by", "lines", "same"}`. `crate`: one of the two is in it (several with commas). `kind`: pairs that have that kind. `across=1` two crates, `across=0` one. `min` and `min_same` are lower bounds of `score` and `same`. `sort` is `score` (default), `same` or `lines`, highest first. `limit` 50, at most 200 |
| `GET /api/code/symbols?similar=1` | only symbols that have a similar one |
| `GET /api/code/tree?…&similar=1` | the answer gains `"similar": […]` for the root, in the form of `GET /api/code/similar?id=`, at most 25, and `cut.similar: {"more", "why"}` (`limit` or empty). They are beside the tree, not on a side, and are not followed. `similar=0` leaves the list out; 1 is the default |

Every symbol in every answer has `similar`, the number of symbols similar to it (0 for most), as
it has `in` and `out`. That is how a node of the tree or a row of an outline shows that there is
something to look at. A symbol that has any also has `similar_score`, the score of the nearest of
them (0 to 1, by whichever scan). The outline, the search and the facts of a symbol show it as
"2 similar, up to 89%", the CLI as `(2 similar, up to 0.89)`.

CLI: `index-similar [--dir]` (after `code-index\run_similar.ps1`), `similar <symbol>` (one line
for each: score, by what, lines, equal text, kind, id, place), `similar` without a symbol with
`--crate`, `--kind`, `--across`, `--min`, `--limit` (the pairs), `symbols --similar`. `tree` prints
the root's similar symbols after its two sides (`--no-similar` leaves them out), and `index-code`
says how many pairs it read.

The page: in the picture the similar symbols of the middle one stand as a third group below it,
joined to it by a line of another kind and with how alike they are; they can be chosen and put in
the middle like any other node, which is how one walks from a function to its copy and on to the
copy's callers. A node on a side that has similar symbols carries a mark. The list has the same
third group, the fact panel names how alike and by what, an outline marks its rows and can be
narrowed to those, and a crate lists its pairs.

What it does not know: the semantic scan compares functions as wholes and only within one
language, so a part of a long function that is a copy shows up through `token` only; pairs of two
very long functions with little equal text are left out (348), since the model reads only the
beginning of a long function; and the scan reads the test-free mirror, so what the mirror blanks
by mistake (section 9) cannot be found similar.

### Several commits, and what changed between two (added 2026-12-31)

Until now a new index took the place of the one before. Now the tracker keeps the indexes of
several commits, every question can name the commit it wants, and two of them can be compared.

**Keeping.** One index per commit: loading a commit that is loaded already replaces that one
(in one transaction, as before). The newest `CODE_INDEX_KEEP` commits stay (environment, default
4); when a load makes them more, the oldest goes. "Newest" is by the commit's date
(`meta.json`: `commit_date`, and `commit_subject` for people), then by `built_at`. The
**default** index, which answers when no commit is named, is the newest, not the one loaded
last: loading an old commit to compare with does not move the page back.

**Choosing.** Every read address of `/api/code/` takes `commit=`: a sha, the beginning of one
(4 characters or more) or `latest`. 404 names the commits there are; a beginning that fits two
is 409. The headers and `index` in the answers say which one answered, as before.

| Address | Answer |
|---|---|
| `GET /api/code/index` | `current` is the default index, as before; new: `"indexes": [{"id", "commit", "commit_date", "commit_subject", "built_at", "loaded_at", "counts", "similar", "default": true}]`, the newest first |
| `DELETE /api/code/index?commit=` | removes that index; 409 while it loads |
| `GET /api/code/diff?from=&to=` | `{"from": index, "to": index, "counts": {"added", "removed", "changed"}, "crates": [{"crate", "added", "removed", "changed"}], "files": […the same per file, only with `crate=`…]}`. `to` is `latest` if left out, `from` the commit before `to`. 404 with one index only |
| `GET /api/code/diff/symbols?from=&to=&crate=&file=&change=&kind=&limit=&offset=` | a plain array in pages with `X-Total-Count`: `{"change": "added" \| "removed" \| "changed", …the fields of the symbol in `to`, or in `from` if it was removed…, "sig_was": "…" only if the signature differs, "lines_was": [start, end] only if changed}`, by file and line |
| `GET /api/code/diff/symbol?id=&from=&to=` | one symbol across the two: `{"from": symbol \| null, "to": symbol \| null, "change", "callers": {"added": [symbol], "removed": [symbol]}, "callees": {…}}`, by `calls` and `uses`, 100 each at most, with `"more": {"added", "removed"}` inside each |
| `since=` on `tree`, `outline`, `symbols`, `crates`, `files` | each symbol gains `"change"`: `added`, `changed` or empty, compared with that commit; a crate and a file gain `"changes": {"added", "removed", "changed"}`; the outline gains `"removed": [symbol of the other commit]` |

A symbol is the same in two commits if its `id` is the same. It is `changed` if the hash of its
text differs; a module is never `changed` (its text is everything in it). A rename shows as one
removed and one added. Symbols from outside (no file) are added or removed, never changed.

Similar pairs belong to one index; an old commit has them only if the scan was run on it.

CLI: `--commit <sha>` on every code command, `--since <sha>` on `tree`, `outline`, `symbols`,
`crates`, `files`; `indexes` lists them; `code-diff [--from] [--to] [--crate] [--file]
[--change] [--kind]` (counts per crate without a crate, symbols with one);
`code-diff --symbol <symbol>` (the callers and callees that came and went);
`drop-index <commit>`.

The page: the line that names the index becomes a choice of the loaded commits (sha, date,
subject), in the address as `commit=`. A second choice, "compare with" (`since=`), marks what is
new and what changed in the picture, the list, the outline, the files and the crates, and opens
a view of the changes of a crate or a file. With one index loaded, neither shows.

The tool: `run_index.ps1 -Commit <rev>` indexes that commit of `-Repo` (a clone that has it)
without touching its working tree, and writes to `target\code-index-<sha10>\`.

## 7. The page `/app/code`

A route of its own, not the map. A search field picks a symbol. The picture is a two-sided tree in
2D drawn as SVG: the symbol in the middle, what refers to it to the left, what it refers to to the
right, each to a depth chosen by a stepper (0 to 4). A click chooses a node and shows its facts
beside the picture; a double click, or "Put in the middle" there, makes it the middle. A node
shows name, kind and what it belongs to; symbols without a file look different and end the branch;
a node that was cut says how many more there are and why. The same content can be read as a list.
No source text.

## 8. Later, not now

Placing findings and leads on symbols (`at <file:line>`), freshness per function, hints while
filing, an agent's own checkout (`--tree <folder>`), source text, a run after each sync.

## 9. Beside the index

1. **`sync_main.ps1 -Index`** runs the indexer after a sync (about 15 minutes, 13 GB of memory).
   Without the switch the index stays at the commit it was made from.
2. **The test-free mirror was blanking live code.** The cross-check of section 4 found 81 live
   definitions blank in 31 files, and fragments of tests left in 26: a `#[cfg(test)]` before a
   field took everything up to the next brace block with it, and a `;` inside `[T; N]` ended a test
   too early. `strip_tests.py` is corrected since 31 December 2026: no live definition is blank and
   no file has unpaired brackets. The code index never depended on the mirror: it reads `repo\`.

## 10. The proposal, point by point

| Proposal | Verdict |
|---|---|
| F1.1 rust-analyzer SCIP | kept as the source of relations; symbols come from syntax so they stay cheap and fresh |
| F1.2 guard against a huge index | kept |
| F1.3 integer `name_id` | replaced by readable ids; the crate version is stripped from SCIP symbols |
| F1.4 implements from `relationships` | the field is empty in rust-analyzer's output; read from the symbol text |
| F1.5 filter derive calls | kept, plus a hub rule by measured fan-in |
| F2 commit registry, partitions, retention | reduced: the newest few commits are kept, each whole, without partitions |
| F2.3 FULLTEXT | replaced by a word table |
| F3 nearest ancestor and `git diff` overlay | replaced by blob ids and text hashes; done in the CLI for an agent's checkout |
| F4.1 search, outline | kept |
| F4.2 callers, callees, path | kept, plus `tree`; traversal in Python, not `WITH RECURSIVE` |
| F4.3 join on a stable `name_id` | no such id exists today; a placing step is added and its result stored as primary data |
| F4.4 code of one symbol | kept, several symbols in one call |
| F5 output contract | kept, with readable ids, five status values, and limits said aloud |
| not in the proposal | `tree`, `at`, the Code page, hints while writing, freshness per function, the backup rule |
