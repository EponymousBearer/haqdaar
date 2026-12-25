# Haqdaar

A tamper-evident aid ledger for charities, from a paper form to a delivered meal, co-signed by a second NGO.

**[Watch the demo video](https://drive.google.com/file/d/1ufyBQSBTCvjp48eHPJzWpT2g1AWiXbKy/view)**

## The problem

Many charities still take aid requests on paper, so the same family can be registered twice while another is missed.
Branches and organisations cannot compare their lists without showing each other private data.
And when records live in one organisation's database, a donor has no way to tell whether they were changed later.

## What it does

1. **Capture.** A volunteer types a request or photographs the paper form. With no signal, it waits on the phone and is
   sent later; a retry never creates a second record.
2. **Read.** Gemini turns the photo into fields. A person confirms every photo before it counts.
3. **Match.** Likely duplicates are flagged with reasons ("Same phone number", "Name 100% similar"). A person decides;
   the system never rejects anyone. Matches with another NGO show only that a match exists, not the record.
4. **Pass.** An approved family gets a signed QR pass. The phone checks the signature without a network, and a second
   delivery on the same day is noticed when it syncs.
5. **Forecast.** Kitchens log meals and see tomorrow's number with the reason: the average of the last four same weekdays.

## The one idea

Every step is appended to a ledger, with one hash chain per branch. Each entry contains the hash of the entry before it,
so a careless edit breaks the chain.

That does not stop the operator, who could rewrite an entry and recompute every hash after it. So a second NGO runs a
**witness**: a separate service with its own key and its own copy. It recomputes every chain and compares it with what it
signed last time. If history was rewritten or rolled back, it refuses to sign and says where.

```mermaid
flowchart LR
  subgraph NGO["First NGO: the operator"]
    A1["branch-1 #1"] --> A2["branch-1 #2"] --> A3["branch-1 #3"]
    B1["branch-2 #1"] --> B2["branch-2 #2"]
  end
  A3 --> R["Root hash of all branches"]
  B2 --> R
  R --> W{"Second NGO's witness:<br/>is everything I signed<br/>before still the same?"}
  W -->|yes| S["Signs the root,<br/>keeps a copy"]
  W -->|no| X["Refuses to sign<br/>and says where"]
```

Anyone can repeat the check. The `/verify` page downloads the ledger and recomputes it in the visitor's own browser,
using a witness key pinned in the app and never taken from the server being checked.

## Architecture

```mermaid
flowchart TD
  Web["web<br/>Next.js PWA, offline queue"] -->|"/api"| API["api<br/>Fastify, TypeScript"]
  API -->|"one transaction:<br/>record + ledger entry"| PG[("postgres")]
  PG -->|"unpublished entries"| Relay["relay<br/>(inside api)"]
  Relay --> Redis[["redis stream"]]
  Relay -.->|webhook| N8N["n8n<br/>alerts"]
  Redis --> AI["ai<br/>FastAPI workers:<br/>read, match, forecast"]
  AI -->|"photo"| Gemini["Gemini API"]
  AI -->|"results"| API
  Witness["witness<br/>second NGO, own key"] -->|"download ledger,<br/>send signature"| API
```

How one request moves through it:

1. The API saves the request and a `request.created` ledger entry in one transaction. The ledger is also the outbox, so
   if Redis is down, events wait and go out later in order.
2. The relay publishes the entry to a Redis stream. The AI worker reads the form and posts the fields back
   (`form.extracted`). A photo then waits for a person (`form.confirmed`).
3. The matcher compares it with known families. The result is `request.approved`, or `duplicate.flagged` and then a
   person's `review.decided`.
4. `pass.issued` and `delivery.completed` follow. Logging meals (`meal.logged`) triggers `forecast.published`.
5. The witness signs, which adds `ledger.witnessed`.

| Folder | What is in it |
| --- | --- |
| `web/` | Next.js app: intake, requests, review, scan, dashboard, verify |
| `api/` | All routes, the ledger (`src/ledger.ts`), the relay, and the attack and restore scripts |
| `ai/` | Form reader, blank-photo check, matcher, forecaster |
| `witness/` | The second NGO's service. It shares no code with the API |
| `db/` | Schema and invented demo data |
| `n8n/` | Two alert workflows |
| `scripts/` | Smoke test and the handwriting test tools |

## Privacy

- **No raw CNIC is stored in the database.** A CNIC (Pakistan's 13-digit national ID number) becomes a keyed token on
  arrival, and only that token and the last four digits are kept. NGOs are compared by token.
- **No names, CNICs or phone numbers are in the ledger.** That is why it can be exported and checked by anyone.
- **The pass carries no name, CNIC or phone number.**
- Names, phone numbers and addresses are kept in the NGO's own database, because staff need them.
- A form photo can show a full CNIC. It is deleted once a person confirms the form.
- A CNIC typed offline stays unencrypted in that phone's browser until it syncs.

## What we measured

**Smoke test (you can run it):** 41 checks walk the whole flow on a fresh local stack, including the lost-backup
restore and the rewrite attack.

**Handwriting (measured during the hackathon).** 12 generated forms with samples of real handwriting pasted in, read by
`gemini-3.1-flash-lite`:

| Field | Exactly right | Detail |
| --- | --- | --- |
| CNIC | 12 of 12 | 156 of 156 digits |
| Phone | 10 of 11 | 120 of 121 digits |
| Name | 6 of 12 | 16 of 24 words |
| Area | 7 of 11 | |
| Address | 1 of 12 | 14 of 36 words |

The AI read CNIC digits well but names poorly. Its own confidence did not help: of 22 wrong fields, 19 had a confidence
of 0.8 or more. And once, given a blank photo, it invented a whole family with 95 to 99% confidence.

**That is why a person confirms every form photo.** A local check now also stops blank photos before the AI sees them.

**Ledger speed (measured during the hackathon):** about 1,100 to 1,300 entries per second on one chain, on a 2-core
machine. This is the ledger insert alone, over a local connection.

<details>
<summary>Handwriting data and credits</summary>

`scripts/make-forms.py` draws the forms and `scripts/score-forms.py` scores them. The images are not published here.
The Urdu words are random dictionary words, not names or addresses, and the digits are from MNIST. The words come from
[IIIT-INDIC-HW-WORDS-Urdu](https://ilocr.iiit.ac.in/dataset/24) (CC BY 4.0); we cropped, resized and recoloured them.

- S. Gongidi, C. V. Jawahar. "iiit-indic-hw-words: A Dataset for Indic Handwritten Text Recognition." ICDAR 2021,
  pp. 444-459.
- K. Dutta, P. Krishnan, M. Mathew, C. V. Jawahar. "Offline handwriting recognition on Devanagari using a new benchmark
  dataset." DAS 2018, pp. 25-30.
- K. Dutta, P. Krishnan, M. Mathew, C. V. Jawahar. "Towards spotting and recognition of handwritten words in Indic
  scripts." ICFHR 2018, pp. 32-37.

</details>

## Honest limits

- **There is no login.** The "Acting as" switcher is a demo aid, and the API trusts the NGO it is told. Do not put real
  data in it.
- **In the demo the witness runs on the same machine**, with a demo key made from a seed published in this repo. A real
  witness needs its own server and its own secret.
- **Real field handwriting is untested.** Twelve generated forms is a small sample.
- **The ledger shows that a record was changed later, not that it was true when written.**
- **The witness protects only what it has signed.** Newer entries are not covered until it signs again.
- **Restore brings back the ledger only**, not names and addresses. Those need normal database backups.
- **A pass works for whoever holds it.**
- **Cross-NGO matching uses one shared database and key here.** In real use, a neutral party should run it.
- **A failed AI job is dropped, not retried.** The n8n workflows were written by hand and never imported into n8n.
- **Next.js 14 needs an upgrade before any real use.**

## Run it locally

You need Docker with Compose. The smoke test also needs bash, curl and Node.

```bash
git clone https://github.com/EponymousBearer/haqdaar.git
cd haqdaar
cp .env.example .env
docker compose up --build
```

Open **http://localhost:3000**. Without a `GEMINI_API_KEY` in `.env`, a mock reader is used and everything else works the
same. If port 8000 is taken, set `AI_HOST_PORT` in `.env`.

To see a duplicate, open **Intake** and submit this invented person: name `Mohd Aslam`, father `Gulam Rasul`, phone
`0321-1234567`, area `Korangi`, family size `6`. **Review** will flag it against "Muhammad Aslam".

Run the smoke test on a fresh stack. `down -v` deletes the local demo data:

```bash
docker compose down -v
docker compose up -d --build
bash scripts/smoke.sh
```

The hackathon demo ran on one Google Cloud VM, which is no longer online. The steps are in the
[hackathon version of this README](https://github.com/EponymousBearer/haqdaar/blob/v0.1-hackathon/README.md#go-live-on-google-cloud-one-vm-one-https-link).

## Try the attack yourself

Play a dishonest operator with full access to the database. Start from a fresh stack (`docker compose down -v`, then
`docker compose up -d --build`) and wait until http://localhost:3000 opens.

**1. Make some history, then ask the witness to sign.** In **Intake**, submit the invented person from the section above.
In **Review**, merge the request into the family it matches. Then:

```bash
curl -X POST http://localhost:3000/witness-svc/run
```

You should see `"ok":true,"signed":true`.

**2. Lose the newest entries, as if an old backup was restored.**

```bash
docker compose exec api npm run lose-tail
curl -X POST http://localhost:3000/witness-svc/run
```

The witness refuses: `The ledger is behind what I signed`. Bring the entries back from its copy, and it signs again:

```bash
docker compose exec api npm run restore
curl -X POST http://localhost:3000/witness-svc/run
```

**3. Rewrite history.** This flips your merge decision to "not a duplicate" and recomputes every hash in that chain.

```bash
docker compose exec api npm run attack
curl http://localhost:3000/api/ledger/verify
curl -X POST http://localhost:3000/witness-svc/run
```

The chains still look perfect (`"intact":true`), but the check also says `"rewritten_after_witness":true`, and the
witness refuses: `History was rewritten`. The **Verify ledger** page shows the same in red.

The attack cannot be undone. `docker compose down -v` gives you a clean start.

## Team

Muhammad Adnan and Khalid. Built in 8 hours at CodeStorm, Hack Day Karachi (MLH).

Released under the [MIT License](LICENSE). Every person and CNIC in this repo is invented, and the organisation names in
the seed data are demo labels.
