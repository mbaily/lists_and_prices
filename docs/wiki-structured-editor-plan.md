# Structured wiki editor

**Proposal for review** · No application changes in this draft

Add **Blocks** alongside **Plain text** in the existing wiki editor. Both edit the same unsaved DokuWiki source. Keep Plain text as the initial default, remember the last choice per account on this device, and keep Preview available from either mode.

The main mobile goal is to let someone write a page, organise it and format it without typing delimiters or repeatedly selecting text with touch handles.

## What it feels like on a phone

Imagine editing a packing list. Tap the heading to change its text. Tap a task to edit it, press Return to add another task, then tap the checkbox to mark it done. Tap anywhere in the word “passport” and press **B** to emphasise it. Tap **+** to insert a table below the list. Switch to Plain text at any point to inspect or change the source. None of these steps saves the page.

```text
 Cancel        Edit page          Save
 [ Plain text | Blocks ]       Preview
 ─────────────────────────────────────
 Weekend away                         ⋯

 ☐  Pack charger
 ☑  Check passport                    ⋯
 ☐  Download tickets

 +  Add a block
 ─────────────────────────────────────
 [＋] [Task ▾] [B] [I] [U] [S] [⋯]
 ┌───────────────────────────────────┐
 │          phone keyboard           │
 └───────────────────────────────────┘
```

- Show a continuous page with the active block subtly highlighted. Keep controls for inactive blocks out of the way. The title, edit summary and minor-edit setting remain shared with Plain text.
- Pin Save, Cancel and the mode switch above the document. Put a single contextual toolbar immediately above the keyboard, or at the bottom safe area when it closes. Keep enough scroll space for the last line to clear the toolbar.
- Tap **+** for a bottom sheet of block types with icons, names and small examples. Insert below the active block, or choose **Insert above** from its menu. Keep an add button at the end of the page and on an empty page.
- Tap the type name to convert compatible content in place. Tap **⋯** for Move up/down, Duplicate, Delete and Edit source. Moving a list parent moves its subtree. Moving a heading moves that heading alone. Offer Undo after a deletion. Dragging can come later.
- Aim for 44 × 44 CSS pixel touch targets and at least 16 px input text. Move lower-priority actions into More on narrow screens. Use labelled buttons, visible focus, pressed states and keyboard access. No action requires a swipe, long press or hardware modifier.

## What a block means

Include ordinary **Text** so paragraphs have a natural home. The examples below show new source. Existing spelling, whitespace and line endings survive until deliberately edited.

| Type | Phone interaction | Source example or rule |
| --- | --- | --- |
| Text | Tap to type. Return splits at the caret. A blank line separates paragraphs. | Plain prose. Retain existing hard breaks. |
| Blank line | Tap the empty space to type or insert another blank. Show a faint marker only when focused. | One empty source line. Preserve consecutive blanks and the final newline. |
| H1 | Edit the title without touching the markers. Return starts text below. | `====== Trip ======` |
| H2 | Same behaviour, smaller heading. | `===== Travel =====` |
| H3 | Same behaviour, smaller again. | `==== Tickets ====` |
| Unordered list | Edit one row at a time. Indent and Outdent buttons change nesting. | Two leading spaces, then `* Pack`. |
| Ordered list | Show computed numbers, including after reordering. | Two leading spaces, then `- Depart`. |
| Task checkbox list | Tap the box for open/done. Use the row menu to cancel or reopen. Tapping the text edits it. | Two leading spaces followed by `[ ]`, `[x]` or `[c]` and the task. Preserve optional bullets and uppercase markers. |
| Table | Tap a cell to edit. Next/Previous moves between cells. Row and column actions live in the table menu. | Header cells use `^` and data cells use pipes. See below. |
| Horizontal rule | Show a thin divider with a generous tap area. Offer insert above/below and delete. | New rules use `----`. Preserve longer rules. |
| Code block | Use a multiline monospace field with autocorrect off. Return always inserts a newline. Offer an optional language field. | Preserve the body literally between `<code>` and `</code>`, including blank lines and indentation. |

**Lists.** Return splits a row and continues its type and depth. A new task starts open. Return on an empty row outdents one level, then exits the list at the top level. Backspace at the start outdents or removes the marker before joining text. Use two spaces per new nesting level. Keep mixed list types and descendants together. Changing one row's type must leave siblings alone. If a conversion would discard task state or other data, explain the loss and require confirmation.

**Tables.** Start with a two-column header and one data row. Allow adding, deleting and reordering rows and columns, and changing header cells. Let the grid scroll sideways independently of the page. For wide tables, offer a one-row form with the column names above the fields. Confirm deletion of populated cells and support Undo. Preserve existing alignment whitespace. Use source editing for merged cells, irregular rows and ambiguous delimiters. The current renderer splits on pipes and carets, including pipes inside labelled links. Warn before an edit would introduce those delimiters into a cell and offer source editing, without silently splitting the cell.

**Source fallback.** Show unrecognised or ambiguous regions as editable **Source** blocks with a short explanation. Examples include H4/H5, quotes, file blocks, table-of-contents directives, multiline footnotes and malformed code. Keep a whole construct together. An unsupported block should never prevent editing a neighbouring supported block. Offer Plain text for the entire draft at all times.

## Inline styles without fiddly selection

Treat formatting as an action on text inside a block. A single paragraph can contain several styles.

| Target | How to use it |
| --- | --- |
| Selection | Select a phrase and tap a style. Keep the phrase selected to apply another style. |
| Word | With no selection, place the caret inside a word and tap a style. Tap the same style again to remove it. |
| Whole block | Choose **Format whole block** in the block menu. For a list this affects only the current row, and for a table only the active cell. Leave structural markers alone. |
| New text | At an empty position or in whitespace, tap a style to arm it for typing. Highlight the active style. Tap again or leave the block to stop. Never save empty marker pairs. |

For example, tap inside “passport” in a task and press **B**. The editor displays “Check **passport**” and Plain text shows `  [ ] Check **passport**`. The checkbox stays interactive. To emphasise the entire task, choose **Format whole block → Bold**.

| Button | Stored markup |
| --- | --- |
| **B** | `**bold**` |
| *I* | `//italic//` |
| U | `__underline__` |
| S | `<del>struck out</del>` |
| Monospace | `''literal text''` |

- Show formatted text in place. Capture the selection before the toolbar or link picker takes focus. Restore the caret and scroll position afterwards. Use word boundaries that handle punctuation, accented text and non-Latin input.
- Applying a style to a mixed selection fills the missing parts. If all selected text already carries the style, remove only that style. Keep other styles where the existing renderer can express the combination. Treat monospace contents as literal. Disable inline formatting inside code blocks and on rules.
- Keep wiki links, entity references and URLs intact. Tap a link to edit its label or target. Reuse the existing 🔗 picker and its current-page exclusion. Inserting a copied internal link such as `[[wiki::projects:trip]]` must preserve its destination.
- Start with a single block or cell per formatting operation. For a selection spanning blocks, or a combination that cannot round-trip through the renderer, leave the draft intact and offer Edit source. Never show a style that disappears in Preview.

## Draft, switching and saving

1. **One draft.** Keep the existing content string as the source of truth. The structured view derives blocks and inline runs with source ranges and temporary IDs. Keep the exact original slice for untouched content. No stored block IDs, additional Yjs document or migration.
2. **Local edits.** Replace only the affected source range. Reparse adjacent blocks when an edit changes a boundary. Protect code and other multiline constructs before looking for headings, lists or tables. An empty insertion can stay a temporary editor placeholder until it has meaningful source.
3. **Mode changes.** Finish the active edit, map the caret to a source offset, and restore the corresponding block or text position. Preserve scroll, title, summary, minor flag and unsaved changes. Preview uses the existing renderer and returns to the last editing mode. Preview checkbox changes must be reflected in both editors.
4. **Undo and Cancel.** Keep a draft history of source changes and selections across mode switches. Group typing and treat a move, conversion or table operation as one undo step. Keep the existing discard confirmation. Switching views alone must leave a clean draft clean.
5. **Save.** Use the existing full-page and section save paths. Only Save writes the draft to the active workspace. Preserve revisions, backlinks, offline behaviour and historical read-only restrictions. If the underlying page changed during editing, retain the draft and warn before overwriting. For section edits, never apply a stale section index to changed source. Offer review of the latest page and a way to copy the draft.

## Implementation sequence

| Stage | Work | Review checkpoint |
| --- | --- | --- |
| 1. Source model | Add pure TypeScript block parsing, source-range edits and tests in `src/lib/wiki/`. Share recognition rules with `dokuwiki.ts` where practical. | A mixed real page survives repeated parsing and switching with identical source. |
| 2. Mobile prototype | Add a Blocks view under `WikiEditor.svelte`. Build Text, blank lines, headings, all three list types, the insert sheet, block actions and draft undo. | Try typing, moving nested tasks and switching modes on a phone before completing the controls. |
| 3. Inline editing | Prototype a single active editable field with styled text runs and selection-to-source mapping. Render other blocks read-only until tapped. Connect style buttons and the existing link picker. | Verify word, phrase and whole-block formatting, undo, paste and keyboard stability on iOS Safari and Android Chrome. |
| 4. Remaining blocks | Add rules, code, table grid and row form. Finish source fallback and conversion safeguards. | Edit a narrow-screen table and a code sample containing wiki syntax without altering adjacent source. |
| 5. Integration | Exercise `WikiModal.svelte` page and section saves, Preview, cancellation, revisions, offline sync and conflict handling. | Pass the acceptance checks below before enabling Blocks for general use. |

The main technical risk is mobile text selection during formatted editing. Prototype that interaction early. Use native inputs for plain fields and code. For styled content, test a focused editable surface that maps text and supported marks to source. Never persist browser HTML. Handle composition, autocorrect, dictation, paste and mobile Return through input events. Avoid replacing the active field while the keyboard is composing text. If caret behaviour proves unreliable, retain the same formatting actions in a native text field with a live formatted preview and review that trade-off before release.

## Acceptance checks

- **Round trip** — Open a fixture containing every requested type, mixed indentation, repeated blank lines, Unicode, links, unusual spacing and unsupported syntax. Switch modes and preview five times. Source stays identical and no revision is created.
- **Targeted edit** — Edit one task in that fixture. Compare the source before and after. Only the intended range changes. Undo restores the original source and caret.
- **Phone use** — At 320, 390 and 430 CSS pixels, edit the final block with the keyboard open, rotate the phone, use the link picker, then return to typing. The caret and Save remain reachable. Only the table grid scrolls sideways.
- **Formatting** — Exercise all five styles on words, phrases and whole blocks. Check toggling, mixed styles, links, apostrophes, URLs and literal code against Preview and the saved viewer.
- **Data safety** — Test new pages, section edits, cancelled drafts, offline save and reconnect, remote changes during editing, historical pages and switching workspaces after closing the editor. Confirm that adjacent sections and other workspaces remain unchanged.
- **Accessibility** — Complete insertion, reordering, formatting and deletion with a keyboard and a screen reader. Verify focus returns to the edited block after each sheet closes.

## Decisions for review

1. **Default mode** — Start in Plain text and remember the last choice, or start in Blocks on phones? I recommend remembering the choice after a Plain text first launch.
2. **Formatting shortcut** — Should tapping a style inside a word affect that word or only future typing? I recommend the word, with future typing enabled in empty space.
3. **Tables** — Is editing rectangular tables visually and preserving complex tables as source sufficient for the first release? I recommend that boundary until merged-cell editing can be verified against the renderer.
