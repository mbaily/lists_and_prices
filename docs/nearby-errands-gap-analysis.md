# Nearby errands: cross-feature gap analysis

Status as of 2026-11-22 (app v0.0.123). Covers how Nearby's data sources
interact across the Nearby screen, with a focus on **Today's stops** (added in
v0.0.120–0.0.122). See [nearby-errands.md](nearby-errands.md) for the feature
and the "three kinds of places" design choice.

Data sources: items (todos, notes, named checkboxes), list-name hashtag
inheritance, completed lists, archived content, folders inside lists, calendar
and bills inclusions, tag and item pauses, checklist dismissals, location-free
hashtags, catalogue and suburbs, saved locations, starting point/filter/radius,
the day plan (`nearby-day`: visited, order, added), typed places
(`errand-places`) and place history (`errand-place-history`).

Views and behaviours: top Nearby pills, Matched tasks, Today's stops (Choose a
place, stop cards, Rearrange, Visited today), Alternatives, Paused errands, the
🚗 return link, backups, undo, the read-only history view and sync.

## Fixed in v0.0.123

- **No starting point hid Today's stops.** With the distance filter on and no
  starting point, the whole section was replaced by a message. It now still
  shows added and typed places; catalogue suggestions still need a start.
- **Undo included day-plan changes.** Visited, order, added stops, typed places
  and place history now use the `NEARBY_DAY_ORIGIN` transaction origin and are
  excluded from undo, so Undo always reverts the last list edit.

## Changed in v0.0.124

Today's stops became **Trip stops** with no time basis (see
[nearby-errands.md](nearby-errands.md#trip-stops)). Visits rule a place out
only for the errands open when you left; New trip replaces the midnight reset.
This settles **G** (nothing is per day any more) and **H** (Visited again ✓ on
a return visit moves its errands to Unavailable). The "day boundary is local
midnight" minor item no longer applies. B still applies: the trip is still one
Yjs value.

## Next to fix (agreed in principle, not started)

- **A. Merge restore overwrites today's plan.** `importBackup(…, 'merge')`
  replaces `nearby-day` with the backup's plan, wiping today's plan if the
  backup is from another day. Merge should leave the day plan alone.
- **B. Concurrent day-plan edits can be lost.** `nearby-day` stores the whole
  plan as one value, so offline edits on two devices are last-writer-wins.
  Store visited, order and added as separate Yjs entries.
- **C. Alternatives lose places after adding a stop.** Adding Coles B removes
  Coles A from Alternatives entirely, because added stops take their errands
  first and `planDayStops` filters the other stops down to untaken errands.
  Alternatives should list every other matching place.
- **D. Returning from a list resets Nearby.** The Rearrange toggle and scroll
  position are lost when you open an errand and come back.

## Decisions needed (with current leanings)

- **E. Top pills ignore the day plan.** They still show errands at places
  marked Visited and ignore typed places. *Leaning: make pills follow Today's stops.*
- **F. No tick boxes on stop cards.** Completing an errand needs Matched tasks.
  *Leaning: add tick boxes to stop cards.*
- ~~**G. Typed places persist across days.**~~ Settled in v0.0.124. The day plan resets at midnight, but
  an errand's typed place stays until changed. *Leaning: keep; document it.*
- ~~**H. A return visit can't be dismissed for today.**~~ Settled in v0.0.124. A visited place that is
  the only match stays as a return visit. *Leaning: add a "Not today" action.*
- **I. Notes never complete.** A note with a place hashtag keeps generating a
  stop every day until dismissed (pre-existing behaviour). *Leaning: leave.*

## Minor, accepted for now

- An errand with a typed place that later gains a real place tag (`Cash #bank
  #coles`) still goes to the typed place.
- `errand-places` entries for deleted items are never cleaned up.
- The day boundary is each device's local midnight; devices in different time
  zones can disagree.
- Merge restore replaces a hashtag's place history rather than combining it.
- `nearby-errands-math.*` and `nearby_errands_mathematical_specification_library.py`
  do not yet describe Today's stops.

## Checked and fine

Pause, dismiss, complete and untick keep an errand's typed place and bring it
back correctly. Moving items between lists or folders keeps places. Renaming a
list to drop a location-free hashtag stops typed places applying. Editing or
deleting a saved location used as an added stop falls back to its id or name.
Calendar and bills rows accept places, group correctly and open their source
item. All Today's stops controls are disabled in the read-only history view.
Nothing outside the Nearby screen (TUI, server, task API) reads this data.
