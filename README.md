# Haqdaar

Fair aid, from request to delivery. Every act of aid becomes a tamper-evident
receipt that can be verified offline, and a second organisation co-signs the record.

Built for CodeStorm, Hack Day Karachi. All demo people and CNICs are invented.

## Run it locally

```bash
cp .env.example .env        # add GEMINI_API_KEY, or leave empty for the mock reader
docker compose up --build
```

Open **http://localhost:3000**. Everything goes through that one address
(`/api/*` is the API, `/witness-svc/*` is the witness).

| Service | Direct URL (for debugging) |
| --- | --- |
| Web app | http://localhost:3000 |
| API | http://localhost:4000/health |
| AI workers | http://localhost:8000/health |
| Witness (second NGO) | http://localhost:7000/public-key |
| n8n | http://localhost:5678 |

To reset the data: `docker compose down -v` and start again.

## The one idea: a verifiable aid ledger

Nothing is "updated" silently. Every step (request, extraction, flag, decision,
delivery, forecast) is appended to a `ledger` table. Each row stores the hash of
the row before it, so editing history breaks the chain.

```
PWA --> API --(one transaction)--> tables + ledger row (in that branch's chain)
                                        |
                                 relay (outbox) --> Redis Stream --> AI workers --> API
                                        |
                                        +--> n8n webhook --> Telegram

Witness (second NGO, own machine, own key)
   every night: download ledger -> recompute -> compare with what it signed before
                -> sign the root of all branch heads -> keep its own copy
```

- **The ledger is the outbox.** A record and its event commit together. If Redis
  is down, events wait and go out later, in order.
- **One chain per branch.** `branch-1`, `branch-2`, ... and `hq`. A write locks only
  its own branch, so branches never wait for each other. One root hash covers them all.
- **The API is the only writer.** Workers read the database and send results
  back through `/internal/*`.
- **The ledger holds no personal data.** That is why it can be exported, verified by
  a donor in their own browser (`/verify`), and copied by the witness.
- **CNICs are never stored.** Only a keyed hash (HMAC) is kept, and that token is
  the only thing compared across NGOs.
- **A hash chain alone does not stop the operator**, who could rewrite a whole chain
  and recompute every hash. The witness does: it refuses to sign if anything it
  signed before has changed or gone missing.
- **Witness keys are pinned** in `web/lib/pins.ts` and the API's `WITNESS_KEYS`.
  They are never read from the database being checked.

## Event chain

| Event | Written when | Who reacts |
| --- | --- | --- |
| `request.created` | A form is submitted (typed or photo) | Extractor |
| `form.extracted` | Fields are read; those under 0.8 are listed. A blank photo carries the code `blank_photo` | Volunteer, for every photo |
| `form.confirmed` | A person confirms a photo; a typed form passes automatically | Matcher |
| `duplicate.flagged` | A match scores 0.60 or more, or a cross-NGO token matches | n8n, reviewer |
| `request.approved` | No match: a new family is created | |
| `review.decided` | A reviewer merges or keeps as new | |
| `record.corrected` | A mistake is fixed later; old and new values are both kept | |
| `pass.issued` | A signed QR pass is created for a family | |
| `delivery.completed` | A pass is scanned and aid handed over | |
| `meal.logged` | A kitchen logs cooked and served | Forecaster |
| `forecast.published` | Tomorrow's meals per location are computed | |
| `ledger.witnessed` | The witness's signature is accepted | |
| `ledger.restored` | Lost events were brought back from the witness's copy | |

## File map

| File | What it does |
| --- | --- |
| `db/init.sql` | Schema. Read the comment on `ledger` first. |
| `db/seed.sql` | Two NGOs, four kitchens, 60 days of meals, two families for the duplicate demo. |
| `api/src/ledger.ts` | Per-branch hash chains: `append()`, `verifyChains()`, `rootOf()`. The heart of the system. |
| `api/src/crypto.ts` | CNIC/phone tokens (HMAC), the Ed25519-signed pass, witness signature check. |
| `api/src/relay.ts` | Outbox relay: ledger rows to Redis Streams and to n8n. |
| `api/src/index.ts` | All routes. Public first, ledger and witness next, `/internal/*` at the bottom. |
| `api/src/attack.ts`, `lose-tail.ts`, `restore.ts` | Demo scripts: rewrite a chain, lose recent events, restore them. |
| `witness/src/index.ts` | The second organisation's service. Shares no code or secret with the API. |
| `ai/app/extractor.py` | Form photo to JSON with Gemini. Mock mode when there is no key. |
| `ai/app/blank.py` | Local check for a blank photo, before Gemini is called. |
| `ai/app/matcher.py` | Name normalisation, scoring with reasons, cross-NGO token check. |
| `ai/app/forecaster.py` | Same-weekday average. Simple on purpose. |
| `ai/app/main.py` | Redis consumer group and dispatch. |
| `web/lib/outbox.ts` | Offline queue in IndexedDB with idempotent retry. |
| `web/lib/pins.ts` | Pinned witness public keys. |
| `web/app/*/page.tsx` | One page per step: intake, requests, review, scan, dashboard, verify. |
| `web/app/NgoSwitcher.tsx` | The "Acting as" dropdown. A demo aid, not a login. |
| `n8n/duplicate-alert.workflow.json` | Telegram alert when a duplicate is flagged. |
| `n8n/nightly-witness.workflow.json` | Calls the witness every night at 11 pm; alerts if it refuses to sign. |

For both n8n files: Workflows, Import from file, add a Telegram credential and chat id,
then activate. The workflow files were written by hand and not imported in a real n8n.

## Demo script

1. **Intake**, type: name `Mohd Aslam`, father `Gulam Rasul`, phone `0321-1234567`,
   address `H 12 St 4 Sector 33`, area `Korangi`, family size `6`.
   Turn Wi-Fi off first to show "1 waiting to sync", then turn it on.
2. **Review**: flagged against "Muhammad Aslam" with reasons. Merge.
3. **Intake** again: name `Rukhsana Bibi`, CNIC `42101-1234567-1`.
   **Review** shows "Registered with another organisation": a token match, no record.
   Now switch **Acting as** (top right) to "Second NGO (demo)". Its Requests list is empty:
   it cannot see Saylani's records. Submit name `M Aslam`, CNIC `42201-9876543-1` and its
   Review shows the same flag in the other direction.
4. **Requests**: issue a pass for an approved family. **Scan pass**: paste or scan it,
   record a delivery. Change one character and it is rejected.
5. **Dashboard**: tomorrow's meals and why. Log today's meals to see it update.
6. **Verify ledger**: "Download and verify", then "Ask the witness to sign now". All green.
7. **Attack.** Play a dishonest operator who rewrites a decision and recomputes every hash:

   ```bash
   docker compose exec api npm run attack
   ```

   Verify again: chains still "intact", witness banner red ("History was rewritten").
   Ask the witness to sign: it refuses and says where. One party alone cannot rewrite history.

Optional, on a fresh reset (`docker compose down -v && docker compose up`), because the
attack above cannot be undone:

8. **Lost backup.** After the witness has signed once:

   ```bash
   docker compose exec api npm run lose-tail    # Verify shows: ledger is behind the witness
   docker compose exec api npm run restore      # events come back from the witness's copy
   ```

   Verify is green again and the ledger shows a `ledger.restored` event.

## Go live on Google Cloud (one VM, one HTTPS link)

A single small VM runs the same Docker Compose stack, with Caddy in front for HTTPS.
Run on 25 December 2026; the certificate came through on the first try.

```bash
# 1. On your laptop. Pick your own project id.
gcloud config set project YOUR_PROJECT_ID
gcloud services enable compute.googleapis.com
gcloud compute instances create khidmat \
  --zone=asia-south1-a --machine-type=e2-medium \
  --image-family=ubuntu-2204-lts --image-project=ubuntu-os-cloud \
  --boot-disk-size=30GB --tags=khidmat-web \
  --no-service-account --no-scopes      # a break-in on the VM gets no cloud credentials
gcloud compute firewall-rules create khidmat-web \
  --allow=tcp:80,tcp:443 --target-tags=khidmat-web

# 2. Note the external IP, e.g. 34.93.10.20
gcloud compute instances describe khidmat --zone=asia-south1-a \
  --format='get(networkInterfaces[0].accessConfigs[0].natIP)'

# 3. Copy the project and log in. Zip a folder named khidmat, WITHOUT .env, test-forms/ and node_modules/
gcloud compute scp khidmat.zip khidmat:~ --zone=asia-south1-a
gcloud compute ssh khidmat --zone=asia-south1-a

# 4. On the VM
curl -fsSL https://get.docker.com | sudo sh
sudo apt-get install -y unzip && unzip khidmat.zip && cd khidmat
cp .env.example .env && nano .env      # see "Before you share the link" below

# 5. Start. Replace dots in the IP with dashes: 34.93.10.20 -> 34-93-10-20.sslip.io
sudo DOMAIN=34-93-10-20.sslip.io docker compose \
  -f docker-compose.yml -f docker-compose.live.yml up -d --build
```

Your link is `https://34-93-10-20.sslip.io`. The first load takes a minute or two
while the web app builds and Caddy gets its certificate.

`sslip.io` is a free service that points that name at your IP, so no domain purchase
is needed. If the certificate fails (shared-domain rate limits are possible), point a
domain you own at the IP and use it as `DOMAIN` instead.

**Before you share the link**

- In `.env`, change `REGISTRY_KEY` and `INTERNAL_TOKEN` to long random values.
  If you change `REGISTRY_KEY`, the two seeded demo families stop matching; either keep
  it for the demo or edit the key inside `db/seed.sql` to the same value.
- **There is no login.** Anyone with the link can submit and read requests. Keep only
  invented data on it, and stop the VM after judging.
- Only ports 80 and 443 are opened by the firewall rule above. Do not open 4000, 5432,
  5678, 6379 or 7000.
- n8n is not exposed by this setup. To reach it: `gcloud compute ssh khidmat --zone=asia-south1-a -- -L 5678:localhost:5678`
  and open http://localhost:5678.
- To delete everything and stop paying:
  `gcloud compute instances delete khidmat --zone=asia-south1-a --quiet && gcloud compute firewall-rules delete khidmat-web --quiet`

**A real second witness.** The honest version is the witness on a different machine:
copy only the `witness/` folder to a second VM (or the other developer's laptop), run it
with `API_URL=https://<your link>/api` and its own secret `WITNESS_SEED`, put the public
key it prints into `web/lib/pins.ts` and the API's `WITNESS_KEYS`, and remove the
`witness` service from the main compose file.

## Who builds what next

**Dev A (web):** Urdu labels and RTL polish, service worker for a cached app shell,
unmet-need view on the dashboard, test every page on a phone over the HTTPS link.

**Dev B (backend and AI):** test the extractor on real handwritten forms and tune
the prompt, add blocking to the matcher, Urdu forecast explanation with Gemini,
login and roles, import the two n8n workflows.

## Known limits (say these before a judge asks)

- **No login yet.** The "Acting as" switcher only picks which NGO's view the browser
  shows; the API trusts the `ngo_id` it is sent. Real use needs login, with the NGO taken
  from the session on the server.
- **The ledger proves records were not changed later.** It does not prove a record was
  true when written. That is what the confirm screen, review and corrections are for.
- **In this compose file the witness runs on the same machine as the API.** It has its
  own key and its own storage, but a real witness is a different organisation's server.
- **A witness only protects what it has signed.** Events written since the last
  signature (up to a day, with the nightly schedule) are not yet covered.
- **Restore from the witness recovers the ledger only.** Names and addresses come back
  from the database's own backups (Postgres WAL archiving), which this project does not set up.
- **The pass is a bearer token.** Whoever holds the QR can present it. Offline it
  proves the pass is real; a second delivery the same day is caught on sync.
- **Cross-NGO matching here is one shared database with one key.** In production the
  token registry is its own service run by a neutral party.
- **Gemini's confidence is self-reported**, not measured accuracy. It only decides which fields are
  highlighted: a person confirms every photo, and the photo is deleted after that.
- **Handwritten Urdu is often misread, and the highlight does not catch it.** In our test 22 of 58 fields
  were wrong, and 19 of those had a confidence of 0.8 or more. That is why a person checks every field.
- **The blank-photo check was tuned on generated images**, not on real phone photos. A retaken photo is
  a new request; the blank one stays in the list, with its photo, until someone fills it in.
- **Phone camera and the verify page need HTTPS** (or localhost). The deployed link has it.
- **Use a paid Gemini tier for real forms.** Free-tier content may be used by Google.
- **Next.js 14.2.35 with the image endpoint disabled.** Upgrade to 15 before any real use.
- **A CNIC typed offline waits on the phone.** It stays unencrypted in that browser's storage until
  the request syncs, because the key that turns it into a token must stay on the server.
- **A failed worker job is dropped, not retried.** See `finally: xack` in `ai/app/main.py`.

## What was tested

`docker compose up` runs all seven services. `bash scripts/smoke.sh` walks the whole demo
script with curl on a fresh local stack (41 checks, mock reader). It ends with the attack, so run
`docker compose down -v` afterwards.

Earlier, against real Postgres and Redis without Docker:

- Idempotent submit, fuzzy match with reasons, cross-NGO match, confirm, review,
  correction, pass sign and forged-pass reject, delivery repeat count, forecast.
- Per-branch chains (4 chains), witness sign, forged and unknown witness rejected.
- Acting as each NGO: lists are scoped to that NGO, and the cross-NGO flag appears in
  both directions without either side seeing the other's record.
- Lost tail: verify shows "behind", witness refuses, restore brings 3 events back,
  `ledger.restored` is written, witness signs again.
- Rewrite attack: chains still verify, verify shows "rewritten", witness refuses.
- Single chain throughput: about 1,100 to 1,300 appends per second on a 2-core machine
  (ledger insert only, local connection).
- Web: production build passes, and the `/api` and `/witness-svc` proxy routes work.

In a browser (Chromium on a laptop): every page, both organisations, offline intake and
delivery, photo upload, and the attack turning Verify red.

Blank photos: once, given a blank sheet, Gemini invented a whole family with 95-99% confidence. Now a
local check stops blank photos before Gemini, and Gemini must first say whether anything is filled in.

Gemini was called live, on synthetic forms only. `node scripts/read-forms.mjs` sends every photo in
`test-forms/` and prints what was read.

On the live HTTPS link: every page, both proxies, witness signing, and the smoke test without the attack.

Handwriting: 12 generated forms, see "Test data" below.

Not tested: forms filled in by real applicants, both n8n workflow imports, and camera scanning (it needs Chrome on Android; other
browsers are asked to paste the pass text).

## Test data

`scripts/make-forms.py` draws our form and pastes in real handwriting: Urdu words from
IIIT-INDIC-HW-WORDS-Urdu and digits from MNIST. `scripts/score-forms.py` sends the forms through the
local pipeline and compares the result with the answer key. The images stay in `test-forms/`, which is
git-ignored; none are published here or on the live site.

Result on 12 forms with `gemini-3.1-flash-lite` (exact match):

| Field | Exact | Detail |
| --- | --- | --- |
| CNIC | 12 of 12 | 156 of 156 digits |
| Phone | 10 of 11 | 120 of 121 digits |
| Name | 6 of 12 | 16 of 24 words |
| Area | 7 of 11 | |
| Address | 1 of 12 | 14 of 36 words |
| Father's name | not scored | The answer key is in Urdu; the reader is asked for Roman letters |

All 26 fields left empty came back empty. The one crossed-out word was read as part of the name. Telling the reader to ignore
crossed-out words did not change that, so the prompt was left as it was.

What this does not show: the Urdu words are random dictionary words, not people's names or real
addresses, by 8 writers, and only cleanly scanned words were used. MNIST digits are not how people here
write a CNIC. Twelve forms is a small sample.

The Urdu words are from https://ilocr.iiit.ac.in/dataset/24, licensed CC BY 4.0; we cropped, resized and
recoloured them. Please cite:

- S. Gongidi, C. V. Jawahar. "iiit-indic-hw-words: A Dataset for Indic Handwritten Text Recognition."
  ICDAR 2021, pp. 444-459.
- K. Dutta, P. Krishnan, M. Mathew, C. V. Jawahar. "Offline handwriting recognition on Devanagari using a
  new benchmark dataset." DAS 2018, pp. 25-30.
- K. Dutta, P. Krishnan, M. Mathew, C. V. Jawahar. "Towards spotting and recognition of handwritten words
  in Indic scripts." ICFHR 2018, pp. 32-37.
