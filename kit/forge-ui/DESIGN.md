# Forge UI: design and interaction standard

**Version 1.7 · from Forge Grants (Dec 2026).** Use this to give any Forge Institute application the same look, feel and behavior. Hand this file to Claude at the start of a new project ("follow DESIGN.md"), or install the `forge-ui` skill (see the end).

The kit:

| File | Use |
|---|---|
| `DESIGN.md` | This standard: brand, layout, components and behavior rules. |
| `forge-ui.css` | Design tokens (light and dark) and every component's styles. |
| `forge-ui.js` | Star rating, tag input, people picker, confirm dialog, two-step remove, toast, theme, sidebar, formatting helpers. No dependencies. |
| `styleguide.html` | Live page showing every element. Open it in a browser next to the CSS and JS. |
| `forge-logo.png` | Forge logo for dark backgrounds (transparent PNG, 292×96). |
| `SKILL.md` | Claude Code skill that applies this standard. |

---

## 1. Brand

**Colors** (Forge brand guide, 9.2024). Always use the CSS variables, never raw hex, so dark mode works.

| Token | Light | Dark | Use |
|---|---|---|---|
| `--navy` | `#041C2C` | `#041C2C` | Sidebar, high-emphasis tiles |
| `--navy-ink` | `#0072CE` | `#4DA3EC` | Primary buttons, chart bars, brand blue |
| `--accent` | `#E57200` | `#F08A2A` | Focus ring, current-page marker, count badges. Never body text. |
| `--link` | `#0066B8` | `#6DB4F0` | Links, ghost buttons |
| `--bg` / `--surface` / `--surface-2` | `#eef2f6` / `#fff` / `#f5f8fb` | `#06141f` / `#0c2232` / `#102a3d` | Page, cards, table headers and hovers |
| `--line` | `#d9e1e9` | `#1f3b51` | Borders and dividers |
| `--fg` / `--muted` | `#0b1d2a` / `#566878` | `#e6edf3` / `#97aabb` | Text / secondary text |
| `--good`, `--info`, `--warn`, `--bad`, `--idle` (each with `-bg`) | | | Status only: success, in progress/info, caution, error, neutral |

Special purpose: `--star` (#e0a100) for ratings; `--ver-*` green for verified, source-of-truth sections; `--fb-*` light yellow with dark orange text for suggestions and comments; `--rt-*` light red with dark red text for red-team or critical review.

**Fonts:** Archivo (headings, 600–700), Inter (text, 400–600), IBM Plex Mono (numbers, dates, IDs, scores, money). Load all three from Google Fonts (link at the top of `forge-ui.css`).

**Logo:** `forge-logo.png` on the navy sidebar, 30px tall, followed by a thin divider and the app name in uppercase Archivo ("GRANTS"). In a collapsed sidebar, show only the "F" emblem. Don't recolor or stretch it.

**Voice:** plain, specific, sentence case. Buttons say what they do ("Save changes", "Draft concepts with Claude", "Replace this section"). Messages say what happened and what to do next ("Couldn't save. Check your connection and try again."). No marketing language, no jargon, no exclamation marks.

## 2. Layout

- **App shell:** navy **sidebar on the left** (232px; collapsible to 68px icons-only, remembered per browser) and a content column (max 1200px, 16px side gutters).
- **Sidebar:** brand at top; one line icon (19px, 1.8 stroke) plus label per page; the current page gets a lighter fill and a 3px orange inner edge. **Settings** sits at the bottom left with the collapse button.
- **Top bar:** thin, no fill. Top right shows **"Last updated <date, time> CT"** and, under it, **"Pushed to GitHub <date, time> CT · <commit>"** (see the `last-updated-header` kit).
- **Phones (under 900px):** the sidebar becomes a slide-out menu opened by a ☰ button; it closes on a pick, a tap outside or Esc. Everything must fit a 390px-wide screen with no sideways scrolling.
- **Page pattern:** `.head` (H1 + one-line `.sub` explaining the page, primary action on the right) → filters row → content panels. Section titles use `.sec-title`; cards use `.panel`.
- **Headline numbers:** a row of `.stat` tiles (uppercase label, large mono number, one-line explanation). Tiles that link somewhere are `<a class="stat">`. One `.stat.hot` (navy) at most per row, for the number that matters most.
- **Dashboards:** headline tiles → status funnel → work queues (deadlines, assignments) → results. Keep verified figures and system-calculated figures in **separate sections** (see 4.9).

## 3. Components

| Need | Use |
|---|---|
| Primary / secondary / destructive action | `.btn` / `.btn-ghost` / `.btn-danger` (`.btn-sm` for small) |
| Form | `.form` grid: label text above each field; `.wide` for full-width; `.actions` row at the end |
| Filters | `.filters` row: search, selects, checkboxes, then **Reset**, then the results count `.fcount` at the right end (rules in 4.6) |
| Multi-value text (tags, keywords, capabilities) | Tag input: `FUI.tagInput` (rules in 4.2) |
| Choose people | People picker: `FUI.peoplePicker` (rules in 4.3) |
| Rating | `FUI.stars` (rules in 4.1) |
| One-of-a-few view switch | `.seg` segmented control (Board / List; Opportunities / Submissions / Both) |
| Show/hide many options | `<details class="menu">` with checkboxes and preset buttons |
| Small labels | `.tag` (source, uppercase mono), `.cat` (category), `.chips` (capabilities `.cap`, skills `.skill`), `.pill` (stage/status), `.person` (a person), `.badge-count` (counts) |
| Score out of 10 | `.score` `.s8` (8+) `.s6` (6–7) `.s4` (4–5) `.s1` (below 4); add `.pre` and a `*` for unreviewed estimates |
| Deadlines | `.dl` `.urgent` (<30 days, red) `.soon` (<90, orange) `.ok` (90+, green) `.none` |
| Yes / no / unknown checks | `.dots` with `.dot.pass` / `.fail` / `.unknown`, always with a text explanation on hover or nearby |
| Lists and data | `.tablewrap` + `table` (uppercase mono headers, sortable headers show ▲/▼), `.list` for short lists |
| Status messages | `.notice` (`.info`, `.good`, `.bad`); `.job` line under an action for progress and errors |
| A step waiting for a choice | `.notice` explaining what to do first (4.12); `.notice.good` once chosen, linking onward |
| Documents on a record | `.doclist` with a `.tag` label per document and a `.note` for type, pages and read status (4.14) |
| Comments on a record | `.cmts` panel (or `details.cmts.cmcompact` in cards) with `.cmlist` and the `.cmadd` form (4.15) |
| Publisher confirmation | `.agcheck` line under the title (`.ok` / `.info` / `.bad` / `.warn` / `.idle`) and an `.agb` badge on list rows (4.14) |
| Requirement coverage | table with `.pill.good` "✓ Covered", `.pill.bad` "✗ Missing", `.pill.info` "→ Outside" (4.13) |
| Charts | Single-series bars (`.kbars`, or vertical year bars) in brand blue. No dual axes, no pie charts for more than 3 parts. |

## 4. Behavior rules

### 4.1 Star ratings (1–5)
- Five stars; **click to rate, click your current rating again to clear it**. Hover previews; keyboard: arrows move, 1–5 set, Delete or 0 clears.
- Each person rates for themselves. Show **your rating** in the stars and the **team average and count** beside it ("Team 3.5 · 2"); hover lists who rated what.
- Save immediately on click (no Save button), record it in history, and update every viewer live.
- Read-only users see the stars without hover or click.
- Filters offer "Any rating", "1+ … 4+ stars", "5 stars", a choice of **my rating vs team average**, and an **"Include unrated"** checkbox (on by default, so unrated items aren't silently hidden).
- A team average of 3+ can trigger follow-up work (in Forge Grants: proposal coaching).

### 4.2 Tag inputs (tags in a text box)
- Chips sit inside the box; type and press **Enter, comma, semicolon or Tab** to add. Pasting "a, b; c" adds each. **Backspace** in an empty box removes the last chip; **×** removes one.
- Trim spaces, collapse inner spaces, ignore duplicates (case-insensitive), cap length (80 characters) and count (60).
- Comma always adds a tag, in every field, including names that contain commas. Entries already saved with a comma stay whole when the field is loaded; only new typing and pasting split.
- Offer suggestions as you type (arrow keys + Enter to pick) from existing values, so the same idea isn't spelled three ways.
- Use for keywords, focus areas, capabilities, skills, partners on an award. Use the people picker instead for people.

### 4.3 People and ownership
- Pick people from the team directory by name, store their **account id**, never their name, and resolve names when displaying.
- Always offer **"Assign to me"**. Multiple owners are allowed.
- Show owners on cards and rows; offer an owner filter including "Assigned to me" and "Unassigned".
- Link staff records to accounts so a person's work rolls up to their profile.

### 4.4 Saving, editing and confirmation
- Edits stay local until **Save**; warn before leaving with unsaved changes; leaving a page with a draft saves it.
- **What counts as unsaved:** typing into a form's fields. Searching, sorting, filtering or opening a file picker inside a form doesn't. Pages that save drafts on their own when you leave (such as a working draft) don't warn.
- **Leaving with unsaved changes:** inside the app, a popup titled "Leave without saving?" with **Stay and keep editing** (default) and **Leave and discard changes**; closing or reloading the tab uses the browser's own warning. Saving or cancelling clears the warning.
- **Two-step remove** for inline deletes: "Remove" → "Confirm remove" / "Cancel".
- **Popup confirmation** (`FUI.confirm`, red title) before anything that overwrites work: replacing text with AI output, regenerating options someone already built on, deleting a document others rely on. Say exactly what will be lost ("replaces the text in 7 sections, 412 words").
- Show progress and results inline in a `.job` line ("Saving…", "Saved.", "Couldn't save…").
- After closing an edit form or going back, return the user to **where they were on the page**.

### 4.5 Shared data and history
- Everything saved is shared with the whole team and visible to everyone who can open the app; say so near uploads.
- **Every change is recorded** in a History page: who, when, what, before → after. History is how users undo mistakes.
- Personal view preferences (filters, sort, Board/List, theme, sidebar width) are kept **per browser** and survive reloads; **Reset** clears filters back to sensible defaults.
- When filters hide things, **say so** ("10 cards are hidden by your filters · Reset filters").

### 4.6 Lists, filters and boards
- **Every filter or search shows how many results it leaves**, in a `.fcount` at the end of its filter row (or right under a search box that filters a list in place): "Showing all **87** opportunities", "Showing **12** of 87 opportunities", "**0** of 87 opportunities match", or "No opportunities yet" when there's nothing at all. The total is everything the filter applies to, not just the current page of results. It updates live as people type or change a filter, and is announced to screen readers (`role="status"`, `aria-live="polite"`). Use the item's real name and plural ("people", "to-dos", "sets of topic ideas"). Where one filter row covers two kinds of item, count both ("Showing 5 of 8 opportunities · all 18 submissions"). One count per filter row: don't repeat it in the page header.
- Default to useful, not exhaustive (for example Fit 4+ and 2+ stars, with unrated included). Never silently cap a list: show "Showing 300 of 459" with **Show more / Show all**.
- Sort by clicking column headers (click again to reverse) or a Sort menu with ↑/↓.
- Workflows with stages offer **Board (kanban) and List** views of the same data, a **Stages** menu to show or hide stages (with presets), and drag-and-drop plus a stage menu on each card or row.

### 4.7 Uploads and documents
- Accept PDF, Word (.docx), PowerPoint (.pptx), Excel (.xlsx) and CSV; read the text in the browser; explain unsupported formats (old .doc/.xls) in plain words.
- When AI extracts data from a document, show a **review step** (checkboxes, flags for possible duplicates, notes on anything it couldn't confirm) before saving.

### 4.8 Working with Claude (AI)
- Label AI output as Claude's; treat it as a **first draft**. Instruct Claude to use only the sources given, never invent facts, numbers or past performance, and mark missing facts as **[confirm: …]** (highlighted on export).
- **Compare before replace:** show Claude's version beside the user's ("Use this version" / "Keep mine").
- Feedback goes in a light-yellow box (`.fbbox`); critical review (red team) in a light-red box (`.rtbox`), kept separate from the content itself.
- Cite sources for research and lookups; show where each figure came from.
- Background work (web research, lookups) is queued and its status shown ("queued", "working", "done"), with the expected time.
- **More options add, they don't replace.** "Draft additional … with Claude" appends new options that differ from the ones already shown (cap the total, for example 12), and each option can be removed on its own (two-step remove). Never wipe options someone may have chosen or built on.
- **Claude learns from the team's ratings.** When Claude scores or assesses fit, give it the items the team rated highest (4–5 stars) and lowest (1–2), and those where the team's stars and an earlier score disagree most, so its judgment moves toward the team's over time. Ask it to say how the ratings affected the score and which rated items it resembles, and show that with the number of ratings it learned from. With fewer than 3 rated items, it relies on the profile. An assessment someone runs on demand is saved for the whole team and replaces the automatic score, with who ran it, when, and a confidence level.
- **Feedback on the user's own text** goes in the yellow feedback box with a rating word (Strong, Promising, Needs work, Off target), strengths, gaps, suggestions and what only the team can supply; when the text changes afterwards, the box says the feedback is out of date.

### 4.9 Verified figures
- Numbers that must be exact (awards won, dollar totals) come **only from an uploaded source document**, are shown in a **green shaded `.verified` section** with a "✓ Verified" badge and the source named, and are re-checked every time the page loads.
- Hand-entered or hand-edited figures are marked **⚠ Not verified** and excluded, with a note saying how many and why.
- System-calculated figures (win rate, pipeline counts) live in a separate, unshaded section labeled as calculated.

### 4.10 Dates, numbers and time
- Show times in **Central time** with "CT" (or the team's zone, labeled). Dates like "Nov 23, 2026"; deadlines add days left ("· 8d left", "· closed").
- Money: `$176K`, `$1.5M`, `$8.13B` (`FUI.money`); numbers in mono with tabular figures.
- Get timestamps from the system clock, never by guessing.

### 4.11 Settings, theme and extras
- Settings page (gear, bottom left): color theme (system / light / dark), sidebar width, feature toggles, and background-job status.
- Optional: a holiday theme on U.S. federal holidays, toggled by clicking the logo.
- **Schedules and automation page** (linked from Settings): every job that runs on its own, in one place, for the people operating the app. For each: when it runs (exact times and time zone), where it runs (cloud, scheduler, the browser), what it does step by step, what it changes, and its last run with counts and the last error. Show queued work for background workers ("Lookups: 1 queued"). List in-browser rules too (live updates, checks on load, time-based rules). When a schedule changes in the scheduler, update this page to match.

### 4.12 Step-by-step workflows
- Number the steps ("1. Team", "2. Concepts", "3. Working draft") and show them on one page in order.
- A step that depends on a choice **waits for it**: until the choice is made, it shows only a short notice saying what to do first ("Select your starting draft or a concept in step 2 first."), not empty controls.
- The chosen option is marked **Selected** with the orange edge; a green notice confirms it and links to the next step.
- Switching the choice after later work has started asks for confirmation (4.4) and keeps the work already done.
- Let people **start from their own material**: a large text box for their draft or notes, with Claude's feedback on it in the yellow feedback box (4.8). Their own draft can be selected like any Claude option.

### 4.13 Templates built from documents
For anything with a reusable shape (submission types, report formats, checklists):
- Keep the templates in a **Settings section**: a table (name, format, size, how many items use it) and an editor (name, format, an outline with guidance per part and reorder/remove, length and limits, style rules, what reviewers look for). Built-in templates can be reset to default; the team's own can be deleted.
- Each template takes **instructions for Claude** and **several documents** (rules, scoring, outline, template, examples), each with a label the user picks and can change. Documents are saved for the team as soon as they're uploaded.
- **Build with Claude reviews the documents first**: per document, what it is, a suggested label (with a **Relabel** button when it differs) and the key requirements with their section. Then it builds the template to match the funder's template and rules exactly (same parts, order and count, the funder's names), cites the source for each part, and shows **requirement coverage** (✓ Covered, ✗ Missing, → Outside this template, for things prepared separately) and a verdict on the current template.
- The result goes through compare-before-replace (4.8): **Use Claude's setup** fills the form; nothing is saved until Save.
- A template's documents and instructions are the base whenever Claude later drafts, checks or reviews work that uses it.
- When starting work that uses templates, **ask which template** before building anything; changing it later rebuilds the structure and keeps text already written (unmatched parts move to the end, with a confirmation).

### 4.14 Records found or imported automatically
For apps that scan sources or import records:
- **Read the real document.** Follow the record's attachments and links (two pages deep) to the source document itself (the PDF, Word file or page) and read it, rather than relying on a summary. List templates and forms without reading them. Show a **documents list** on the record: a label (Notice, Template, Form, Other), the name as a link, the type, pages, whether it was read, and "couldn't read (reason)" when a site refused.
- **Never create a duplicate.** Before adding, check: the same reference number (ignoring case, spaces and dashes); the same specific document or single-listing page; or a near-identical title from the same organization with the same deadline. A page several records share never counts, and different reference numbers or different deadlines are never merged. Link a duplicate to the existing record as **Also listed at** and fill blanks from it.
- When a record the team added and an imported record are the same, show one: **the team's record if the team has worked on it** (decision, rating, submission), otherwise the imported one; a link to the hidden one explains where it went.
- **Keep records current.** Re-check stored open records at their source on every run; show **Updates from the source** on the record ("Deadline: Jan 15 → Feb 26"); mark material changes for review again; close records whose deadline has passed.
- Facts read from documents **fill blanks only** and never overwrite what a person entered.
- Store a condensed copy of long documents (the opening plus the sections that decide fit and requirements) so stored data stays within size limits.
- **Confirm with the original publisher.** When a record comes from an aggregator (Grants.gov, SAM.gov, a feed), check it on the publishing organization's own site, using official sources only. Show the result under the record's title: green "✓ Confirmed on <site>", blue for announced but not open, red "⚠ Archived / Not open on <site>" with the replacement linked (to the app's own record when it has one), amber "Not found on <site>", and a muted "Not yet confirmed" before the first check. List each way the publisher differs from the listing, add its documents to the documents list ("from the agency's own site"), and show a small red badge on list rows when the publisher says it is archived or not open. Re-check on a schedule and when the listing changes.

### 4.15 Comments
- Records people decide on or write together (opportunities, teaming arrangements and topic sets, drafts of any type) get a **Comments** thread: oldest first, each with the author's avatar or initial, name, date and "edited"; the text keeps line breaks.
- A full-width panel on a record's own page; a collapsed **💬 Comments (n)** inside cards and rows. A count shows on board cards when there are comments.
- **Post comment** button; Ctrl/⌘+Enter posts. Authors can edit (Esc cancels) and delete their own (two-step delete, 4.5); nobody edits someone else's. Posting and deleting are recorded in History.
- An unposted comment survives redraws and moving between pages, and the browser warns before closing the tab with one. Typing in a comment never counts as an unsaved form change (4.4).

### 4.16 Sources that need access, and reference documents
- Give every source an **Access** value: Public, API key needed, Login or account needed, Membership needed, Blocks automated reads, or Access set up, plus a one-line note of what it takes. Never store the key itself (key names only).
- Show a **"Needs a key, login or membership"** panel above the source list (icon, kind, name, what's needed, a link to sign in) with a **Show only these** button, and the same as a filter. Fixing one means setting Access to "Access set up". Show the access kind as a small tag on each card; the scan never works around a site that refuses it.
- **Priority sources** rank above others: their records get a labeled score boost ("Posted on … (priority source)") and win when the same record is found in two places.
- **Reference documents** (for example a sponsor's strategic plan) attach to the source: a 📑 icon on the source (ringed until you've reviewed them) and on its records, a card with the document link, a summary and stated priorities marked as drawn by Claude, Claude's relevance judgment labeled as judgment with a confidence, and **Mark reviewed** per person. AI suggestions use them and cite them.

### 4.17 Work items with one standard top (submissions)
- Every kind of work item opens with the same top, in this order: **Team**, then a **Working area** with a fact box on the right, then **Comments**. The kind-specific work follows below.
- **Team**: the lead organization's chip and role first; groups (consortia) list their members to add, one at a time or all; each organization lists its people and units to pick. Allow people who aren't in the directory (name, organization, role). Say where the team came from when it was pulled in.
- **Working area**: status uses the same stages as the pipeline (a linked item shares its record's stage, and changing it moves the record), plus Archived; priority High/Medium/Low; a lead picked from staff; a serial tracking number (PREFIX-year-serial) given when the item starts and shown read-only; name; short description; links to the record and sponsor via search pickers; a document-folder URL that becomes an **Open ↗** link. Fields save on change.
- **Fact box**: the linked record's identifying number (with **Copy**), agency, deadline and links; a prompt to link one when there is none.
- One list for all kinds, with tabs per kind and counts; new kinds (types) are added from the same page.
- Right column, top to bottom: a **Download** panel (a PDF of the deliverable itself, and a PDF of the whole workspace without comments), the fact box, then comments.
- Two types that do the same job are one type: keep one name, keep the rules documents both used, and move existing items over without losing their text (show the old text until it's placed, with a Claude step that fills only empty boxes).

### 4.18 Settings as one tabbed hub; permissions; hierarchies that start folded

- **One Settings place.** Configuration (staff and permissions, categories, schedules, submission types, personas and voices) lives under Settings as tabs, each with its own address. Working pages link to the tab instead of repeating the panel.
- **Permissions** are View, Edit, Review, Approve per person. Unset means full use (no surprise lock-outs); the owner always has all. Say plainly that page permissions are not the same as who can open the page.
- **Changing scheduled jobs** from a page: save the wanted schedule as a request, let the job's own worker apply it, and show the request's status (waiting, applied, not applied) with times.
- **Personas and voices** shape how Claude writes, never what it states; link them to types or channels as defaults, and let a record pick its own.
- **Hierarchies start folded**: a "most used" summary first, then folded sections per level (groups, organizations, people) as sortable tables, each row with its own rating and a rollup that pools every rating below it. The tree view folds per branch with Expand all / Collapse all, and remembers what's open across live updates.

### 4.19 Documents on every record
- Every work record (an opportunity, a submission) has a **Documents** section listing every file the system holds for it: files the team added, the notice it came from, text read from the notice, its pictures, its type's template documents, and the documents of related records (grouped under "From the opportunity" or with a link to where they came from). Links (official listing, shared drive folder) sit under the list.
- Each row: name, what it is, type, size, who added it and when, then **Open** (PDFs and pictures), **Download**, and a two-step **Remove** for files added here. **+ Add documents** takes several files at once.
- **Keep the original file**, not just its text, so Download returns what was uploaded. Where only text exists, mark the row **text only** and download a .txt.
- Keep the text too, so Claude can read the documents when it drafts or assesses the record. Say near the list that everyone who can open the app can see and download them.

## 5. Accessibility and quality bar
- Text contrast at least 4.5:1 in both themes; status is never color-alone (always text or an icon too).
- Every control is reachable by keyboard with a visible orange focus ring; icon-only buttons have `aria-label`s; ratings are a radio group.
- Works at 390px wide in light and dark mode with no horizontal scroll; respect "reduce motion".
- Escape all user and AI text before inserting it into the page.
- Test each feature in a real browser (desktop and phone, light and dark) before shipping, and show nothing broken in the console.

## 6. Using this in a new project

1. Copy `forge-ui.css`, `forge-ui.js` and `forge-logo.png` into the project and link them (fonts link is in the CSS header comment).
2. Build pages with the app shell from `styleguide.html` (sidebar, top bar, `main.wrap`).
3. Use the components and follow the behavior rules above; open `styleguide.html` to see each one working.
4. For the last-updated / pushed-to-GitHub header, add the `last-updated-header` kit.

**With Claude Code:** copy this folder to `~/.claude/skills/forge-ui/` (all your projects on that computer) or a repo's `.claude/skills/forge-ui/`, then ask Claude to "build this with the Forge UI standard".

## Changes

- **1.7 (Dec 2026):** a Documents section on every record, keeping original files (4.19).
- **1.6 (Dec 2026):** every filter shows how many results it leaves (4.6); Claude learns what a good fit is from the team's star ratings, and on-demand assessments (4.8).
- **1.5 (Dec 2026):** Settings hub with tabs, permissions, editable schedules, personas and voices, folded hierarchies with rollup ratings (4.18).
- **1.4 (Dec 2026):** a standard top for work items: team, working area, fact box, comments; one list for every kind (4.17).
- **1.3 (Dec 2026):** sources that need access, priority sources, and reference documents such as strategic plans (4.16).
- **1.2 (Dec 2026):** comments on records (4.15); confirming records with the original publisher (4.14); matching components.
- **1.1 (Dec 2026):** what counts as unsaved and the leave-without-saving popup (4.4); options add instead of replace, feedback on the user's own text (4.8); Schedules and automation page (4.11); step-by-step workflows (4.12); templates built from documents (4.13); records found or imported automatically (4.14); matching components. Confirmed that a comma always adds a tag (4.2), with saved entries kept whole.
- **1.0 (Nov 2026):** first version.
