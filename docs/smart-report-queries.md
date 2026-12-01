# Smart Report queries

Open **Smart Folder Reports → New query report**. Give the report a name and enter one statement per line. **Preview selection** shows the folders and lists the query selects. The gear beside a query report reopens its editor. Query reports get their content and sidebar setting from the query. Folder assignments continue to define reports created through **Assign to report**.

For a printable report combining the first three lists from a folder with the current trip:

```
FOLDER "Daily Fecund & Cognitive Anchor Log" | FIRST 3 LISTS
TRIP STOPS
```

Open the saved report and choose **Print**. The HTML snapshot contains the same visible sections and can be opened offline. Add `TOC` on its own line to display a contents sidebar while reading.

## Selection syntax

| Query | Selection |
| --- | --- |
| `FOLDER "Projects"` | All direct lists in the folder named Projects |
| `FOLDER ID "folder-id"` | A particular folder. Find the ID in **Info → Entity ID** |
| `ROOT / FOLDER "Projects" / FOLDER "This week"` | An exact path starting at the workspace root |
| `FOLDER "Projects" / LAST FOLDER` | Lists in the last direct subfolder |
| `FOLDER "Projects" / NTH 2 FOLDER` | Lists in the second direct subfolder |
| `FOLDER "Projects" / FIRST 3 FOLDERS` | Lists in the first three direct subfolders |
| `FOLDER "Projects" / ALL FOLDERS` | Lists in all direct subfolders |
| `FOLDER "Projects" / ALL DESCENDANT FOLDERS` | Lists in descendants at every depth |
| `FOLDER "Projects" INCLUDE WORKSPACE FOLDERS` | Projects and its workspace subfolders at every depth (`INCLUDE SUBFOLDERS` is a shorthand) |
| `FOLDER "Projects" INCLUDE WORKSPACE FOLDERS DEPTH 2` | Projects, its direct workspace subfolders and their direct subfolders |
| `FOLDER "Projects" \| FIRST 3 LISTS INCLUDE LIST FOLDERS` | The first three lists in Projects, including subfolders inside those lists at every depth |
| `FOLDER "Projects" \| FIRST 3 LISTS INCLUDE LIST FOLDERS DEPTH 1` | The first three lists in Projects, including direct subfolders inside those lists (`INCLUDE LIST SUBFOLDERS` also works) |
| `LIST "Shopping" INCLUDE LIST FOLDERS DEPTH 1` | A uniquely named list anywhere in the workspace, including its direct subfolders |
| `FOLDERS MATCHING "Log" \| TOP 3 LISTS` | The first three direct lists in every folder whose name contains Log |
| `FOLDER "Projects" \| LISTS 2 TO 4` | The second through fourth lists, inclusive |
| `FOLDER "Projects" \| LAST 2 LISTS` | The last two lists in their usual order |
| `FOLDER "Projects" \| LISTS MATCHING "Daily"` | Direct lists whose names contain Daily |
| `LIST ID "list-id"` | One list wherever it is stored |
| `LIST "Shopping"` | A uniquely named list anywhere in the workspace |
| `ROOT \| ALL LISTS` | Lists stored directly at the workspace root |
| `TRIP STOPS WITHIN 10 KM` | The current Trip Stops plan using a 10 km radius when distance filtering is enabled |
| `TOC` | A table of contents for the report |

Keywords and name matches are case-insensitive. Put names in double quotes and escape quotes within a name as `\"`. IDs can also be written without quotes if they contain no spaces or separators. Start a comment line with `#` or `--`. A duplicate exact name is flagged. Use an ID or a more specific path to disambiguate it.

Positions are one-based and follow the saved folder/list order, with archived entries and dividers excluded. A selected list keeps its place in the report even if it has no matching todos. Statements add sections in their written order. Repeated selections of a folder add lists to that folder’s first section, and the first selection of each list determines its todo filter.

Put `INCLUDE WORKSPACE FOLDERS` (or `INCLUDE SUBFOLDERS`) after a folder name, ID or path and before any `|` list selector to expand workspace subfolders. Put `INCLUDE LIST FOLDERS` (or `INCLUDE LIST SUBFOLDERS`) after a folder or list selector to include subfolders inside each selected list. Both clauses accept an optional `DEPTH n`: `DEPTH 0` includes none, `DEPTH 1` adds direct subfolders, `DEPTH 2` adds two levels, and omitting `DEPTH` includes all levels. You can combine both on the same line, such as `FOLDER "Projects" INCLUDE WORKSPACE FOLDERS DEPTH 1 | FIRST 3 LISTS INCLUDE LIST FOLDERS DEPTH 2`. Each workspace folder keeps its own section, and a list selector such as `FIRST 3 LISTS` applies separately to each included workspace folder. Without `INCLUDE LIST FOLDERS`, query reports show only root items of each selected list. Included list folders appear in their saved order alongside the list's items at each level.

Queries show open todos by default. Add `WITH ALL TODOS` or `WITH COMPLETED TODOS` after a folder or list selection to show completed entries. Add `TRIP STOPS` at the point where you want the trip section. It uses the current trip and the default 5 km radius, or the explicitly chosen radius if specified. Valid radii are 1, 2, 5, 10, 25 and 50 km. Errands with no planned stop appear on the **Unassigned** line.
