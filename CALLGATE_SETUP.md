# Automatic phone calls with CallGate (MediCare AI)

This document explains how MediCare AI calls a patient through the Android
phone running **CallGate**, when a doctor approves an appointment.

CallGate starts a normal cellular call from the phone SIM. It does **not** play
a recorded message. The patient hears the ring and sees the hospital number.

---

## 0. What the system does

1. A doctor approves an appointment.
2. Flask saves one row in `call_jobs` (one per appointment, never two).
3. A worker (or a short background thread) sends the job to CallGate.
4. CallGate starts the call on the phone SIM.
5. The result is saved: `initiated`, `failed` or `pending` (retry later).
6. The doctor sees the call state on the console and at `/calls`.

A successful HTTP answer from CallGate only means "call request accepted".
It does not prove that the patient answered.

**Keep the CallGate app open on the phone screen, unlocked.** Android blocks
an app from opening the call screen while the app is in the background.
CallGate 0.2.0 and 0.2.1 start a call with `startActivity`, so the app needs a
visible screen. With the app open, the call goes out. Use a charger and a long
screen timeout for the phone that makes the calls.

### Keep the call phone open all day

1. Charge the phone and keep the charger connected.
2. Open Android **Settings > About phone** and tap **Build number** 7 times to unlock Developer options.
3. In **Developer options**, turn on **Stay awake** (the screen stays on while charging).
4. Set **Settings > Display > Screen timeout** to the longest value.
5. Turn on **Screen pinning** (**Settings > Security**), open CallGate, tap the Recents button and pin the app.
6. Leave the CallGate screen that shows **ONLINE** in front.

Then every approved appointment makes the call, and the app stays in front.
If someone else uses the phone, the pin keeps CallGate open.

Where the settings are on common phones:

| Phone | Screen pinning | Stay awake |
|---|---|---|
| Stock Android / Motorola | Settings > Security > Screen pinning | Developer options > Stay awake |
| Samsung | Settings > Security and privacy > Other security settings > Pin windows | Developer options > Stay awake |
| Xiaomi / Redmi | Settings > Security status > Screen pinning (or Additional settings > Privacy) | Developer options > Stay awake |
| Realme / Oppo / OnePlus | Settings > Home screen and lock screen > Screen pinning | Developer options > Stay awake |
| Vivo / iQOO | Settings > Shortcuts and accessibility > Screen pinning | Developer options > Stay awake |

Also set the CallGate app to **no battery restrictions** (Settings > Apps > CallGate >
Battery > Unrestricted). On Xiaomi, Oppo, Vivo and Realme also turn on **Autostart**
for CallGate, or the system closes the app after a while.

**Quick check before a demo:** open CallGate, tap the test call from
`python scripts/test_callgate_call.py --to <number>` and wait two seconds.
The other phone must ring. `DELETE /calls -> 404` means the app is not in front.

The real fix would be inside the Android app: start the call with
`TelecomManager.placeCall()` instead of `startActivity()`. CallGate 0.2.1 does
not have it. That change needs an Android build and a signed APK.

---

## 1. Install and start CallGate on the Android phone

1. Install **CallGate** from its official source on the phone.
2. Open CallGate and start its HTTP server.
3. Set a **username** and a **password** in the CallGate server settings.
4. Keep the default port **8084** unless your setup needs another port.
5. Write down the phone screen message that says the server is **Online**.
6. Give CallGate the SIM permission and the "make phone calls" permission.

The API base URL has this shape:

```
http://PHONE_IP:8084/api/v1
```

The call endpoint is `POST /calls` with this JSON body:

```json
{ "call": { "phoneNumber": "+919876543210" } }
```

Authentication is HTTP Basic Auth with the CallGate username and password.

---

## 2. Find the Android phone IP address

Phone: **Settings -> Wi-Fi -> (your network) -> IP address**.

It looks like `192.168.1.15`.

Windows check (the phone and this PC must use the same Wi-Fi or hotspot):

```powershell
ipconfig
ping 192.168.1.15
```

---

## 3. Configure MediCare AI

Open `.env` in the project folder and set:

```ini
CALLGATE_ENABLED=true
CALLGATE_BASE_URL=http://192.168.1.15:8084/api/v1
CALLGATE_USERNAME=your-callgate-user
CALLGATE_PASSWORD=your-callgate-password
CALLGATE_TIMEOUT=15
CALLGATE_MAX_RETRIES=2
```

Optional settings:

| Key | Meaning | Default |
|---|---|---|
| `CALLGATE_RETRY_DELAY` | seconds before the next try | 5 |
| `CALLGATE_COUNTRY_CODE` | country code for the patient number | +91 |
| `CALLGATE_QUIET_START` / `CALLGATE_QUIET_END` | no automatic call in this window (24 h clock) | 21 / 8 |
| `CALLGATE_STUCK_MINUTES` | a job stuck this long returns to the queue | 10 |
| `CALLGATE_WORKER_INTERVAL` | worker polling time in seconds | 10 |
| `CALLGATE_SYNC_PROCESS` | `1` = call inside the approval request (debug only) | 0 |

Restart the Flask app after a change in `.env`.

Keep `.env` out of Git. It is already listed in `.gitignore`.

---

## 4. Test the network connection

```powershell
# 1. Can the PC reach the phone at all?
Test-NetConnection 192.168.1.15 -Port 8084

# 2. Does CallGate answer with the credentials?
$user = "your-callgate-user"
$pass = "your-callgate-password"
$pair = "${user}:${pass}"
$b64  = [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($pair))
Invoke-RestMethod -Uri "http://192.168.1.15:8084/api/v1" -Headers @{ Authorization = "Basic $b64" }
```

`TcpTestSucceeded : True` means the port is open.

If the port is closed: check that CallGate is running, that Windows and the
phone use the same Wi-Fi, and that the Windows network profile is **Private**
(public profiles block LAN traffic).

---

## 5. Make one test call

Replace the number with your own phone:

```powershell
$user = "your-callgate-user"
$pass = "your-callgate-password"
$b64  = [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes("${user}:${pass}"))
$body = '{"call":{"phoneNumber":"+919876543210"}}'
Invoke-RestMethod -Method Post -Uri "http://192.168.1.15:8084/api/v1/calls" `
  -Headers @{ Authorization = "Basic $b64" } `
  -ContentType "application/json" -Body $body
```

The phone must start the call. If it does not, CallGate does not have the
phone-call permission.

Test from the app: log in as admin, open **Call Log** (`/calls`) and press
**Send waiting calls**.

---

## 6. Migrate the database

```powershell
python migrations/run_migrations.py
```

This adds the `call_jobs` table (migration `007_call_automation.sql`).
It is safe to run more than one time.

---

## 7. Start the background worker

The worker sends waiting calls. The app also starts a short background thread
after each approval, so the worker is not strictly needed, but a worker is the
reliable way to keep sending after a retry or a restart.

Windows (PowerShell, in the project folder):

```powershell
python scripts/call_worker.py
```

One pass only:

```powershell
python scripts/call_worker.py --once
```

Linux:

```bash
python3 scripts/call_worker.py
# or as a service
nohup python3 scripts/call_worker.py > logs/call_worker.log 2>&1 &
```

---

## 8. Different networks (server and phone are not on the same Wi-Fi)

`scripts/call_worker.py` reads `call_jobs` from MySQL and calls CallGate over the
local network. It must run on a machine that can reach **both** the database and
the phone. That is the supported setup today.

Two things are **not** in place, and you should not assume they are:

1. The CallGate Android app does **not** poll a hosted MediCare AI website by
   itself. It only opens its local API on the phone.
2. There is no public `/api/calls/worker/next` endpoint for a remote call
   worker.

If the Flask app moves to a web host and the phone stays at home, you need one of
these, as a separate piece of work:

* a small companion app on the same PC that keeps a copy of the pending calls
  and posts them to CallGate, then reports the result back over HTTPS; or
* a private HTTPS tunnel from the hosted app to the phone worker (never expose
  port 8084 to the internet).

Until then, run the app where the worker can reach MySQL and the phone.

---

## 9. Enable automatic appointment calls

1. `CALLGATE_ENABLED=true` in `.env`.
2. Restart the Flask app.
3. Start the worker.
4. Open a doctor account, approve a pending appointment.
5. Open `/doctor` or `/calls`: a new call job appears with the status
   **Waiting to call**, **Calling now** or **Call started**.

A rejection never creates a call. A second approval never creates a second
call: the unique key `(appointment_id, call_type)` stops it.

---

## 10. Read the call log

* `/calls` - doctors see their own appointments, admins see all calls.
* `/api/calls` - JSON list for staff (no passwords in the answer).
* Admin only: **Queue again** puts a failed call back in the queue.
* Admin only: **Send waiting calls** sends the queue now.

Phone numbers are shown masked, for example `+9198****3210`.

---

## 11. Troubleshooting

| Symptom | Cause | Fix |
|---|---|---|
| `Cannot reach the CallGate phone: ConnectionError` | wrong IP, phone off, different Wi-Fi, Windows firewall | check `ping`, check the Wi-Fi, set the Windows network to Private |
| `CallGate rejected the username or password (HTTP 401)` | wrong Basic Auth values | copy the username and password again into `.env` |
| `CallGate did not answer within 15s` | phone busy or Wi-Fi slow | raise `CALLGATE_TIMEOUT` |
| Call job stays **Waiting to call** | worker not running, or quiet hours | start the worker; check `CALLGATE_QUIET_START/END` |
| Call job is **Failed** with an invalid number | patient phone is not a 10-digit Indian mobile | correct the patient record, then press **Queue again** |
| No call at all after approval | `CALLGATE_ENABLED=0` | set it to `true` and restart Flask |
| `200 OK` from CallGate but the phone never dials | Android blocks a call from a background app; CallGate 0.2.x starts the call with `startActivity` | keep the CallGate app open on the screen, unlock the phone, and try again |
| Call stops working after some hours | the phone locked, or the system cleared the app | open CallGate again; allow it in battery settings ("no restrictions") |
| Calls work on the PC but not on a cloud server | the cloud server cannot reach a private `192.168.x.x` address | see section 11 |

---

## 12. Network limit (important)

The Flask backend contacts the phone directly. This works only when both are
on the same local network.

If MediCare AI runs on a remote server (cloud, VPS, college server), that
server **cannot** reach `192.168.x.x`. The address is private and it stops at
the router.

Safe options:

1. **Run Flask on the same PC** that shares Wi-Fi with the phone (best for a
   demo or a single-hospital setup).
2. **Use a VPN** that puts the PC and the phone in one private network
   (for example Tailscale or WireGuard). Then `CALLGATE_BASE_URL` uses the VPN
   address of the phone.
3. **Reverse tunnel**: the phone connects out to a small relay, and the relay
   forwards the request. This needs extra software.

Never open the CallGate port to the public internet. Never forward port 8084
on the router. CallGate gives control of the SIM, so keep it on a trusted
network only.

Change the phone address only in `.env` (`CALLGATE_BASE_URL`). No Python
change is needed.

---

## 12a. Current setup on this PC

| Item | Value |
|---|---|
| CallGate local URL | `http://10.80.106.212:8084/api/v1` |
| CallGate username | `call` |
| CallGate password | in `.env` (`CALLGATE_PASSWORD`) - it is case-sensitive |
| Public URL `157.51.157.75:8084` | did not answer from this PC |

A wrong password gives `HTTP 401`. A correct password gives `HTTP 200`.
The phone IP changes when the phone reconnects to Wi-Fi. Check the CallGate
screen and update `CALLGATE_BASE_URL` when it changes.

## 12b. Call events (answered or not)

CallGate can post `call:ringing`, `call:started` and `call:ended` to a webhook.
MediCare AI accepts them at `/api/calls/webhook/<CALLGATE_WEBHOOK_SECRET>` and
updates the call row: **Ringing**, **Answered** or **Call ended**.

CallGate accepts only an `https://` webhook URL (or `http://127.0.0.1`).
A plain `http://10.x.x.x:5000` address is rejected with
`400 url must start with https://`. So on a local network without HTTPS the
call row shows **Phone accepted** only, and the answer state stays unknown.

To get real states, give the app a public HTTPS address (a tunnel such as
Cloudflare Tunnel, or nginx with a certificate) and register the webhook:

```powershell
$u = "call:YOUR-CALLGATE-PASSWORD"
$url = "https://YOUR-HTTPS-HOST/api/calls/webhook/YOUR-WEBHOOK-SECRET"
foreach ($ev in "call:ringing", "call:started", "call:ended") {
  Invoke-RestMethod -Method Post -Uri "http://10.80.106.212:8084/api/v1/webhooks" `
    -Headers @{ Authorization = "Basic " + [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($u)) } `
    -ContentType "application/json" -Body (@{ event = $ev; url = $url } | ConvertTo-Json)
}
```

## 12. Security notes

* Credentials stay in `.env` and are used only on the server.
* No CallGate setting is sent to the browser.
* Only a signed-in doctor can approve appointments.
* Only an administrator can queue a failed call again.
* Patient numbers are validated as Indian mobiles and saved in E.164 form.
* Quiet hours (default 21:00 to 08:00) stop automatic calls.
* `CALLGATE_ENABLED=false` stops all automatic calls immediately.

---

## 13. Tests

```powershell
python -m pytest tests/test_callgate.py -v
```

The tests use a fake CallGate server. They never start a real call.
