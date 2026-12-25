#!/usr/bin/env bash
# Walks the README demo script with curl. Run on a FRESH local stack:
#   docker compose down -v && docker compose up -d && bash scripts/smoke.sh
# It ends with the rewrite attack, which cannot be undone, so reset again afterwards.
# SKIP_ATTACK=1 leaves that out. On a server: WEB_URL=https://<link> SKIP_ATTACK=1 bash scripts/smoke.sh
# Needs bash, curl, node and docker compose. All people and CNICs are invented.
export MSYS_NO_PATHCONV=1   # Git Bash on Windows: leave /data/... paths alone
W=${WEB_URL:-http://localhost:3000}; A=$W/api
RUN=$(date +%s); PASS=0; FAIL=0
TOKEN=$(grep -E '^INTERNAL_TOKEN=' .env | cut -d= -f2- | tr -d '\r')
ok(){ if [ "$2" = "$3" ]; then PASS=$((PASS+1)); echo "  PASS  $1"; else FAIL=$((FAIL+1)); echo "  FAIL  $1 (wanted '$3', got '$2')"; fi; }
j(){ node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{let r;try{const d=JSON.parse(s);r=eval(process.argv[1])}catch(e){r="ERR "+e.message+" "+s.slice(0,120)}console.log(typeof r==="object"?JSON.stringify(r):String(r))})' "$1"; }
post(){ curl -s -m 30 -H 'content-type: application/json' ${3:+-H "x-internal-token: $3"} -d "$2" "$1"; }
# Reads the status line, because "-w" fails over HTTPS in the curl that ships with Git for Windows.
code(){ curl -s -i -m 30 -H 'content-type: application/json' -d "$2" "$1" | tr -d '\r' | awk '/^HTTP\//{c=$2} END{print c}'; }
sql(){ docker compose exec -T postgres psql -U khidmat -Atc "$1" | tr -d '\r'; }
inapi(){ docker compose exec -T api "$@"; }
status(){ sql "SELECT status FROM requests WHERE id='$1'"; }
settle(){ for _ in $(seq 40); do s=$(status "$1"); case $s in received|confirmed) sleep 0.3;; *) break;; esac; done; echo "$s"; }
raw(){ docker compose exec -T postgres pg_dump -U khidmat --data-only khidmat | grep -cE '4210112345671|42101-1234567-1|4220198765431|42201-9876543-1'; }
exported(){ curl -s "$A/ledger/export"; }

echo "1. Typed request and fuzzy duplicate"
B='{"client_id":"a-'$RUN'","ngo_id":"saylani","location_id":1,"kind":"food","fields":{"name":"Mohd Aslam","father_name":"Gulam Rasul","phone":"0321-1234567","address":"H 12 St 4 Sector 33","area":"Korangi","family_size":"6","cnic":""}}'
R1=$(post $A/requests "$B" | j d.id)
ok "same client_id again keeps one record" "$(post $A/requests "$B" | j "d.repeat+' '+(d.id==='$R1')")" "true true"
ok "flagged for review" "$(settle $R1)" needs_review
Q=$(curl -s "$A/review-queue?ngo_id=saylani" | j "d.find(r=>r.id==='$R1').candidates[0]")
ok "matched Muhammad Aslam, with reasons" "$(echo "$Q" | j "d.name_roman+' '+(d.reasons.length>=3)+' '+d.cross_ngo")" "Muhammad Aslam true false"
echo "        score $(echo "$Q" | j d.score): $(echo "$Q" | j 'd.reasons.map(r=>r.detail).join("; ")')"

echo "2. Review: merge"
H1=$(echo "$Q" | j d.household_id)
ok "merged into that family" "$(post $A/requests/$R1/review '{"decision":"merge","household_id":"'$H1'","reviewer":"LeakName"}' | j "d.status+' '+(d.household_id==='$H1')")" "merged true"

echo "3. Cross-NGO duplicate, both directions, and no raw CNIC"
docker compose pause ai >/dev/null 2>&1
R2=$(post $A/requests '{"client_id":"b-'$RUN'","ngo_id":"saylani","location_id":2,"fields":{"name":"Rukhsana Bibi","cnic":"42101-1234567-1"}}' | j d.id)
ok "worker stopped: no raw CNIC in the whole database" "$(raw)" 0
ok "token and last 4 stored on arrival" "$(sql "SELECT status, cnic_token IS NOT NULL, fields->>'cnic_last4', typed ? 'cnic' FROM requests WHERE id='$R2'")" "received|t|5671|f"
docker compose unpause ai >/dev/null 2>&1
ok "Saylani request is flagged" "$(settle $R2)" needs_review
ok "token match only, no record shown" "$(curl -s "$A/review-queue?ngo_id=saylani" | j "(c=>[c.cross_ngo,c.other_ngo,c.head_name,c.household_id].join())(d.find(r=>r.id==='$R2').candidates[0])")" "true,other-ngo,,"
ok "last 4 digits survive extraction" "$(sql "SELECT cnic_token IS NOT NULL, fields->>'cnic_last4', typed IS NULL FROM requests WHERE id='$R2'")" "t|5671|t"
ok "Second NGO sees no Saylani requests" "$(curl -s "$A/requests?ngo_id=other-ngo" | j "d.filter(r=>r.ngo_id!=='other-ngo').length")" 0
R3=$(post $A/requests '{"client_id":"c-'$RUN'","ngo_id":"other-ngo","location_id":5,"fields":{"name":"M Aslam","cnic":"42201-9876543-1"}}' | j d.id)
ok "Second NGO request is flagged" "$(settle $R3)" needs_review
ok "token match only, other direction" "$(curl -s "$A/review-queue?ngo_id=other-ngo" | j "(c=>[c.cross_ngo,c.other_ngo,c.head_name,c.household_id].join())(d.find(r=>r.id==='$R3').candidates[0])")" "true,saylani,,"
ok "still no raw CNIC in the whole database" "$(raw)" 0

echo "4. Pass and delivery"
H2=$(post $A/requests/$R2/review '{"decision":"not_duplicate"}' | j d.household_id)
P=$(post $A/households/$H2/pass '{}' | j d.pass)
ok "delivery with a real pass" "$(post $A/deliveries '{"client_id":"d1-'$RUN'","pass":"'$P'","location_id":1,"ngo_id":"saylani"}' | j d.earlier_today)" 0
ok "second delivery today is noticed" "$(post $A/deliveries '{"client_id":"d2-'$RUN'","pass":"'$P'","location_id":1,"ngo_id":"saylani"}' | j d.earlier_today)" 1
C=${P:10:1}; [ "$C" = A ] && N=B || N=A
ok "one changed character is rejected" "$(code $A/deliveries '{"client_id":"d3-'$RUN'","pass":"'"${P:0:10}$N${P:11}"'","location_id":1}')" 400

echo "5. Dashboard and dates"
ok "every Saylani kitchen has a forecast and a reason" "$(curl -s "$A/dashboard?ngo_id=saylani" | j "d.locations.length+' '+d.locations.every(l=>l.forecast_tomorrow>0&&l.explanation)+' '+d.deliveries_today")" "4 true 2"
F=$(sql "SELECT count(*) FROM ledger WHERE type='forecast.published'")
post $A/meal-logs '{"location_id":1,"cooked":2500,"served":2000}' >/dev/null
KHI=$(sql "SELECT (now() AT TIME ZONE 'Asia/Karachi')::date")
ok "meals are logged under today's Karachi date" "$(sql "SELECT l.day, l.day = '$KHI', g.payload->>'day' FROM meal_logs l, ledger g WHERE l.location_id=1 AND l.cooked=2500 AND g.type='meal.logged'")" "$KHI|t|$KHI"
for _ in $(seq 20); do F2=$(sql "SELECT count(*) FROM ledger WHERE type='forecast.published'"); [ "$F2" -gt "$F" ] && break; sleep 0.3; done
ok "forecast was recomputed for tomorrow" "$([ "$F2" -gt "$F" ] && sql "SELECT count(*) FROM forecasts WHERE day = '$KHI'::date + 1")" 5

echo "   Photos"
IMG='data:image/jpeg;base64,/9j/4AAQSkZJRg=='
files(){ inapi sh -c 'ls /data/photos 2>/dev/null | wc -l' | tr -d ' \r'; }
P0=$(files)
R4=$(post $A/requests '{"client_id":"p1-'$RUN'","ngo_id":"saylani","location_id":1,"photo_b64":"'$IMG'"}' | j d.id)
# Works with either reader: the mock is unsure of some fields, and Gemini cannot read this stub image.
ok "unclear photo waits for a person, file kept" "$(settle $R4) $(( $(files) - P0 ))" "needs_confirm 1"
post $A/requests/$R4/confirm '{"fields":{"name":"Demo Photo"},"by":"LeakName"}' >/dev/null
ok "after confirm: file and photo_path are gone" "$(( $(files) - P0 )) $(sql "SELECT photo_path IS NULL FROM requests WHERE id='$R4'")" "0 t"
docker compose pause ai >/dev/null 2>&1
R5=$(post $A/requests '{"client_id":"p2-'$RUN'","ngo_id":"saylani","location_id":1,"photo_b64":"'$IMG'"}' | j d.id)
post $A/internal/requests/$R5/extracted '{"fields":{},"confidence":{"name":0,"cnic":0},"engine":"failed"}' "$TOKEN" >/dev/null
ok "failed reading: photo kept, empty confirm refused" "$(code $A/requests/$R5/confirm '{"fields":{}}') $(( $(files) - P0 ))" "400 1"
post $A/requests/$R5/confirm '{"fields":{"name":"Demo Person"}}' >/dev/null
ok "photo deleted once a person fills it in" "$(( $(files) - P0 ))" 0
R6=$(post $A/requests '{"client_id":"p3-'$RUN'","ngo_id":"saylani","location_id":1,"photo_b64":"'$IMG'"}' | j d.id)
post $A/internal/requests/$R6/extracted '{"fields":{"name":"Demo Auto","cnic":"900000000001","phone":"0399571777","family_size":"45"},"confidence":{"name":0.99,"cnic":0.99,"phone":0.99,"family_size":0.99},"engine":"test"}' "$TOKEN" >/dev/null
ok "even a very confident photo waits for a person" "$(status $R6) $(( $(files) - P0 ))" "needs_confirm 1"
checks(){ curl -s "$A/requests?ngo_id=saylani" | j "(r=>r.failed_checks.join()+' '+('cnic_token' in r))(d.find(r=>r.id==='$R6'))"; }
ok "bad formats are listed despite 0.99 confidence" "$(checks)" "cnic,phone,family_size false"
post $A/requests/$R6/confirm '{"fields":{"cnic":"90000-0000001-2","phone":"0399-5711777","family_size":"4"}}' >/dev/null
ok "and the list is empty once corrected" "$(checks)" " false"
ok "and is deleted once confirmed" "$(( $(files) - P0 )) $(sql "SELECT photo_path IS NULL FROM requests WHERE id='$R6'")" "0 t"
docker compose unpause ai >/dev/null 2>&1; settle $R5 >/dev/null; settle $R6 >/dev/null
BLANK=$(docker compose exec -T ai python -c 'import base64,io; from PIL import Image; b=io.BytesIO(); Image.new("RGB",(600,800),"#ddd8cc").save(b,"JPEG"); print(base64.b64encode(b.getvalue()).decode())' | tr -d '\r\n')
R7=$(post $A/requests '{"client_id":"p4-'$RUN'","ngo_id":"saylani","location_id":1,"photo_b64":"'$BLANK'"}' | j d.id)
ok "blank photo waits for a person, photo kept" "$(settle $R7) $(( $(files) - P0 ))" "needs_confirm 1"
ok "blank photo: reason code, no invented fields" "$(curl -s "$A/requests?ngo_id=saylani" | j "(r=>r.extraction.reason+' '+JSON.stringify(r.fields))(d.find(r=>r.id==='$R7'))")" "blank_photo {}"
ok "blank photo: reader not called, code in ledger" "$(sql "SELECT payload->>'engine', payload->>'reason' FROM ledger WHERE type='form.extracted' AND subject_id='$R7'")" "blank-check|blank_photo"

echo "   Nothing personal in the public ledger"
post $A/requests/$R1/correct '{"fields":{"address":"LeakStreet 9"},"reason":"LeakName said so","by":"LeakName"}' >/dev/null
ok "free-text kind is refused" "$(code $A/requests '{"client_id":"k-'$RUN'","ngo_id":"saylani","kind":"LeakName","fields":{"name":"x"}}')" 400
ok "delivery from an unknown NGO is refused" "$(code $A/deliveries '{"client_id":"k2-'$RUN'","ngo_id":"LeakName"}')" 400
ok "correction reason kept privately" "$(sql "SELECT reason, by FROM corrections WHERE request_id='$R1'")" "LeakName said so|reviewer"
ok "no names, phones, CNICs or reasons in the export" "$(exported | grep -ciE 'leak|aslam|rukhsana|rasul|demo person|demo photo|demo auto|0321|0399|1234567|9876543')" 0

echo "6. Witness signs"
ok "witness signs" "$(post $W/witness-svc/run '{}' | j "d.ok+' '+d.signed")" "true true"
ok "verify is all green" "$(curl -s $A/ledger/verify | j "[d.intact,d.witnesses[0].signature_valid,d.witnesses[0].state].join()")" "true,true,ok"

echo "8. Lost backup and restore"
inapi npm run -s lose-tail | sed 's/^/        /'
ok "verify shows behind" "$(curl -s $A/ledger/verify | j "d.intact+' '+d.behind_witness")" "true true"
ok "witness refuses" "$(post $W/witness-svc/run '{}' | j "d.signed+' '+/behind what I signed/.test(d.reason)")" "false true"
inapi npm run -s restore | sed 's/^/        /'
ok "restored, recorded, and signed again" "$(sql "SELECT count(*) FROM ledger WHERE type='ledger.restored'") $(post $W/witness-svc/run '{}' | j d.ok) $(curl -s $A/ledger/verify | j "d.intact+' '+d.witnesses[0].state")" "1 true true ok"

if [ -n "$SKIP_ATTACK" ]; then echo "7. Attack skipped"; echo; echo "$PASS passed, $FAIL failed"; [ $FAIL = 0 ]; exit; fi
echo "7. Attack (last, because it cannot be undone)"
inapi npm run -s attack | sed 's/^/        /'
ok "chains look intact, but verify says rewritten" "$(curl -s $A/ledger/verify | j "[d.intact,d.rewritten_after_witness].join()")" "true,true"
X=$(post $W/witness-svc/run '{}')
ok "witness refuses" "$(echo "$X" | j "d.signed+' '+/History was rewritten/.test(d.reason)")" "false true"
echo "        $(echo "$X" | j d.reason)"

echo; echo "$PASS passed, $FAIL failed"; [ $FAIL = 0 ]
