# Nearby errands and the location catalogue

For the equations and state transitions behind this feature, see the [typeset mathematical specification (PDF)](nearby-errands-math.pdf), [Markdown version](nearby-errands-math.md) or [LaTeX source](nearby-errands-math.tex).

Todos inheriting hashtags from the same parent list appear as one errand in the
Nearby pills, Matched tasks, Paused errands and stop lists. Notes and subnotes do not
inherit list hashtags; they only appear as errands when tagged directly. Expand a list to use
its individual completion, pause, resume and dismiss controls. Task-specific
errand hashtags form separate errands and determine which locations match each task.

The Nearby pill previews the list's active task names on one line. Hashtags stay
in their original position, with matching hashtags shown in blue. Matching tags
absent from the preview, such as inherited list tags, appear at the end.
Set **Items per pill** beside the Nearby heading to choose 1–9 names (default 3); additional
tasks show as **+n more**. This setting syncs across devices and is included in
backups. The preview limit only changes the display; every eligible task is
still considered when suggesting stops. Task previews and grouped rows follow
the source list's order, including subtasks and subnotes. Selecting an inherited
list pill opens the list from the top, without highlighting a particular task.
Selecting an explicitly tagged item pill opens and highlights that item.

Calendar and bills inclusions (`[[calendar:today]]`, `[[bills:upcoming]]`, including
`:wrap` and `:icon` variants) also contribute their included rows to Nearby.
Hashtags in the event title or bill name use the same recognition, alias, list
inheritance, location-free, distance, pause and dismiss rules as native items.
For example, `#errands` is eligible only if registered at a location or added to
**Location-free errand hashtags**; the built-in singular `#errand` is eligible by default.
The configured inclusion sections determine which rows are considered, including
late important calendar events, overdue bills shown with due-today/upcoming
sections, and due-today bills shown with upcoming.
Completed calendar occurrences, paid/covered bills, inactive bills and budget
summaries do not contribute active errands. Checked source todos, headings and
archived lists/folders do not contribute inclusions. Duplicate references to the
same occurrence or bill cycle appear once; recurring occurrences remain separate.
Select an included errand to open its containing inclusion. Included rows are
read-only here: complete them in Simple Todo. Pause/dismiss stays local to Lists
and syncs across your devices. Use **Refresh included errands** beside Nearby to
reload the API data. Live inclusions are omitted when viewing historical data.
Returning to Nearby shows the last successful inclusion results immediately
while requesting fresh data. Unchanged responses keep the existing pills in
place; loading is indicated by the refresh icon without shifting the content.
These snapshots are kept only in memory for the current document and local day,
separately for each calendar section selection. They are not synced or included
in backups, and are not shared between accounts. A page reload starts without
these snapshots.

Turn on the **Recently modified first** clock-icon button to the left of the
Nearby heading to sort source lists by their most recently modified nearby task.
All pills from the same source list stay together in source order, and task names
inside grouped previews keep that order too. All tasks represented by a pill
contribute to the date, including those hidden by the preview limit. Source lists
with equal dates retain their usual order; lists with no valid dates go last. The toggle
defaults to off, which preserves the usual order. It syncs across devices through
Yjs and is included in backups.

Melbourne's 549 suburb centres are available as location hashtags, such as
`#brunswick`, `#richmond`, `#brunswickeast`, `#stkilda` and `#mountwaverley`.
Use the suburb name in lowercase without spaces or punctuation. These hashtags
match approximate suburb centres, and work on lists, todos and notes. Distances
and directions use the centre rather than a particular address or every store
within the suburb. Find them under **Available location hashtags**.

Items opened from Nearby errands have an edge bar and a **🚗 return icon** on
their row. Select the icon to return to Nearby errands. The icon defaults to on;
turn it off under **Settings → Nearby errands**. This preference is saved per user
on the current device. When an inherited list pill opens a list, its return icon
appears in the list header instead of on an item.

Under **Settings → Nearby errands**, **Use built-in Melbourne locations and suburbs**
is **off by default** on this device. While off, Nearby errands ignores both the
bundled Melbourne retail catalogue and Melbourne suburbs (hiding hot suburb pills,
the suburb editor, suburb hashtag help and the Melbourne catalogue attribution
footer), relying on your saved locations, location-free hashtags and typed places
in Trip stops. Derived tags (`#supermarket`, `#hardware`, `#pcparts`) and brand
aliases still apply to your saved locations. If another synced device has a
Melbourne suburb selected as its starting location, this device non-destructively
behaves like **No filter** without changing the synced starting location. Any stop
previously added from the built-in catalogue stays visible in Trip stops as a plain
named stop. Turn the setting on to re-enable the bundled Melbourne shops and
suburbs immediately without reloading. This preference is saved per user in browser
storage on the current device and is not synced or included in backups.

Open **🚗 Nearby errands** from the home header. A single sticky icon bar at the
top keeps the **←** Back button on the left alongside icon index pills for each
section in order (**Top**, **Filter**, **Choose place** when waiting, **Trip
stops**, **Tasks**, **Paused** and **Alternatives** when present, **Locations**,
**Location-free**, and **Hashtags**), highlighting whichever section is in view
as you scroll. Tapping any icon pill jumps immediately to that section,
auto-opening collapsed sections and briefly highlighting the target. **Locations**
and **Location-free errand hashtags** are collapsible sections on the same page
rather than replacing your errands; tapping **Edit** on a saved location jumps
directly to the Edit form and focuses its name field.

Add a hashtag to a todo, for
example `Milk #supermarket`, `Coffee #coles`, `Bread #woolworths` or `Socks #kmart`.
Press the **location icon** and allow browser location access, or tap a hot suburb
pill to start at its centre. Use the **edit icon** to open **Hot suburbs**, where
you can add, remove and drag suburb shortcuts into order, then Save (or Cancel to
discard). The drag handles also support the keyboard's up and down arrow keys.
The initial shortcuts are Melbourne, Brunswick and Richmond; your saved list syncs
across devices and is included in backups. Search in the editor accepts
partial names and spelling mistakes; use the arrow keys and Enter or tap a result.
Distances start from the suburb's approximate centre. Choose a radius from 1 to 50 km.
The **Clear** button beside the editor's suburb field clears the search text.
Editing shortcuts leaves the current starting location unchanged.

The **No filter** pill is always first in the starting-point list. Select it to
show hashtag-matched errands at any distance, without GPS or a starting location.
The radius control and distances are hidden while it is selected. Suggested and
alternative stops are ordered alphabetically. Paused, completed and dismissed
tasks keep their usual rules. Your filter choice syncs across devices and is
included in backups. Select GPS, a suburb or a custom starting-point pill to
restore distance filtering; your radius stays unchanged while switching modes.

Expand **Available location hashtags**, below the suggestions, to browse hashtags supported by the whole
retail catalogue and your saved locations, with the number of matching places.
It updates automatically when custom locations are added, changed, deleted or synced,
and includes the derived `#supermarket` tag for Coles and Woolworths. Add a listed
hashtag to a list name, for example `Shopping #supermarket`, to apply it to that
list's todos. You can also tag individual todos or notes, for example `Buy milk #coles`.
Search the hashtag field to find a brand (for example `jb hi-fi`, `muji` or `bunnings`),
or use **Show all hashtags** to browse the full catalogue. The initial view shows
the twelve hashtags with the most locations.
Select a hashtag button to browse its matching locations, addresses and directions
in a scrollable panel. Selecting another hashtag replaces the list; × closes it.

**Matched tasks**, below the radius selector and Paused errands, is a persistent checklist of items
with a location match in the database, location-free errands, plus previously seen tasks still active.
Todos have checkboxes linked to their original completion state; notes are plain
listings. With named folder checkboxes, the nearby checkbox controls the last
completion checkbox and preserves the other checks. Each item appears once.
Tasks outside the selected radius remain listed with an explanation.

### Location-free errand hashtags

The **Location-free errand hashtags** section lets you add and remove hashtags
that qualify without a saved destination or starting point. It starts with
`#bank` and `#errand`. Add `#shopping`, for example, to include existing and future
tasks tagged `#shopping`, or put it on a list to include its inheriting tasks.
Enter one hashtag at a time, using letters, numbers or underscores; case and
an optional leading `#` are normalized.

Removing a hashtag removes its location-free behavior without editing any
tasks. The tag can still qualify through a registered location, and tasks can
inherit another recognized tag from their list. You can remove both defaults
and leave the list empty. Changes sync across devices, support undo and history,
and are included in JSON backups. Restoring replaces the list exactly, including
an empty list; merging adds the supplied tags. Older backups without this field
preserve the current list when merged and restore the defaults when replaced.

With `#bank` in your list, use `Withdraw cash #bank` or name a list `Banking #bank` for bank and ATM
reminders. These appear without a saved location or starting point, labelled
**Choose a bank or ATM yourself**. Tick, dismiss, pause and resume them like other
errands. They do not count as missing nearby matches or toward location coverage
unless a saved matching location is inside the radius. You can optionally save a
favourite bank with the `bank` tag. `#bank` is available in the hashtag browser while enabled;
no bank or ATM catalogue is required.
Bank errands also appear as `#bank` pills in **Nearby**, and sort with nearby
matches at the top of **Matched tasks**, even without a saved bank or ATM location.

With `#errand` enabled, use it for general tasks with no set location, such as `Post a letter #errand`,
or put it on a list to apply to its untagged todos. Like `#bank`, it
appears in **Nearby** and at the top of **Matched tasks** without a starting point
or a saved destination. You can complete, dismiss or pause it, and it does not
count as an item missing a nearby match. The pill retains the `#errand` label.

Use the **pause icon** immediately left of a task’s dismiss × to defer occasional
errands. It pauses only that individual todo or note. Other tasks using the same
hashtag stay active. The paused task disappears from Nearby pills, Matched tasks,
suggested stops, alternatives and unmatched-item counts; the original stays unchanged.

Expand **Paused errands** and press **Resume** beside a task to bring it back.
Pauses remain until resumed, including after edits and reloads. They sync across
devices and support undo, backups and history. Pause/resume is disabled in history.
To defer an entire destination, select its hashtag under **Available location
hashtags** and choose **Pause all #ikea errands**, or **Resume all** to undo that
tag pause. Tag pauses also apply to new tasks using that tag. If a task is paused
both individually and by hashtag, both pauses must be resumed to bring it back.
Existing hashtag pauses are preserved.

Completing a todo removes it from the suggested stops but leaves its checked row
in the checklist. **Clear completed** removes these rows without unchecking or
deleting the original todos. The × beside a task dismisses it from errands only.
Dismissed notes and unchecked items return when their text, rich-text formatting,
metadata or inherited list name changes. A cleared todo stays hidden while checked,
even if edited; unchecking it makes it eligible again. Deleted, archived, completed-list,
heading and untagged items are excluded. Already completed todos that have never
appeared in this checklist are not added automatically.

Checklist membership and dismissals are stored per item in Yjs, survive navigation,
reloads and cross-device sync, and are included in backups and history. There is no
time-based expiry. Automatic membership tracking adds no undo action; dismissing,
clearing and ticking remain undoable. Historical views cannot change the checklist.

**Suggested stops** shows a short set of individual shops covering every tagged
unchecked todo or note with a match inside the selected radius, or at any distance
with **No filter**. Specialist errands,
such as `#officeworks`, are included alongside common supermarket errands. Each
item appears once, and the summary counts distinct items covered inside the radius.
Items without a nearby match are listed above the stops, distinguishing locations
outside the radius from hashtags with no matching location in the database.

Selection favours the shop covering the most remaining items, breaks ties by
distance (or name with **No filter**), and removes redundant stops. The chosen shops
are displayed nearest first, or alphabetically with **No filter**. This is a
practical coverage heuristic; it does not compute a minimum-stop
solution or optimise a driving route. Shopping-centre membership does not affect
selection. **Alternatives** is collapsed by default and shows other matching shops
in the same order when expanded. Alternative cards are rendered only while expanded.

Tap a todo or note to open its list and highlight it. Directions opens Google Maps
using the destination coordinates; the app does not send your GPS coordinates in
that link. Distances are straight-line distances, not travel times or road distances.

Items with their own recognised errand hashtags use those tags; otherwise they
keep their item hashtags and inherit hashtags from their list's name. For example,
`Bread #coles` in `Shopping #supermarket` stays specific to Coles, while
`Milk #urgent` still matches supermarkets and shares the list's errand.
An item qualifies only when its effective hashtags contain a recognised errand
tag. Ordinary hashtags such as `#supplies_photos` or `#tools` do not introduce
items into Nearby errands unless registered on a location or added to your
location-free errand hashtags. A remembered checklist
entry or pause does not override this requirement. Removing the last location
supporting a custom tag can remove its errands or cause them to inherit list tags.
Recognised tags come from the whole location catalogue, suburbs and saved places,
plus your location-free errand hashtags, regardless of distance. Adding or deleting
a saved place or changing your location-free tags can change whether a hashtag
overrides the list.
Folder hashtags are not inherited. Completing a list hides its inherited errands;
incomplete items with their own recognised errand hashtags remain eligible.
Headings, archived lists/folders and completed todos are excluded. Notes are included.
Named folder checkboxes use the
last checkbox to decide completion, just like the rest of the app.

Matching is case-insensitive and any matching tag is enough:

| Todo hashtag | Compatible locations |
| --- | --- |
| `#supermarket` | Coles, Woolworths and Woolworths Metro |
| `#coles` | Coles |
| `#woolworths` | Woolworths and Woolworths Metro |
| `#wooloworths`, `#woolworth`, `#woolies` | Aliases for Woolworths |
| `#kmart` | Kmart |
| `#bigw` | BIG W, including Epping and Queen Victoria Village (QV) |
| `#hardware` | Bunnings and Mitre 10 (also custom Home Hardware locations) |
| `#bunnings`, `#mitre10` | That hardware chain |
| `#northland`, `#emporium` | Businesses in that shopping centre |
| `#jbhifi`, `#muji`, `#uniqlo`, etc. | Recorded branches of that brand |
| Any other hashtag | Locations explicitly supporting that tag |

A location supporting `coles` or `woolworths` also supports `supermarket`
automatically. Other supermarkets can support `supermarket` explicitly. Kmart
supports `kmart`; it is not a supermarket.

## Trip stops

**Trip stops** (called Today's stops before v0.0.124) plans a trip so you go to
each place only once if you can help it. The plan is live: it updates as errands
change. It is kept as one trip (`nearby-day` in Yjs), syncs across devices and is
included in backups. It has **no time basis**: nothing resets at midnight or on a
timer. Only your actions change it.

- **Order** is yours. Drag a stop's handle; new stops go at the end. The app
  does not calculate a route or sort by distance.
- **Visited ✓** records the errands still open at that place as you leave
  (`errandIds` on the visit). The place is ruled out only for those errands, so
  they move to another matching place and new errands can still go there.
- **Return visits.** If nowhere else covers a ruled-out errand, the place comes
  back in orange. Its button reads **Visited again ✓**: tapping it with the same
  errands still open records them in `exhaustedIds`, and they move to
  Unavailable for the rest of the trip.
- **A visit stops mattering** once its errands are ticked, cancelled, paused,
  dismissed or given another place. The visit stays listed under **Visited this
  trip** (with "Nothing left from this visit") until a new trip.
- **Undo** beside a visit removes it, so the place is suggested again for every
  errand. **New trip** clears visits, added stops and the dragged order.
- Each visit shows how long ago it was (a time today, "yesterday" or "N days
  ago"). This is display only: the planner never reads it.
- **Rearrange** shows one line per stop and **Add a location**, which puts any
  catalogue shop, saved location or typed place name into the trip. A shop
  you add takes the errands it can cover first, even outside the radius. An added
  place you visited drops out unless it has errands you have not tried there.
- **Choose a place** lists location-free errands (`#errand`, `#bank`, and any
  added location-free hashtags) that still need a place. When the hashtag is
  inherited from a list name (e.g. `Shopping #shopping`), each task gets its own
  picker, plus **All at…** on the list heading. In the full stop details view
  (with **Rearrange** off), tap **Change** on any typed-place errand to open its
  place picker inline (type a new place, pick from history, **Clear** back to
  Choose a place, or **Cancel**).

Plans saved before v0.0.124 carry a `date`. One from an earlier date reads as
empty, as it did when plans reset at midnight; the first change drops the date.
Their visits have no `errandIds`, so they rule nothing out.

Visited, stop order, added stops, chosen places and place history are written
with the `NEARBY_DAY_ORIGIN` transaction origin, so they stay out of the undo
history and Undo keeps reverting list edits. When the distance filter is on but
no starting point is chosen, Trip stops still shows added and typed places.

The logic is in `src/lib/dayStops.ts` (`planDayStops`).

### Move errands (`->`)

Agreed 2026-11-26 (v0.0.157). `Move 1 Sharpie #loyolacrt -> #hawkerst` is done at
Loyola Crt and then at Hawker St. Code: `src/lib/moveLegs.ts`; tests:
`tests/move-legs.test.mjs`.

1. The item text is split on `->` or `→`. An arrow counts only with whitespace, or
   the start or end of the text, on both sides (`#a ->#b` is not a move).
2. The place hashtags (location tags and location-free tags such as `#errand`)
   between arrows form groups G₁ … Gₙ. Within a group they mean "any of these".
   Groups without a place tag are dropped; with fewer than two groups left the
   errand is ordinary. Without an arrow, several place tags still mean "any of these".
3. Other hashtags apply to the whole errand (pauses, categories).
4. Trip stops plans one leg per group, as an ordinary errand among that group's
   places (id `<item id>~legK`, shown as `(K/n) …`). Location-free legs use Choose a
   place, keyed by the leg id.
5. Leg k's stop must come at or after leg k−1's stop (the same stop is fine). After
   the normal plan and the dragged order, `orderMoveLegs` fixes each item's legs in
   turn: an out-of-order leg moves to the first later stop that covers it; failing
   that, a stop holding only that leg moves after the previous leg's stop; otherwise
   the leg goes to a repeat visit (`<key>~visitN`, "visit N") inserted after the
   previous leg's stop, or where its key sits in the dragged order if that is later.
   So `#a -> #b -> #a`, or `#a -> #b` with `#b -> #a`, visits A twice.
6. Progress is trip state: `nearby-day.legs[itemId]` = legs done. Done ✓ on the
   active leg advances it; on the last leg it ticks the item and clears progress.
   Undo leg steps back one. Progress is capped at n−1, kept out of Undo, and cleared
   by New trip. Ticking the item in a list finishes every leg.
7. Later legs are greyed with what they wait for (the previous leg's stop, "choose a
   place", or "blocked" when the previous leg is unavailable). Visited ✓ records only
   active legs, so a place is never ruled out for a leg that was still waiting. A
   repeat visit records its visit under the place's own key.
8. Coverage counts an item as covered only when every remaining leg is planned. Top
   pills, Matched tasks and Alternatives still treat the item as one errand.

### Design choice (2026-11-22): three separate kinds of places

The app deliberately keeps three separate kinds of places:

| Kind | Where it comes from | Coordinates | Matches hashtags | Stored in |
|---|---|---|---|---|
| **Catalogue and suburbs** | Bundled data (`src/lib/locations/*.json`, suburb centres) | Yes | Yes, e.g. `#coles` | App bundle |
| **Saved locations** | The Locations (map-pin) screen: name, coordinates, hashtags | Yes | Yes, the hashtags you give it | `custom-locations` |
| **Typed places** | "Where will you do this?" and "Add as your own place" | No, just a name | No | `errand-places` (per errand), `errand-place-history` (per hashtag), `nearby-day.added` |

Typed places are plain text with unified name matching:

- Each errand remembers the name you gave it. Each location-free hashtag keeps its
  own most-recent-first history of names (up to 30). The picker suggests that
  hashtag's history first (with Forget `×`), followed by current Trip stops,
  your saved custom locations, and places used under other hashtags.
- Place names match ignoring capitalisation, punctuation and extra spaces (so
  `Hawker St`, `hawker st` and `Hawker St.` all resolve to the same stop).
- If a typed place matches the normalized name of a stop already in Trip stops
  (or any of your saved custom locations), it merges into that single stop and
  uses the saved location's coordinates, address and **Directions ↗** link while
  keeping the inline **Change** button on the typed errand.
- A typed place with no matching saved location has no distance, ignores the
  radius, and links to a Google Maps *search* for the name.

## Database format and initial coverage

The pre-recorded catalogue is **`src/lib/locations/melbourne.json`**, formatted JSON
that can be edited by hand. It is bundled with the frontend, so lookups work offline
and do not need a running map API or an API key. Edit this file and rebuild/deploy to
update the catalogue on every device. The original seed had 421 locations:
43 Kmart, 177 Coles and 201 Woolworths/Metro in the original supermarket catalogue.
The catalogue now has **4,787 locations**. The chain expansion checks all 323 original
brand tags, consolidating aliases into 316 brand identities. Officeworks was subsequently added as a new brand,
with 44 active locations inside the metropolitan boundaries. BIG W adds 19 Melbourne
branches, including Epping and Queen Victoria Village (QV). The catalogue also includes
16 Scorptec/Centre Com/CPL/MSY branches matching `#pcparts`, four MUJI branches
and eight DAISO branches. MUJI Highpoint/Knox use labelled shopping-centre pins;
PC retailers use verified street addresses with labelled suburb fallbacks where needed.
MSY Dandenong South is excluded while its official locator lists it closed for renovation.
It uses AllThePlaces
chain exports, official retailer locators and public directories at 14 Melbourne
shopping centres. Per-brand sources, counts and unresolved coverage are recorded
in `docs/retail-chain-coverage.json`. This report distinguishes brands with
additional sources from brands still limited to directory listings. Neither status
is a guarantee that every current branch is included or still open.

Every imported point is checked against the official boundaries of Melbourne's
31 metropolitan councils, including Mornington Peninsula and Yarra Ranges.
Regional branches outside these boundaries are excluded. Verified suburb addresses
can supply a labelled approximate point when a source coordinate is missing or
incorrect. Store points may not be parking or entrance locations.

The distance model uses these recorded points with an inclusive radius boundary;
it does not calculate distance to a suburb or shopping-centre boundary. Coordinate
validation checks geographic bounds and finite numbers, not decimal-place counts
or accuracy within 10 metres. Approximate suburb and centre points remain valid
inputs. GPS supplies a saved position when requested, with no continuous tracking
or age-based expiry; its reported accuracy does not change the radius calculation.
Starting-location tags do not restrict destination matching. Saved suburb choices
are separate preferences, while custom starting points use a flag on their
destination record. Bundled shopping centres need an enabled custom record to
serve as saved selectable starting points.

The Svelte screen imports this JSON as a module. Vite parses the JSON during the
build and bundles the resulting data into frontend JavaScript; the browser does
not separately fetch or call `JSON.parse` on the catalogue. Updating the file updates
the development app; deployed clients need a rebuilt release.

Each entry looks like this (illustrative, not an extra store):

```json
{
  "id": "my-chain-my-branch",
  "name": "My Chain — My Branch",
  "tags": ["mychain", "supermarket"],
  "latitude": -37.8136,
  "longitude": 144.9631,
  "address": "Street, suburb, postcode",
  "source": "https://example.com/store-locator"
}
```

Use unique stable IDs, numeric coordinates and lowercase tags without `#`.
`address` and `source` are optional. The app accepts arbitrary tags, so pharmacies,
post offices, other chains and locations outside Melbourne can use the same format.
The location validation regression test checks the actual catalogue.
An optional `coordinateAccuracy` is `store`, `shopping-centre` or `suburb`.
Shopping-centre records also have a `centre` name. The screen labels centre points
and approximate suburb points. For a suburb fallback, directions use the store's
address when supplied, so Google Maps can resolve the destination.

Refresh directory and hardware records using `scripts/update-melbourne-retail.py`
with Python 3, `requests` and `shapely` installed. It preserves the original records
and manual additions, replaces its previously collected records, and writes only
after all sources have succeeded and IDs are validated. `--source-cache <directory>`
can reuse downloaded directory HTML and hardware GeoJSON snapshots.

Refresh chain snapshots with Python 3, `requests` and `shapely`:

```sh
python3 scripts/update-melbourne-chains.py --source-cache /path/to/source-cache
```

`scripts/retail-chain-sources.json` records the original inventory, source URLs and
search attempts. `scripts/retail-chain-facts.json` preserves the selected public
locator and directory facts used by this import; `--additional-facts` can replace
that supplementary snapshot. The collector preserves manual records, replaces its
own records, merges aliases and nearby duplicate branches, and regenerates the
coverage report. Source failures appear in the report; inspect it before publishing
a refreshed catalogue. Directory-only brands need further verified locator data.

Officeworks comes directly from its official active-store locator API, filtered by
Victorian addresses and the same metropolitan boundaries. Its catalogue tag is
`officeworks`; all 44 imported branches have store coordinates. The collector saves
`officeworks-official.json` in the source cache. Remove that cached file to fetch
a fresh active-store list on the next run.

BIG W's 19 Melbourne branches use store coordinates and addresses from the complete
178-store snapshot embedded in its [official Epping store page](https://www.bigw.com.au/store/0398/BIG-W-Epping),
retrieved on 2026-10-18. All Victorian points were checked against the same 31 council
boundaries; nine regional stores are excluded. The selected records are preserved in
`scripts/retail-chain-facts.json`, so chain refreshes retain the `bigw` hashtag and
locations. Recheck the [official locator](https://www.bigw.com.au/store-finder) when
refreshing that snapshot.

## Sources and collection

Northland and Emporium entries come from their public
[Northland directory](https://www.northlandsc.com.au/shopping) and
[Emporium directory](https://www.emporiummelbourne.com.au/shopping), retrieved
on 2026-09-30. Only currently linked directory entries are included: embedded
website data also contains unpublished entries, which are excluded. Only business
names, addresses, source links and the centres' published coordinate facts are
recorded; no descriptions, images or opening hours are copied. The centre coordinate
is shared by its businesses and is not an individual shop or entrance pin.

Bunnings and Mitre 10 entries come from the
[AllThePlaces downloads](https://alltheplaces.xyz/), using store-locator point
coordinates and retaining official branch source URLs. These downloads are CC0;
this licence does not apply to separately sourced shopping-centre directory facts.
No suburb-centre fallback or Google Maps API was needed for these additions.

The separate starting-point catalogue, **`src/lib/locations/melbourne-suburbs.json`**,
contains 549 official bounded suburbs/localities with land inside Melbourne's 31
metropolitan councils, including the Mornington Peninsula and Yarra Ranges. It is
independent of retail coverage and works offline. Names and approximate centres
are derived from [Vicmap Admin locality boundaries](https://discover.data.vic.gov.au/dataset/vicmap-admin-locality-polygon-aligned-to-property)
and local government boundaries, retrieved on 2026-09-30. This is official bounded
locality coverage; informal neighbourhood names are not included. Coordinates are
polygon centres, falling back to an interior point for irregular boundaries.
Derived from Vicmap Admin, © State of Victoria (Department of Transport and Planning),
licensed under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/).

To refresh suburb data, run `scripts/update-melbourne-suburbs.py` with Python 3,
`requests` and `shapely` installed (collection tools only; not app dependencies).
The script fetches all matching official boundaries, excludes shared boundary lines,
and writes the compact name/coordinate catalogue. No boundary polygons are bundled.

The catalogue was collected on 2026-09-30. Kmart and Woolworths entries come from
[AllThePlaces](https://alltheplaces.xyz/), whose downloadable data is released under
[CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/). Dataset URLs are in the
JSON metadata. Their locations originate from retailer store locators. A Kmart
redirect produced two identical Chirnside Park entries; the duplicate was removed.

The initial AllThePlaces Coles export had incomplete supermarket coverage because
its nearby-store queries included liquor stores. Coles entries were supplemented
from the public [Coles store locator](https://www.coles.com.au/find-stores) API with
82 supermarket-only queries across Melbourne, collecting by stable store ID and
filtering to the stated coverage. Every record retains a source URL. These Coles
location facts are separately sourced from Coles; the CC0 notice applies to the
AllThePlaces source data. Liquorland, First Choice and petrol stations are excluded.

Collection was a one-off research task. The app does not scrape or update store
locations automatically. Periodically check new stores, closures and changed
coordinates against the retailers' own locators. Retrieval date does not imply
that every AllThePlaces record was individually verified on that date.

## Personal locations, backups and privacy

**Locations** lets you add, edit and delete custom places with a name, coordinates,
optional address and one or more matching hashtags. You can copy coordinates from
the selected starting point. Flip between **Form** and **Text** at the top of
**Locations** to view, copy, edit or paste all your custom locations in a plain-text
key-value block format (`Name:`, `Tags:`, `Coords:`, optional `Address:` and
`Starting point: yes`, separated by blank lines). Tap the reload icon button to
merge your edits into your saved locations (adding new entries and updating matching
names in one undoable transaction without deleting other saved locations). Custom
locations use `custom-` IDs and are stored per entry in the user's Yjs document.
They sync across devices, support application Undo, and are included in commits
and JSON backups as `customLocations`.

The bundled public catalogue is not duplicated into each user's backup. Merge
imports retain existing custom locations; replace imports restore the custom
locations in the backup. Replacing with an older backup without `customLocations`
clears existing custom locations (and can be undone). Use updated clients for
export/import: older app versions do not preserve this new backup field.

Any personal location can also be designated as a possible starting point. Under
**Locations**, add or edit the place and turn on **Available as a starting point**.
After saving, its name appears as a pill beside the predefined suburbs; tap that
pill to start there. The toggle defaults to off, including for older saved places.
Enter a name, latitude, longitude and matching hashtags to create a place anywhere
in the world; neither GPS nor a local suburb catalogue is required. The place
remains available as an errand destination whether the toggle is on or off.
The starting point's hashtags do not filter destinations; tasks' hashtags and the
radius determine matches. Editing the selected place updates its name and
coordinates. Turning off its toggle or deleting it clears the active starting
point. These actions support Undo, backups, historical views and cross-device sync.

The last starting location (GPS, suburb or custom place) is saved in your Yjs document, persisted
offline, and synced to your other signed-in devices. Returning to the screen restores
it, including updates synced while the screen is open. Coordinates, source, label,
GPS accuracy and update time are stored together. The screen displays when it was
last updated; a saved GPS point is labelled **Last GPS location**.

GPS is requested only on a button press. It is a one-time fix with an update button;
choosing a suburb or custom place also replaces the saved starting point. A denied or failed GPS
request keeps the previous location. Starting locations are included in JSON backups,
commits and Undo. Historical views cannot update the saved point. A replace import
of an older backup without a starting location clears it; a merge preserves it.
Browser GPS
usually requires HTTPS or localhost. Permission denial and timeout leave the manual
starting-location option available. The app makes no background location requests.
