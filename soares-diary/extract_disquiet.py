#!/usr/bin/env python3
"""
Extract The Book of Disquiet (Richard Zenith / Penguin EPUB) into a validated 512-line JSONL file.

Usage:
    python3 extract_disquiet.py "The Book of Disquiet.epub" [output.jsonl]

Requires:
    pip install beautifulsoup4
"""

import json
import os
import re
import sys
import unicodedata
import zipfile
from pathlib import Path
from urllib.parse import urlparse, urlsplit
from bs4 import (
    BeautifulSoup,
    CData,
    Comment,
    Doctype,
    NavigableString,
    ProcessingInstruction,
    Tag,
)

IGNORED_STRINGS = (Comment, CData, Doctype, ProcessingInstruction)
INVISIBLE_RE = re.compile(r"[\u00ad\u200b-\u200f\u202a-\u202e\ufeff]")
LINE_SEP_RE = re.compile(r"[\u2028\u2029\u0085]")
HSPACE_RE = re.compile(r"[ \t\r\f\v\u00a0\u2002-\u200a\u202f]+")
# Strip stray horizontal space before punctuation, preserving multi-dot ellipses (".....")
PUNCT_SPACE_RE = re.compile(r"[ \t\u00a0]+([,;?!:]|\.(?!\.))")
SUP_MAP = str.maketrans("0123456789", "⁰¹²³⁴⁵⁶⁷⁸⁹")
DATED_RE = re.compile(
    r"^Dated\s+"
    r"(?P<dt>(?:(?:c|ca|approx|Oct|Sept|Nov|Dec|Jan|Feb|Aug)\.\s*|(?!\.(?:\s|$)).)+?)"
    r"(?:\.(?:\s+|$)|;\s*|$)(?P<rest>.*)$",
    re.DOTALL,
)
BARE_DATE_RE = re.compile(
    r"^(?P<dt>\d{1,2}(?:[–-]\d{1,2})?\s+"
    r"(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|"
    r"Aug(?:ust)?|Sept?(?:ember)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\s+\d{4})"
    r"(?:\.(?:\s+|$)|;\s*|$)(?P<rest>.*)$",
    re.DOTALL,
)

IMG_MAP = {
    "box": "□",       # Manuscript blank-space lacuna
    "star": "* * *",  # Centered section divider
    "star1": "* * *",
}

FILES_SPEC = [
    ("chapter001.xhtml", "factless_autobiography"),
    ("chapter002.xhtml", "factless_autobiography"),
    ("chapter003.xhtml", "factless_autobiography"),
    ("chapter004.xhtml", "factless_autobiography"),
    ("anthology001.xhtml", "disquiet_anthology"),
]

REQUIRED_KEYS = {
    "order",
    "section",
    "number",
    "label",
    "text",
    "date",
    "archive_ref",
    "conjectural",
    "editorial_notes",
}


def img_token(tag: Tag) -> str:
    src = tag.get("src") or ""
    stem = Path(urlparse(src).path).stem.lower()
    if stem in IMG_MAP:
        return IMG_MAP[stem]
    raise ValueError(f"Unrecognized <img> in passage: src={src!r} alt={tag.get('alt')!r}")


def is_page_anchor(tag: Tag) -> bool:
    if tag.get("epub:type") == "pagebreak":
        return True
    if tag.name == "a":
        ident = tag.get("id") or tag.get("name") or ""
        return bool(re.fullmatch(r"page_\w+", ident))
    return False


def extract_note_fragments(tag: Tag) -> list[str]:
    frags = []
    for a in tag.find_all("a", href=True):
        parts = urlsplit(a["href"])
        if parts.path.endswith("notes.xhtml") and parts.fragment:
            frags.append(parts.fragment)
    return frags


def serialize_inline(node, out: list[str], *, preserve_sup_compact: bool = False) -> None:
    """Recursive inline serializer: collapses HTML source newlines, preserves <br/>, avoids Comment leaks."""
    if isinstance(node, NavigableString):
        if not isinstance(node, IGNORED_STRINGS):
            # In HTML, raw source newlines inside text nodes are formatting whitespace, not line breaks
            out.append(str(node).replace("\r\n", " ").replace("\r", " ").replace("\n", " "))
        return
    if not isinstance(node, Tag):
        return
    if node.name == "br":
        out.append("\n")
        return
    if node.name == "img":
        tok = img_token(node)
        if tok == "□":
            prev_ch = out[-1][-1] if out and out[-1] else ""
            if prev_ch and prev_ch.isalnum():
                out.append(" ")
            out.append("□")
        else:
            out.append(tok)
        return
    if is_page_anchor(node):
        if node.get_text(strip=True):
            raise ValueError(f"Unexpected non-empty page anchor: {node!r}")
        return
    if preserve_sup_compact and node.name == "sup":
        sup_txt = "".join(
            str(c) for c in node.descendants
            if isinstance(c, NavigableString) and not isinstance(c, IGNORED_STRINGS)
        ).strip()
        if sup_txt:
            if out and out[-1].endswith(" "):
                out[-1] = out[-1].rstrip(" ")
            out.append(sup_txt.translate(SUP_MAP) if sup_txt.isdigit() else f"^{sup_txt}")
        return
    for child in node.children:
        serialize_inline(child, out, preserve_sup_compact=preserve_sup_compact)


def clean_text(raw: str) -> str:
    """Normalize Unicode, scrub invisible chars, and clean spacing per explicit line."""
    text = unicodedata.normalize("NFC", raw)
    text = INVISIBLE_RE.sub("", text)
    text = LINE_SEP_RE.sub("\n", text)

    lines = []
    for line in text.split("\n"):
        line = HSPACE_RE.sub(" ", line).strip()
        # Ensure lacuna box isn't glued directly onto a following word
        line = re.sub(r"□(?=[0-9A-Za-zÀ-ÿ])", "□ ", line)
        line = PUNCT_SPACE_RE.sub(r"\1", line)
        if line:
            lines.append(line)
    return "\n".join(lines)


def element_text(el: Tag, *, preserve_sup_compact: bool = False) -> str:
    buf: list[str] = []
    serialize_inline(el, buf, preserve_sup_compact=preserve_sup_compact)
    return clean_text("".join(buf))


def parse_notes(z: zipfile.ZipFile) -> dict[str, dict]:
    """Parse notes.xhtml with hard section-heading stops and anchored head metadata extraction."""
    notes_path = [n for n in z.namelist() if n.endswith("notes.xhtml")][0]
    soup = BeautifulSoup(z.read(notes_path).decode("utf-8", errors="replace"), "html.parser")
    container = soup.body.find("section") or soup.body

    raw_notes: dict[str, list[str]] = {}
    curr_id: str | None = None

    for child in container.children:
        if not isinstance(child, Tag):
            continue
        # Hard-stop grouping on section headings so headings never bleed into the previous note
        if child.name in {"h1", "h2", "h3", "h4", "h5", "h6", "hr"}:
            curr_id = None
            continue

        anchor = child.find("a", id=lambda x: x and re.fullmatch(r"note\d+", x))
        if anchor:
            curr_id = anchor["id"]
            txt = element_text(child, preserve_sup_compact=True)
            raw_notes[curr_id] = [txt] if txt else []
        elif curr_id is not None:
            txt = element_text(child, preserve_sup_compact=True)
            if txt:
                raw_notes[curr_id].append(txt)

    parsed: dict[str, dict] = {}
    for nid, paras in raw_notes.items():
        if not paras:
            parsed[nid] = {
                "date": None,
                "archive_ref": None,
                "conjectural": False,
                "editorial_notes": [],
            }
            continue

        first = paras[0]
        extra_notes = paras[1:]
        conjectural = False
        archive_ref = None
        remainder = first

        # Anchor [archive_ref] strictly to the head of paragraph 1 (after passage number/title & optional †)
        m_br = re.match(
            r"^(?P<head>[^\[\]]*?)\s*(?P<conj>†)?\s*\[(?P<arch>[^\]]+)\]\s*(?P<rest>.*)$",
            first,
            re.DOTALL,
        )
        if m_br and len(m_br.group("head").strip()) <= 70 and "." not in m_br.group("head"):
            head = m_br.group("head")
            conjectural = bool(m_br.group("conj")) or ("†" in head)
            archive_ref = re.sub(r"\s+/", "/", m_br.group("arch").strip())
            remainder = m_br.group("rest").strip()
        else:
            m_num = re.match(r"^\d+\s*(†)?\s*(.*)$", first, re.DOTALL)
            if m_num:
                conjectural = bool(m_num.group(1))
                remainder = m_num.group(2).strip()
            else:
                conjectural = "†" in first[:60]
                remainder = first.replace("†", "", 1).strip() if conjectural else first

        # Extract explicit composition date ("Dated ..." or bare leading date) without breaking on abbreviations like "c. 1930"
        date_val = None
        m_date = DATED_RE.match(remainder) or BARE_DATE_RE.match(remainder)
        if m_date:
            date_val = m_date.group("dt").strip()
            remainder = m_date.group("rest").strip()

        editorial_notes = []
        if remainder:
            editorial_notes.append(remainder)
        editorial_notes.extend(extra_notes)

        parsed[nid] = {
            "date": date_val,
            "archive_ref": archive_ref,
            "conjectural": conjectural,
            "editorial_notes": editorial_notes,
        }

    return parsed


def extract_passages(z: zipfile.ZipFile, notes_map: dict[str, dict]) -> list[dict]:
    records: list[dict] = []
    order_counter = 0

    for fname, section in FILES_SPEC:
        actual = [n for n in z.namelist() if n.endswith(fname)][0]
        soup = BeautifulSoup(z.read(actual).decode("utf-8", errors="replace"), "html.parser")
        container = soup.body.find("section") or soup.body

        current: dict | None = None
        awaiting_label = False

        def flush_current() -> None:
            nonlocal current
            if current is None:
                return
            text = "\n\n".join(current["blocks"]).strip()
            note_info = notes_map.get(current["note_id"])
            if note_info is None:
                raise KeyError(f"Missing note entry for {current['note_id']} (order={current['order']})")

            ed_notes = list(note_info["editorial_notes"])
            # For bracketless anthology notes (e.g. note493), strip duplicated leading title from first note
            if section == "disquiet_anthology" and note_info["archive_ref"] is None and ed_notes and current["label"]:
                if ed_notes[0].lower().startswith(current["label"].lower()):
                    stripped = ed_notes[0][len(current["label"]):].strip()
                    if stripped:
                        ed_notes[0] = stripped
                    else:
                        ed_notes.pop(0)

            records.append({
                "order": current["order"],
                "section": section,
                "number": current["number"],
                "label": current["label"],
                "text": text,
                "date": note_info["date"],
                "archive_ref": note_info["archive_ref"],
                "conjectural": note_info["conjectural"],
                "editorial_notes": ed_notes,
            })
            current = None

        for child in container.children:
            if not isinstance(child, Tag):
                continue

            if child.name == "h5":
                note_frags = extract_note_fragments(child)
                if len(note_frags) > 1:
                    raise ValueError(f"Multiple note links in single <h5> in {fname}: {note_frags}")

                if note_frags:
                    # True passage boundary
                    flush_current()
                    order_counter += 1
                    raw_head = element_text(child).rstrip(".").strip()
                    if section == "factless_autobiography":
                        num = 1 if raw_head == "I" else int(raw_head)
                        label = None
                        awaiting_label = True
                    else:
                        num = None
                        label = raw_head
                        awaiting_label = False

                    current = {
                        "order": order_counter,
                        "number": num,
                        "label": label,
                        "note_id": note_frags[0],
                        "blocks": [],
                    }
                else:
                    # Unlinked <h5> (e.g. "Interlude" in chapter002.xhtml)
                    h5_txt = element_text(child)
                    if not h5_txt:
                        continue
                    if current is None:
                        raise ValueError(f"Unlinked <h5> before first passage in {fname}: {h5_txt!r}")
                    if awaiting_label and current["label"] is None and not current["blocks"]:
                        current["label"] = h5_txt
                        awaiting_label = False
                    else:
                        current["blocks"].append(h5_txt)
                        awaiting_label = False
                continue

            if current is None:
                stray = element_text(child)
                if stray:
                    raise ValueError(f"Content before first passage in {fname}: {stray[:80]!r}")
                continue

            if child.name == "h4":
                h4_txt = element_text(child)
                if not h4_txt:
                    continue
                if awaiting_label and current["label"] is None and not current["blocks"]:
                    current["label"] = h4_txt
                    awaiting_label = False
                else:
                    current["blocks"].append(h4_txt)
                    awaiting_label = False
            elif child.name == "div" and "StanzaWrap1" in (child.get("class") or []):
                lines = [element_text(p) for p in child.find_all("p")]
                lines = [ln for ln in lines if ln]
                if lines:
                    current["blocks"].append("\n".join(lines))
                    awaiting_label = False
            elif child.name == "p":
                txt = element_text(child)
                if txt:
                    current["blocks"].append(txt)
                    awaiting_label = False
            else:
                raise ValueError(f"Unhandled block tag <{child.name} class={child.get('class')}> in {fname}")

        flush_current()

    return records


def validate_records(records: list[dict], output_path: str) -> None:
    assert len(records) == 512, f"Expected 512 records, got {len(records)}"
    assert [r["order"] for r in records] == list(range(1, 513)), "Order is not contiguous 1..512"

    main_recs = [r for r in records if r["section"] == "factless_autobiography"]
    anth_recs = [r for r in records if r["section"] == "disquiet_anthology"]
    assert len(main_recs) == 481, f"Expected 481 main passages, got {len(main_recs)}"
    assert len(anth_recs) == 31, f"Expected 31 anthology pieces, got {len(anth_recs)}"
    assert [r["number"] for r in main_recs] == list(range(1, 482)), "Main passage numbers not 1..481"
    assert all(r["number"] is None and isinstance(r["label"], str) and r["label"] for r in anth_recs)

    missing_arch = sum(1 for r in records if r["archive_ref"] is None)
    assert missing_arch == 3, f"Expected 3 bracketless archive_ref entries, got {missing_arch}"
    conj_count = sum(1 for r in records if r["conjectural"])
    assert conj_count == 49, f"Expected 49 conjectural (†) entries, got {conj_count}"
    dated_count = sum(1 for r in records if r["date"])
    assert dated_count == 110, f"Expected 110 dated entries, got {dated_count}"

    bad_ctrl = re.compile(r"[\u00ad\u200b-\u200f\u2028\u2029\u202a-\u202e\ufeff\u00a0\r\x00-\x08\x0b\x0c\x0e-\x1f]")
    glued_box = re.compile(r"\w□|□\w")

    for r in records:
        assert set(r.keys()) == REQUIRED_KEYS, f"Key mismatch on order={r['order']}"
        assert isinstance(r["conjectural"], bool), f"conjectural not bool on order={r['order']}"
        assert isinstance(r["editorial_notes"], list), f"editorial_notes not list on order={r['order']}"
        assert r["text"].strip(), f"Empty text on order={r['order']}"
        assert not glued_box.search(r["text"]), f"Glued lacuna □ on order={r['order']}"

        for field in ("label", "text", "date", "archive_ref"):
            val = r[field]
            if val is not None:
                assert isinstance(val, str)
                assert val == unicodedata.normalize("NFC", val), f"Non-NFC in {field} on order={r['order']}"
                assert not bad_ctrl.search(val), f"Invisible/control char in {field} on order={r['order']}"
        for note in r["editorial_notes"]:
            assert isinstance(note, str) and note.strip()
            assert note == unicodedata.normalize("NFC", note)
            assert not bad_ctrl.search(note), f"Invisible/control char in editorial_notes on order={r['order']}"

    # Round-trip JSONL check
    with open(output_path, "r", encoding="utf-8", newline="\n") as f:
        lines = f.read().splitlines()
    assert len(lines) == 512, f"Expected 512 JSONL lines, got {len(lines)}"
    for i, line in enumerate(lines, 1):
        obj = json.loads(line)
        assert obj["order"] == i


def main() -> None:
    if len(sys.argv) < 2:
        print("Usage: python3 extract_disquiet.py <path/to/The Book of Disquiet.epub> [output.jsonl]")
        sys.exit(1)

    epub_path = sys.argv[1]
    output_path = sys.argv[2] if len(sys.argv) >= 3 else "the_book_of_disquiet.jsonl"

    with zipfile.ZipFile(epub_path, "r") as z:
        notes_map = parse_notes(z)
        records = extract_passages(z, notes_map)

    out_dir = os.path.dirname(os.path.abspath(output_path))
    if out_dir:
        os.makedirs(out_dir, exist_ok=True)

    with open(output_path, "w", encoding="utf-8", newline="\n") as f:
        for rec in records:
            f.write(json.dumps(rec, ensure_ascii=False) + "\n")

    validate_records(records, output_path)

    main_recs = [r for r in records if r["section"] == "factless_autobiography"]
    print(f"OK: Extracted and validated {len(records)} passages -> {output_path}")
    print(f"  factless_autobiography: {len(main_recs)} (1..481, {sum(1 for r in main_recs if r['label'])} with Pessoa labels)")
    print(f"  disquiet_anthology:     {len(records) - len(main_recs)} (all titled)")
    print(f"  dated passages:         {sum(1 for r in records if r['date'])}")
    print(f"  conjectural (†):        {sum(1 for r in records if r['conjectural'])}")
    print(f"  missing archive_ref:    {sum(1 for r in records if r['archive_ref'] is None)}")
    print(f"  with editorial_notes:   {sum(1 for r in records if r['editorial_notes'])}")
    print(f"  with lacuna box (□):    {sum(1 for r in records if '□' in r['text'])}")


if __name__ == "__main__":
    main()