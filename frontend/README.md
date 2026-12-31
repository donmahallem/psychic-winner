# The tracker's web app

Angular 22 with Angular Material 22. The tracker serves the built app itself under `/app`
(`app/main.py`, `web_app`); the build goes to `../static/app`. There is no server-side rendering
and nothing is fetched from the internet at run time: no fonts, no icon fonts, no CDN.

## Commands

Everything runs in containers, from the folder `tracker/`:

```bash
C="docker compose -f docker-compose.dev.yml"
$C up -d api                               # the development copy, http://127.0.0.1:8091/app
$C run --rm --no-deps web npm run check    # prettier, eslint, vitest, production build
$C run --rm --no-deps web npm run lint     # eslint alone
$C run --rm --no-deps web npm run test     # vitest alone
$C run --rm --no-deps web npm run build    # the build that /app serves
$C run --rm --no-deps web npm run format   # prettier --write
$C run --rm browser                        # browser checks of the build (e2e/check.cjs)
$C run --rm browser node shoot.cjs /map    # a picture of a page, in e2e/out/
```

No package is added without the owner's consent. `npx` is not used.

### In the browser

The scripts of `e2e/` drive headless Chrome against the build that the development copy
serves, on its real data. They are plain Node scripts for the Puppeteer image, not part of the
Angular project.

| Script                    | What it does                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `check.cjs` (the default) | Every page by day and by night: it loads, the console is clean, no request fails, axe finds nothing for WCAG A and AA. Each list shows the number the API gives for the same filter. The map is walked, a way is found, an unknown pull request says so. Old addresses (`/#13`) lead to the right page. No page is wider than a window of 360 to 1030 px, and axe runs at 1030 and 420 px too. `-e ONLY="part of a name"` runs a part. With `-e READ_ONLY=1 -e APP_URL=...` the same checks look at another tracker, such as the live one, and the browser refuses every request that is not a read (`guard-proof.cjs` shows that it does). |
| `write.cjs`               | The writing actions, through the pages, on findings and leads it makes itself: create, note, edit, state, relation, dismiss, and the way through the menu to reading in the markdown files (the development copy has no such folder, so nothing is read in). It refuses any host but the development copy and deletes its findings. `node --test write.cjs`                                                                                                                                                                                                                                                                                 |
| `api.cjs`                 | Read-only questions to the API on the real data, for what the SQLite tests cannot show. `node --test api.cjs`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `shoot.cjs`               | Pictures. `-e SIZE=420x900`, `-e DARK=1`, `-e TABS=8` (presses Tab first, to see the focus).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `keys.cjs`                | Walks a page with the Tab key and prints each stop with its name. `node keys.cjs /findings 40`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `bundle.cjs`              | What fills the first load, after `ng build --stats-json`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |

A page check reads a few texts of the pages (the count line of a list, the names of buttons in
`write.cjs`). When such a text changes, the check changes with it.

## How it is put together

```
src/styles/_tokens.scss   the look: colours, lettering, sizes, and why
src/styles.scss           the Material theme made from them
src/app/core/             what every page needs: the API, models of the graph, the look
                          rules (shape, state, size), paging, errors, the theme, icons
src/app/shared/           parts that pages share (see below)
src/app/features/<page>/  one folder for each page; `<page>.routes.ts` is loaded lazily, so
                          each page is a bundle of its own
e2e/                      scripts for headless Chrome: pictures and browser checks
```

The Angular rules of this project: standalone, signals, `input()`/`output()`, native control
flow, no `ngClass`, `@Service`. The map (`features/map/`) is the example to follow:

- **Logic apart from drawing.** `map-model.ts` is a plain class with a spec; the page only wires
  it to signals. Whatever can be a pure function is one, with a test beside it.
- **Reading** is done with `httpResource` (it gives `value()`, `isLoading()`, `error()`,
  `headers()`). **Writing** goes through `Api.send`, and failures are shown with `Notify.failed`.
- **The address holds the state of a page**: filters, the page number, the chosen thing. The
  router binds query parameters to `input()`s (`withComponentInputBinding`); a change goes through
  `go = injectAddress()` of `core/address.ts`: `go({ q: text || null })`. A view can then be sent
  to somebody, and the back button works: narrowing or sorting a list takes the place of the entry
  in the history, while opening something or turning a page is a step (`go(change, 'step')`).
- **From the address to the request**: `query()` of `core/paging.ts` (and `Api`, by the same rule)
  leaves out `null`, `undefined`, an empty text and an empty list. `false` is sent, because some
  switches of the tracker are on by default (`active_only` of `/api/overlaps`). For a switch that
  is better left out when it is off, write `on || null`.
- **Types of what the tracker answers** stand once, in `core/models.ts`. A page declares only what
  it alone asks for.
- **Lists are paged by the tracker**: `offset` and `limit`, the total in the header
  `X-Total-Count`. `core/paging.ts` has the helpers; use `mat-paginator` and `matSort` with them.

## Shared parts

| Part                                          | For                                                                                                        |
| --------------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| `shared/glyph.ts` `<app-glyph>`               | the mark of a node: shape is the kind, colour the state                                                    |
| `shared/state-tag.ts` `<app-state-tag>`       | a state in words, in its colour                                                                            |
| `shared/ref.ts` `<app-ref id="F119">`         | a link to a finding, or to the map at any node                                                             |
| `shared/map-link.ts` `<app-map-link id>`      | the way from a row to its node on the map, as a small icon                                                 |
| `shared/finding-line.ts` `<app-finding-line>` | a finding in one line: number, state, title, the way to the map. In a table: `[lines]="2" below`           |
| `shared/pull-link.ts` `<app-pull-link>`       | a pull request: a link to GitHub, its state in words, the way to the map                                   |
| `shared/when.ts` `<app-when [time]>`          | "3 days ago", with the exact time under the pointer                                                        |
| `shared/search-field.ts` `<app-search-field>` | a search whose text goes to the address when the typing ends                                               |
| `shared/load-state.ts` `<app-load-state>`     | the bar while something loads, or why it did not, with "Load the … again"                                  |
| `shared/command-line.ts` `<app-command-line>` | a command to run on the host, with a button that copies it; `what="id"` for another short text             |
| `shared/markdown.ts` `<app-markdown>`         | a write-up or note as text to read; `F119`, `L-5` and `#2407` in it are links                              |
| `shared/ask.ts` `Ask`                         | confirm and ask-for-text dialogs, in place of `confirm()` and `prompt()`                                   |
| `shared/jump.ts` `<app-jump>`                 | a field that finds any node, or only some kinds: `[types]="['finding']"`                                   |
| `core/look.ts`                                | `findingState`, `leadState`, `pullState` and the words for them: `findingWords`, `pullWords`, `edgePhrase` |
| `core/address.ts` `injectAddress()`           | writes the state of a page into the address                                                                |
| `core/ids.ts`                                 | `findingNumber('F119')`, `githubNumber('#2407')`: what somebody types                                      |
| `core/attention.ts` `AttentionCount`          | the number beside the tab Attention; `reload()` after a change to it                                       |
| `core/errors.ts`                              | `explain(error)`, `Notify.done`, `Notify.report` (stays until closed), `Notify.failed`                     |
| `core/icons.ts`                               | the icons, as `<mat-icon svgIcon="search" />`                                                              |

A part in `shared/` or `core/` imports nothing from `features/`: that would load a page with the
frame of the app. The frame itself (`app.ts`) loads its search (`<app-jump>`) and its menu
(`shared/tool-menu.ts`) in a `@defer`, because they bring Material's forms, overlays and dialogs.
A plain control stands in for each until the real one has taken over from it
(`shared/stand-in.ts`). It is not a `@placeholder`: Angular takes that away before the real control
is drawn, and a key pressed in between is lost. What the frame imports besides them is in the first load of every page: `Ask`, `Notify` and
tooltips do not belong there.

The page Code (`features/code/`) draws its tree itself, as SVG and without a library: `code-model.ts`
makes the tree and its words out of the tracker's answer, `layout.ts` gives every symbol its place,
`viewport.ts` says which part of the drawing is seen. `tree-picture.ts` only draws them, and
`tree-list.ts` says the same as nested lists. The shapes for the kinds of symbol are in
`core/look.ts`, beside those of the map.

Without a symbol in the middle the page is a browser, and the address says where one is:

| Address                              | Shows                                                                                 |
| ------------------------------------ | ------------------------------------------------------------------------------------- |
| `/code`                              | `crate-list.ts`: all crates with their sizes                                          |
| `/code?crate=scx-num`                | `crate-view.ts`: its files by folder, and the symbols that are referred to most       |
| `/code?file=crates/…/vector3d.rs`    | `file-outline.ts`: every symbol of the file in its order; the end of a path is enough |
| `/code?at=scx-num::vector3d::Point3` | the tree; `at` counts before `file`, and `file` before `crate`                        |

`q`, `kind`, `sort` and `dir` narrow and order what is shown. A way to another place is made with
`wayTo()` of `browse-model.ts`: it takes these and the old place out of the address and leaves the
choices for the tree in it. `code-trail.ts` says where one is and leads back. The outline is plain
HTML without a component for each row, because the largest file has 1,248 symbols.

Similar symbols come from the scan for duplicates. Those of the middle stand below it in the tree,
joined by a double line; `similar=0` leaves them out. A symbol elsewhere says how many it has: two
bars and a number in the picture, words in the lists. `alike=1` narrows an outline to them, and
`crate-pairs.ts` lists the pairs of a crate. Two numbers are shown and never mixed: how alike two
symbols are, and how much of their text is equal. Where the index has no pairs, none of it shows.

`commit=` names the commit whose code is shown (the newest without it) and `since=` the one it is
compared with. `commit-model.ts` reads them, `commit-choice.ts` is the choice in the line about the
index, and it shows only with more than one index. A component that asks the tracker takes both as
`[version]` and puts them into every question. `wayTo()` leaves them in the address. In a
comparison symbols say that they are new or changed, `changed=1` narrows an outline to those, and
`show=changes` beside `crate` or `file` opens `code-changes.ts`: the changed symbols by file, with
`change=added`, `changed` or `removed` for one kind and `page` for the page.

An old address (`/#13`, `/#attention`), as bookmarks and notes still have it, is read once, at
the start: `core/old-address.ts`.

### The frame of a page

Mixins of `_tokens.scss`, from the top of a page down. All pages have the same width, so that the
left edge and the title stay where they are from page to page.

| Mixin          | On                                                                                             |
| -------------- | ---------------------------------------------------------------------------------------------- |
| `page`         | the host. For a narrower text or form, a `max-width` on what is inside                         |
| `title-row`    | a `<header>` with the `h1` (`page-title`) and, at the right, the actions of the page           |
| `intro`        | the sentence under the title that says what the page is                                        |
| `filter-row`   | the search field, choices and switches                                                         |
| `count-line`   | how many there are, a `<p role="status">`                                                      |
| `message`      | words in place of a list: that it is empty and what would fill it                              |
| `panel`        | a group on a panel of its own                                                                  |
| `cell`         | the cells of a table                                                                           |
| `table-scroll` | around a table that can be wider than the window, with `role="region"`, a name, `tabindex="0"` |

The colours of Material tables come from `mat.table-overrides` in `styles.scss`, their height from
the density of the theme. Plain CSS is right for what Material has no token for, and only on the
page's own classes: the padding of cells, their alignment, the width of columns.

### Words that are the same everywhere

- The toggle for finished findings is "Unfinished | All findings".
- The way to the map from a row is `<app-map-link>`. In a sentence or as a button with words it
  says "Show on the map".
- "None" in a cell or a fact that is empty, in small grey text. No dash, no empty place.
- A time is `<app-when>`: "2 hours ago", with the exact time under the pointer.
- A pull request is "open", "draft", "closed", "on main" or "not synced", and an open one has its
  CI after it where it did not pass: "open, CI pending". This is `pullWords`.
- A list that did not load is said by `<app-load-state>`: "The leads did not load.", then why.
- A link that leaves the tracker has `target="_blank" rel="noopener noreferrer"` and says so to
  screen readers.
- Removing something for good asks first with `danger: true`.

## The look

`_tokens.scss` says it in full. In short: the map is a steel plate with layout dye, marks
scribed into it, brass for where you are; everything around it is granite and ink.

- Use the variables (`var(--ink)`, `var(--panel)`, `var(--state-review)`, `var(--text-s)`,
  `var(--radius)`) and the mixins (`tokens.heading`, `tokens.page`, `tokens.page-title`,
  `tokens.quiet`, `tokens.path-text`). No colour, font or size is written into a component.
- Strong colour belongs to the plate and to states. A page is quiet: no coloured cards, no
  shadows for decoration, no gradient. Cards and expansion panels are flat for the whole app.
- Lettering is Bahnschrift (DIN) from the system; headings in its narrower cut. The serif
  (`--font-read`) is for long write-ups only, the monospace for paths, commits and code.
- Sentence case everywhere, no capitals for labels. A button says what it does ("Dismiss 12
  leads"), and the message after it uses the same word ("Dismissed 12 leads").
- An error says what went wrong and what to do. An empty list says what would fill it.
- Material components are used through their documented API and themed through the
  `mat.*-overrides` mixins, never by overriding their CSS.
- WCAG AA: every control has a name, colour is never the only sign of a state, focus is
  visible, a page works with the keyboard alone.
