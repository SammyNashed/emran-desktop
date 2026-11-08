#!/usr/bin/env python3
"""Generates ui/data/daily.js (ayah of the day) from the Android app's own list and data files."""
import json, pathlib, re, sys
android = pathlib.Path(sys.argv[1])
kotlin = (android / "java/io/github/sammynashed/emran/data/DailyAyat.kt").read_text(encoding="utf-8")
block = kotlin[kotlin.index("val LIST = listOf("):]
block = block[: block.index("\n    )")]
pairs = [(int(s), int(a)) for s, a in re.findall(r"(\d+) to (\d+)", block)]
ayat = json.loads((android / "assets/daily_ayat_ar.json").read_text(encoding="utf-8"))
out, cache = [], {}
for s, a in pairs:
    item = ayat[f"{s}:{a}"]
    pack = cache.setdefault(s, json.loads((android / f"assets/ayah/{s}.json").read_text(encoding="utf-8")))
    def pick(name):
        rows = pack.get(name) or []
        return rows[a - 1] if a <= len(rows) else ""
    out.append({"s": s, "a": a, "text": item["text"], "surahAr": item["surahAr"], "surahEn": item["surahEn"], "tr": pick("tr"), "ar": pick("ar"), "en": pick("en")})
pathlib.Path(sys.argv[2]).write_text("window.EMRAN_DAILY=" + json.dumps(out, ensure_ascii=False, separators=(",", ":")) + ";\n", encoding="utf-8")
print(len(out), "ayat")
