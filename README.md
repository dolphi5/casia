# CASIA — Complete Amtgard Sign In Application

Kiosk sign-in for Amtgard park days and events. A static page that talks to the ORK through [jsork](https://github.com/kenwalker/jsork), plus two PHP files: `waiver.php` checks waivers against the Polaris Jotform server-side, and `log.php` keeps a shared activity log for all devices.

## Shared log

`log.php` stores every device's log entries in the site's MySQL database, so each site (test and live) has its own. Officers only, same ORK check as `waiver.php`. Devices queue entries while offline and send them later.

## Self sign-in links

`signin.php` keeps self sign-in links in the site's MySQL database. Players can only read a link's title and add one request per player (500 per link); everything else needs an officer's ORK session.

A weekly link (Maintenance → Weekly, event setups only) never expires. It takes the setup occurrence's weekday and times, opens only in that window each week (server time, America/Chicago), and stamps each request with that night's date, so one request per player per night. Its maker can Pause and Resume it. To credit a night: Setup → "Add a date to this event" for that night, Save, pick it in Maintenance, then Load requests.

## Deleting events

The ORK doesn't record which app made an event, so `event.php` keeps the IDs of events this site created in its MySQL database. Setup shows "Delete this event" only for those. If the event has sign-ins (ORK attendance, or requests on any of its links, even closed ones), it deletes nothing and shows a warning. It also refuses an event with more than one occurrence, and the ORK refuses if the officer lacks the grant. Deleting also closes the event's open links.

## Offline mode

For a site with no internet. With internet, tick Setup → "Offline mode" and Save on each device that will run the kiosk, in the browser it will use (not a private window). Saving downloads the kingdom's player roster (persona, park, ORK waiver flag, suspended; no legal names), the classes and parks, and each unwaivered player's Jotform status (`waiver.php` checks the whole roster in one call, so the device never holds waiver data). It also registers `sw.js`, which serves the saved app files when the network fails, so the tab can be closed and reopened offline.

Offline, the kiosk keeps each sign-in in `casia.queue` with its own setup (a park sign-in is dated the day it's made). Players with no waiver still sign in, marked "no waiver found", and are told to see an officer. A visitor not in the roster signs in by name; a new player fills in the usual form and the account is made at upload. There are no levels or credit totals, Log out is hidden, and leaving the kiosk needs internet because the ORK checks the password.

Back online: CASIA → password → Maintenance → "Offline sign-ins on this device" → Load into Bulk add, check the rows, Add all. Add all makes the new players' accounts, skips anyone already signed in (so several devices can upload), and looks up each unwaivered player's Jotform waiver with the kiosk's rules. A sign-in leaves the device only once it's in the ORK. Unticking Offline mode in Setup removes the download and `sw.js`, but not unsent sign-ins.

## Server keys (setup, once per site)

Create a MySQL database for the site in hPanel (one each for test and live; tables are created on first use). Then create `casia-config.php` one folder **above** the web root (on Hostinger: next to `public_html`, not inside it). Never commit it. Hostinger doesn't back up that folder, so keep these values in a password manager, and keep all data in MySQL.

```php
<?php return ['ork_key' => 'KEY-FROM-THE-ORK-ADMINS', 'jotform_key' => 'YOUR-READ-ACCESS-KEY',
  'kingdom_id' => 0, // this site's ORK KingdomId (Polaris)
  'db_name' => 'DATABASE', 'db_user' => 'DATABASE-USER', 'db_pass' => 'DATABASE-PASSWORD'];
```

`ork_key` lets the server through ORK's bot filter, and both PHP files need it. If a leak is suspected, tell the ORK admins at once.

All PHP files except the public parts of `signin.php` only answer callers with a live ORK session that holds an officer grant for `kingdom_id` or one of its parks (or an ORK admin). `waiver.php` returns just found / not found.

## Run

```
php -S localhost:8000      # in this folder; needs the mbstring and curl extensions
```
Open http://localhost:8000. There is no build step. Any PHP host works.

Test: `node test.mjs` and `php test-waiver.php`

## Flow

1. The PM logs in with their ORK account.
2. A park-only officer (ORK Park grant, no Kingdom/admin grant) goes straight to a park day at their park, dated today, 1 credit; Maintenance → Setup changes it. Everyone else gets Setup: Park day (park ID) or Event (kingdom event + occurrence), date, credits per sign-in. Setup → "Create a new event" makes the event (run by the kingdom or a park) and its one occurrence in the ORK, using the officer's create grant. "Add a date to this event" adds an occurrence to an existing event (a weekly event's next night), copying the latest occurrence's times, place, price and links; the ORK needs a create grant on that event.
3. Kiosk loop: search name → already signed in? → waivered in ORK?
   - If not waivered, look up the Jotform waiver. If found, set the ORK flag (PM's kingdom only). If not found, show the waiver form and look again after submit.
   - Then pick a class → attendance added → reset after 5 s.
   - "I'm new" creates the ORK player in the park chosen on the form (the officer's kingdom only; defaults to the park day's park, else the PM's), after checking the username isn't taken (the ORK would quietly add a suffix). With an email, CASIA calls `Authorization/ResetPassword`, which emails a 24-hour temporary password. Without one, CASIA makes a random password and shows it on the kiosk for a minute, with a Done button. The ORK has no "change on next login" flag, so the player is only asked to change it.
4. Maintenance (re-enter the PM password): attendance history with Remove, this device's log, Setup, Log out.
5. Self sign-in (replaces the Google Form): Maintenance → "Make a link for the current setup" gives a `?join=` link, open until the end of the next day (park day) or three days past the start (event). Players search their name and pick a class on their own phone; nothing reaches the ORK. With Maintenance on the same park day or occurrence, the officer taps "Load requests" (fills Bulk add with the ORK name and waiver flag), then "Add all to ORK". Bulk add also takes rows pasted from the old Google Sheet (Timestamp, Name, Persona, Class, Park), park days only; each goes to the date on its row.
6. Awards tab (needs no setup): bulk add awards, one `Amtgard Name, Award, Level, Note` per line (commas or tabs), with one Date, Given by and Given at (the kingdom or one of its parks) for the batch. Check list matches each player and award and reads their ORK awards; the Check column notes a ladder level that isn't their next one, and a blank level gets the next one. Players from other kingdoms are skipped. Custom awards are entered in the ORK.

## First-run checklist (not verifiable without a PM login)

- [ ] `Player/UpdatePlayer` with only `Waivered` + `Active` leaves other profile fields unchanged. Try it on a test player first.
- [x] Park attendance with `EventCalendarDetailId: 0` shows as a normal park day in the ORK UI. (Confirmed 2026-10-28, Ethereal Tides.)
- [ ] `Attendance/RemoveAttendance` removes an event attendance row, not just park rows.
- [ ] `Player/CreatePlayer` returns the new MundaneId in `Detail` (if not, the app falls back to a search).
- [ ] `Authorization/ResetPassword` emails the new player (fails if the ORK's outbound mail is off).
- [ ] A new player with no email can log in with the password the kiosk showed.

## Future

- Pre-paid list import: a CSV of pre-registered players; anyone on it skips sign-in/check-in.
- Bulk credit update for an event (ORK has no update call, so it would be remove + re-add).
