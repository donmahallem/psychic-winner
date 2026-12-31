# Draft: the section "The code index" for `AGENT_GUIDE.md`

It goes into `AGENT_GUIDE.md` after "The map" on the day the live tracker answers these commands
(schema 7). Until then the guide must not name them: other sessions read it.

---- for AGENT_GUIDE.md ----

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

**Similar symbols.** `(2 similar)` at the end of a line says that two other symbols are much like this one. Look at them with `similar <symbol>` **before you fix a bug in it** (the copy may have the same bug, or already have the fix) and before you write a helper that may be there already. `tree` shows them below the callees (`--no-similar` leaves them out), `symbols --similar --crate scx-num` lists the symbols that have any. `similar scx-sketch::rank::size_of`:

```
Index of 73563c1eec, 23 minutes old: 1 similar to fn scx-sketch::rank::size_of  crates/scx-sketch/src/rank.rs:580-594
(how alike from 0 to 1 and by which scan, size of what was compared, share of equal text)
0.89 semantic, 0.71 token  14 lines  83% equal text  fn  scx-sketch::solve::Lm<'_>::size  crates/scx-sketch/src/solve.rs:760-778
```

`semantic` is how alike a model finds the two, `token` the share of the smaller one's lines that a run of equal tokens covers. Much equal text is a copy; a high score with little equal text is two functions that do alike things in different words. Without a symbol, `similar` lists the pairs, the most alike first (`--crate`, `--kind semantic|token`, `--across`, `--min 0.9`, `--limit`). Read both before you merge them: a small difference may be there on purpose, or be the bug.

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

- The first line of every answer names the commit of the index and its age. The index does not follow `repo\` by itself: after a sync, lines may have moved.
- Tests are not in it: a function that only tests call has no callers here.
- A call through a function pointer or a closure is recorded where the function is named, not where it is finally called. Code under another feature set than the default one on Linux is missing.
- A method of an impl of a trait from outside scx (`Display::fmt`, `From::from`) is not tied to that trait, so `x.to_string()` does not lead to `X`'s `fmt`.
- In a signature an array length reads `{const}`; that is how rust-analyzer writes it.

All these commands have `--json`. The same tree as a picture: `http://127.0.0.1:8090/app/code`.
