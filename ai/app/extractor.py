"""request.created -> read the form (typed or photo) -> form.extracted."""
import base64
import json
import logging

import httpx

from .blank import looks_blank
from .common import GEMINI_API_KEY, GEMINI_MODEL, api

log = logging.getLogger("extractor")

FIELDS = ["name", "name_roman", "father_name", "cnic", "phone", "address", "area", "family_size", "need"]

# No sample names or places in here: given a blank photo, the model returned them as if it had read them.
PROMPT = """You are reading a photo of a handwritten aid request form from Karachi, Pakistan.
The form may be in Urdu, English or Roman Urdu.
First set has_handwriting: true only if the photo clearly shows a form that someone has filled in, by hand or typed.
Printed field labels alone do not count. If the page is blank, too dark or blurred to read, or not a form,
set has_handwriting to false and leave every field empty.
Never invent a value: a field with nothing written next to it is an empty string.
Return the fields below. Copy what is written; do not guess or complete missing digits.
- name: head of family, as written (keep Urdu script if written in Urdu)
- name_roman: the same name in Roman letters
- father_name: in Roman letters
- cnic: 13 digits, no dashes
- phone: digits only
- address, area: area is the neighbourhood
- family_size: a number, as text
- need: one of food, ration, medical
Use an empty string for anything that is not on the form.
For every field also return a confidence between 0 and 1. Use below 0.8 when handwriting is unclear."""

SCHEMA = {
    "type": "OBJECT",
    "properties": {
        "has_handwriting": {"type": "BOOLEAN"},
        "fields": {"type": "OBJECT", "properties": {k: {"type": "STRING"} for k in FIELDS}},
        "confidence": {"type": "OBJECT", "properties": {k: {"type": "NUMBER"} for k in FIELDS}},
    },
    "required": ["has_handwriting", "fields", "confidence"],
    "propertyOrdering": ["has_handwriting", "fields", "confidence"],
}

# Used when GEMINI_API_KEY is empty, so the rest of the chain can be built and tested.
MOCK = {
    "fields": {"name": "محمد اسلم", "name_roman": "Mohd Aslam", "father_name": "Ghulam Rasul", "cnic": "",
               "phone": "03211234567", "address": "H 12 St 4 Sector 33", "area": "Korangi",
               "family_size": "6", "need": "food"},
    "confidence": {"name": 0.95, "name_roman": 0.9, "father_name": 0.7, "cnic": 0.3, "phone": 0.92,
                   "address": 0.85, "area": 0.95, "family_size": 0.9, "need": 0.95},
}


# Nothing to read: a person retakes the photo or types the form, and the photo is kept.
# The reason is a fixed code, because it also goes into the public ledger.
BLANK = {"fields": {}, "confidence": {k: 0.0 for k in FIELDS}, "reason": "blank_photo"}


def is_blank(path: str) -> bool:
    try:
        return looks_blank(path)
    except Exception:  # not an image Pillow can open: let the reader try
        log.warning("blank check could not open the photo")
        return False


def read_photo(path: str) -> dict:
    """Send the photo to Gemini and get structured JSON back.

    The model's confidence is self-reported, not calibrated. It is good enough to
    decide what a volunteer should double-check; it is not a measured accuracy.
    """
    with open(path, "rb") as f:
        image = base64.b64encode(f.read()).decode()
    body = {
        "contents": [{"parts": [{"text": PROMPT}, {"inline_data": {"mime_type": "image/jpeg", "data": image}}]}],
        "generationConfig": {"temperature": 0, "response_mime_type": "application/json", "response_schema": SCHEMA},
    }
    r = httpx.post(
        f"https://generativelanguage.googleapis.com/v1beta/models/{GEMINI_MODEL}:generateContent",
        headers={"x-goog-api-key": GEMINI_API_KEY},
        json=body,
        timeout=60,
    )
    r.raise_for_status()
    text = r.json()["candidates"][0]["content"]["parts"][0]["text"]
    result = json.loads(text)
    if not result.get("has_handwriting"):
        return BLANK  # whatever fields came back are discarded
    return {"fields": result["fields"], "confidence": result["confidence"]}


def run(request_id: str) -> None:
    info = api.get(f"/internal/requests/{request_id}")
    if info.status_code != 200:
        return
    req = info.json()
    if req["status"] != "received":
        return  # already handled; events can arrive twice

    if req.get("typed"):
        fields = req["typed"]
        result = {"fields": fields, "confidence": {k: 1.0 for k in fields}, "engine": "typed"}
    elif req.get("photo_path") and is_blank(req["photo_path"]):
        result = {**BLANK, "engine": "blank-check"}  # the reader is not called
    elif req.get("photo_path") and GEMINI_API_KEY:
        try:
            result = {**read_photo(req["photo_path"]), "engine": GEMINI_MODEL}
        except Exception:
            log.exception("gemini failed; sending the form to a person to fill in")
            result = {"fields": {}, "confidence": {k: 0.0 for k in FIELDS}, "engine": "failed"}
    else:
        result = {**MOCK, "engine": "mock"}

    api.post(f"/internal/requests/{request_id}/extracted", json=result).raise_for_status()
