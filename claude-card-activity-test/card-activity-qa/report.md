# Card activity (part 4): tester QA browser test

## Checks
- Owner saved "Rohan 8-week plan" → "Rohan 12-week plan", assigned Ravi Agent, close 2027-01-15; then reassigned to Asha Owner, close 2027-02-01 (saved in the database)
- Owner pressed Mark as Won, Reopen card, Mark as Lost in the form (status won → open → lost in the database); lost reason then set to "timing" as the owner (SQL: no screen for it)
- Rohan 12-week plan: Activity shows, newest first: Asha Owner Owner changed why it was lost to: Not the right time / Asha Owner Owner marked the card lost / Asha Owner Owner reopened the card / Asha Owner Owner marked the card won / Asha Owner Owner gave the card to Asha Owner (was Ravi Agent) / Asha Owner Owner changed the expected close date from Jan 15, 2027 to Feb 1, 2027 / Asha Owner Owner renamed the card from “Rohan 8-week plan” to “Rohan 12-week plan” / Asha Owner Owner gave the card to Ravi Agent / Asha Owner Owner set the expected close date to Jan 15, 2027 / Asha Owner Owner added the card. Stage moves filter: lost, reopened, won; Edits: the 6 edit lines; Calls: empty
- Owner, Opportunity board: card menu → Mark as lost → "Too expensive" (status lost, reason price); then Move to → Replied (status open)
- Owner, Contacts: tag VIP added then removed (Tags tab), name Kavya Iyer → Kavya R. Iyer and phone changed (Details), two notes added and one deleted (Notes tab, hover → bin); the remaining note edited as the owner (SQL: no edit button)
- Scheduled job (/api/automations/cron) ran "Hot lead tagger": Kavya got the tag Hot lead and the card "Kavya auto renewal" was added; both audit entries carry actor_kind automation and the automation's name
- Owner: Make client (POST /api/coaching/clients, package "12-week Fat Loss", as the screen sends it) → Kavya's card status won
- Kavya R. Iyer, owner: Activity shows all 18 lines in order: Asha Owner Owner moved the card from Replied to Won / Asha Owner Owner marked the card won / Asha Owner Owner made them a coaching client: 12-week Fat Loss / Automation: Hot lead tagger added the tag Hot lead / Asha Owner Owner edited a note / Asha Owner Owner deleted a note / Asha Owner Owner added a note / Asha Owner Owner added a note / Asha Owner Owner changed the name from Kavya Iyer to Kavya R. Iyer / Asha Owner Owner changed the phone number from +919811600001 to +919811600009 / Asha Owner Owner removed the tag VIP / Asha Owner Owner added the tag VIP / Asha Owner Owner moved the card from Lost to Replied / Asha Owner Owner reopened the card / Asha Owner Owner moved the card from New to Lost / Asha Owner Owner marked the card lost: Too expensive / WhatsApp 2 messages, last reply from Asha Owner at 4:58 AM / System created the card from a WhatsApp message; the edited and the deleted note texts show in boxes; filters: {"stage":6,"edit":6,"note":4,"message":1,"call":0}
- Kavya auto renewal (made by the automation): its oldest line is "Automation: Hot lead tagger created the card"; all lines: Asha Owner Owner made them a coaching client: 12-week Fat Loss / Automation: Hot lead tagger created the card / Automation: Hot lead tagger added the tag Hot lead / Asha Owner Owner edited a note / Asha Owner Owner deleted a note / Asha Owner Owner added a note / Asha Owner Owner added a note / Asha Owner Owner changed the name from Kavya Iyer to Kavya R. Iyer / Asha Owner Owner changed the phone number from +919811600001 to +919811600009 / Asha Owner Owner removed the tag VIP / Asha Owner Owner added the tag VIP / WhatsApp 2 messages, last reply from Asha Owner at 4:58 AM
- Owner, Settings → Activity log: entries by "Automation: Hot lead tagger" (not "System")
- "Bulk history card" (61 entries, 60 written in one transaction with the same timestamp): first page 50 lines and a "Show older" button (hand cursor); pressing it shows a shimmer (no text) while the next page loads, then all 61: values ₹1,060 down to ₹1,001 each exactly once, then "added the card"; the button goes away
- Phone (390px, light, viewer): "Show older" is 260x44; tapping it shows all 61 lines; nothing scrolls sideways
- Viewer opens Kavya R. Iyer and sees all 18 lines, the automation's included
- Agent: Coaching renewals shows only their own card ("Ravi own renewal", whose history they can open); "Private renewal" and "Bulk history card" are not on the board and Kavya isn't on the Opportunity board; asking the database for those cards' history directly answers "Card not found" with no rows
- Agent and viewer: /settings?tab=activity shows no activity log, and GET /api/account/activity answers 403
- Network: opening the Activity tab made 1 card_activity call; 20 s idle made 0 more (other /api/data calls while idle: 0)
- A server error on the history shows "Couldn't load this card's history." and a Try again button (hand cursor); Try again loads all 18 lines
- Network dropped on the history call: after 5 s the error with Try again shows
- Spanish strings in the phone layout (390px): chips (Todo, Cambios de etapa, Ediciones, Notas, Llamadas, Mensajes), every line, Open chat and footer swapped in; nothing overflows its box and nothing scrolls sideways (the chip row scrolls on its own, as designed)
- Uncaught page errors in the run: 0

## Findings
- Low: a changed lost reason shows only the new reason ("changed why it was lost to: Not the right time"), not old → new as the spec asks for edits; and no screen can change a lost reason on a custom board (only SQL here)

## Notes
- Rohan 12-week plan, owner, All: Asha Owner Owner changed why it was lost to: Not the right time | Asha Owner Owner marked the card lost | Asha Owner Owner reopened the card | Asha Owner Owner marked the card won | Asha Owner Owner gave the card to Asha Owner (was Ravi Agent) | Asha Owner Owner changed the expected close date from Jan 15, 2027 to Feb 1, 2027 | Asha Owner Owner renamed the card from “Rohan 8-week plan” to “Rohan 12-week plan” | Asha Owner Owner gave the card to Ravi Agent | Asha Owner Owner set the expected close date to Jan 15, 2027 | Asha Owner Owner added the card
- Cron answer: {"processed":1,"expired":0,"requeued":0,"coaching":{"sent":0,"failed":0,"reminded":0}}
- Automation-made audit entries: [{"action":"tag_added","record_table":"contacts","actor_user_id":null,"actor_kind":"automation","actor_label":"Hot lead tagger"},{"action":"create","record_table":"deals","actor_user_id":null,"actor_kind":"automation","actor_label":"Hot lead tagger"}]
- Kavya R. Iyer, owner, All: Asha Owner Owner moved the card from Replied to Won | Asha Owner Owner marked the card won | Asha Owner Owner made them a coaching client: 12-week Fat Loss | Automation: Hot lead tagger added the tag Hot lead | Asha Owner Owner edited a note | Asha Owner Owner deleted a note | Asha Owner Owner added a note | Asha Owner Owner added a note | Asha Owner Owner changed the name from Kavya Iyer to Kavya R. Iyer | Asha Owner Owner changed the phone number from +919811600001 to +919811600009 | Asha Owner Owner removed the tag VIP | Asha Owner Owner added the tag VIP | Asha Owner Owner moved the card from Lost to Replied | Asha Owner Owner reopened the card | Asha Owner Owner moved the card from New to Lost | Asha Owner Owner marked the card lost: Too expensive | WhatsApp 2 messages, last reply from Asha Owner at 4:58 AM | System created the card from a WhatsApp message
- Kavya auto renewal, owner, All: Asha Owner Owner made them a coaching client: 12-week Fat Loss | Automation: Hot lead tagger created the card | Automation: Hot lead tagger added the tag Hot lead | Asha Owner Owner edited a note | Asha Owner Owner deleted a note | Asha Owner Owner added a note | Asha Owner Owner added a note | Asha Owner Owner changed the name from Kavya Iyer to Kavya R. Iyer | Asha Owner Owner changed the phone number from +919811600001 to +919811600009 | Asha Owner Owner removed the tag VIP | Asha Owner Owner added the tag VIP | WhatsApp 2 messages, last reply from Asha Owner at 4:58 AM
- Phone, Show older: 260x44
- Phone, bulk card Activity, under 44x44: none
- Agent card_activity(Private renewal): data=null error=Card not found
- Agent card_activity(Kavya R. Iyer): data=null error=Card not found
- Agent card_activity(Bulk history card): data=null error=Card not found
- agent GET /api/account/activity: 403
- viewer GET /api/account/activity: 403
- Idle 20 s on the Activity tab: card_activity calls 1 → 1; all /api/data calls 16 → 16
- Network dropped: error shown=1, shimmer=0, page errors=[]
- Spanish swap on the phone: {"over":[],"wide":0,"list":0,"doc":0}

## Screenshots
| # | File | Page | What it shows |
|---|---|---|---|
| 1 | 01-owner-rohan-edit.png | /boards?board=10bd24e0-fd3d-4ed8-9ae4-dbfc6d6d664a | Asha Owner (owner): Deal form: title Rohan 12-week plan, assigned to Ravi Agent, close date 15 Jan 2027 |
| 2 | 02-owner-rohan-activity-light.png | /boards?board=10bd24e0-fd3d-4ed8-9ae4-dbfc6d6d664a | Asha Owner (owner): Rohan 12-week plan, Activity (light): lost reason, lost, reopened, won, reassigned, close date, rename, assigned, added |
| 3 | 03-owner-rohan-filter-stage.png | /boards?board=10bd24e0-fd3d-4ed8-9ae4-dbfc6d6d664a | Asha Owner (owner): Stage moves: lost, reopened, won only |
| 4 | 04-owner-kavya-activity-all.png | /boards | Asha Owner (owner): Kavya R. Iyer, Activity, All (top): client, won, automation tag, notes |
| 5 | 05-owner-kavya-activity-all-bottom.png | /boards | Asha Owner (owner): Kavya R. Iyer, Activity, All (scrolled): contact edits, tags, lost/reopen, WhatsApp line, created |
| 6 | 06-owner-kavya-filter-edits.png | /boards | Asha Owner (owner): Edits: client, automation tag, name, phone, tags |
| 7 | 07-owner-auto-card-activity.png | /boards?board=10bd24e0-fd3d-4ed8-9ae4-dbfc6d6d664a | Asha Owner (owner): Kavya auto renewal: "Automation: Hot lead tagger created the card" (and Kavya's contact history) |
| 8 | 08-owner-settings-activity-automation.png | /settings?tab=activity | Asha Owner (owner): Settings activity log: entries by "Automation: Hot lead tagger" |
| 9 | 09-owner-bulk-show-older.png | /boards?board=10bd24e0-fd3d-4ed8-9ae4-dbfc6d6d664a | Asha Owner (owner): Bulk history card: 50 lines, then the Show older button |
| 10 | 10-owner-bulk-older-loading.png | /boards?board=10bd24e0-fd3d-4ed8-9ae4-dbfc6d6d664a | Asha Owner (owner): Show older pressed: a shimmer under the list, no loading text |
| 11 | 11-owner-bulk-all-61.png | /boards?board=10bd24e0-fd3d-4ed8-9ae4-dbfc6d6d664a | Asha Owner (owner): Bulk history card: all 61 lines after Show older, ending with "added the card" |
| 12 | 12-viewer-phone-bulk-show-older.png | /boards?board=10bd24e0-fd3d-4ed8-9ae4-dbfc6d6d664a | Vik Viewer (viewer): Phone, light, viewer: Show older at the bottom of 50 lines |
| 13 | 13-viewer-kavya-activity.png | /boards | Vik Viewer (viewer): Viewer: Kavya R. Iyer Activity, all 18 lines |
| 14 | 14-agent-renewals-own-only.png | /boards?board=10bd24e0-fd3d-4ed8-9ae4-dbfc6d6d664a | Ravi Agent (agent): Agent: Coaching renewals shows only "Ravi own renewal" |
| 15 | 15-agent-own-card-activity.png | /boards?board=10bd24e0-fd3d-4ed8-9ae4-dbfc6d6d664a | Ravi Agent (agent): Agent: their own card's Activity |
| 16 | 16-agent-settings-no-activity-log.png | /settings?tab=activity | Ravi Agent (agent): Settings ?tab=activity: no activity log |
| 17 | 17-viewer-settings-no-activity-log.png | /settings?tab=activity | Vik Viewer (viewer): Settings ?tab=activity: no activity log |
| 18 | 18-owner-activity-load-failed.png | /boards | Asha Owner (owner): Server error: "Couldn't load this card's history." with Try again |
| 19 | 19-owner-activity-network-dropped.png | /boards | Asha Owner (owner): Network dropped on the history call: error + Try again after 5 s |
| 20 | 20-viewer-phone-es-strings.png | /boards | Vik Viewer (viewer): Phone: Spanish strings swapped into the Activity tab (chips, lines, footer) |
| 21 | 21-viewer-phone-es-strings-bottom.png | /boards | Vik Viewer (viewer): Phone: Spanish strings, scrolled to the footer |

Uncaught page errors: 0
