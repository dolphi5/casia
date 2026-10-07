# CASIA — Complete Amtgard Sign In Application

Kiosk sign-in for Amtgard park days and events. A static page that talks to the ORK through [jsork](https://github.com/kenwalker/jsork) and checks waivers against the Polaris Jotform.

## Run

```
python -m http.server 8000      # in this folder
```
Open http://localhost:8000. Any static host (GitHub Pages, Netlify) works too; there is no build step.

Test: `node test.mjs`

## Flow

1. The PM logs in with their ORK account.
2. Setup: Park day (park ID) or Event (kingdom event + occurrence), date, credits per sign-in, Jotform API key (read access).
3. Kiosk loop: search name → already signed in? → waivered in ORK?
   - If not waivered, look up the Jotform waiver. If found, set the ORK flag (PM's kingdom only). If not found, show the waiver form and look again after submit.
   - Then pick a class → attendance added → reset after 5 s.
   - "I'm new" creates the ORK player in the PM's park. They set a password with ORK's "Forgot password".
4. Maintenance (re-enter the PM password): attendance history with Remove, this device's log, Setup, Log out.

## First-run checklist (not verifiable without a PM login)

- [ ] `Player/UpdatePlayer` with only `Waivered` + `Active` leaves other profile fields unchanged. Try it on a test player first.
- [ ] Park attendance with `EventCalendarDetailId: 0` shows as a normal park day in the ORK UI.
- [ ] `Attendance/RemoveAttendance` removes an event attendance row, not just park rows.
- [ ] `Player/CreatePlayer` returns the new MundaneId in `Detail` (if not, the app falls back to a search).
- [ ] ORK "Forgot password" emails the new player.

## Future

- Pre-paid list import: a CSV of pre-registered players; anyone on it skips sign-in/check-in.
- Bulk credit update for an event (ORK has no update call, so it would be remove + re-add).
- Offline queue for bad park Wi-Fi.
