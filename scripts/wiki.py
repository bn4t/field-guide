"""Build a private, offline text index. Never execute scripts from the source archive."""
from pathlib import Path
import gzip, json, re, subprocess, tarfile
from collections import Counter
from xml.etree import ElementTree
from wiki_content import (ABILITIES, CATEGORIES, CODES, ITEM_TEMPLATES, PROPERTIES, SECTIONS, TYPES, add, arr, clean,
                          content, fmt, label, spell_facts)

cache = Path("release/wiki-src")
cache.mkdir(parents=True, exist_ok=True)
out = Path("public/wiki")
out.mkdir(parents=True, exist_ok=True)


def download(name, url):
    path = cache / name
    if not path.exists():
        partial = path.with_suffix(".part")
        subprocess.run(["curl", "-fsSL", "--retry", "2", url, "-o", partial], check=True)
        partial.replace(path)
    return path


archive = download("tools.tar.gz", "https://codeload.github.com/5etools-mirror-3/5etools-src/tar.gz/refs/heads/main")
sources = {}
dates = {}
adventures = set()


def metadata(js):
    # Read literal constants only, including linked source prefixes. Never evaluate JS.
    for key, prop in (("featureType", "OPT_FEATURE_TYPE"), ("ruleType", "RULE_TYPE")):
        mapping = js.split("Parser." + prop + "_TO_FULL = {", 1)[1].split("};", 1)[0]
        CODES[key].update(re.findall(r'"([^"]+)": "([^"]+)"', mapping))
    constants = {}
    for key, raw in re.findall(r'^Parser\.(\w+) = ["`](.*?)["`];$', js, re.M):
        constants[key] = re.sub(r"\$\{Parser\.(\w+)\}", lambda m: constants.get(m[1], ""), raw)
    for prop, key, raw in re.findall(r'^Parser\.SOURCE_JSON_TO_(DATE|FULL)\[Parser\.(\w+)\] = ["`](.*?)["`];$', js, re.M):
        value = re.sub(r"\$\{Parser\.(\w+)\}", lambda m: constants.get(m[1], ""), raw)
        if key in constants:
            (dates if prop == "DATE" else sources).setdefault(constants[key], value)



records = []
fluff = {}
with tarfile.open(archive) as tar:
    for member in tar:
        path = member.name.partition("/")[2]
        if not member.isfile():
            continue
        if path == "js/parser.js":
            metadata(tar.extractfile(member).read().decode())
        if path == "LICENSE.md":
            license_text = tar.extractfile(member).read().decode()
        if not path.startswith("data/") or not path.endswith(".json") or "foundry" in path:
            continue
        if "/generated/" in path:
            if path.endswith("gendata-spell-source-lookup.json"):
                classes = json.load(tar.extractfile(member))
            if not path.endswith(("gendata-tables.json", "gendata-variantrules.json")):
                continue
        data = json.load(tar.extractfile(member))
        if not isinstance(data, dict):
            continue
        for kind, group in data.items():
            if not isinstance(group, list):
                continue
            for row in group:
                if not isinstance(row, dict):
                    continue
                if kind in ("book", "adventure"):
                    sources[row["id"]] = row["name"]
                    dates[row["id"]] = row["published"]
                    if kind == "adventure":
                        adventures.add(row["id"])
                elif kind.endswith("Fluff"):
                    fluff[kind[:-5], row.get("name"), row.get("source")] = row
                elif kind not in ("converterSample", "renderdemo", "cr"):
                    records.append((kind, row))


sources.update({"5etools": "5etools reference", "Generic": "General reference",
                "TftYP": "Tales from the Yawning Portal", "Field Guide": "Field Guide"})
dates["TftYP"] = "2017-04-04"
dates["SRD 5.1"] = "2016"
dates["SRD 5.2.1"] = "2025"
sources.update({"SRD 5.1": "System Reference Document 5.1", "SRD 5.2.1": "System Reference Document 5.2.1"})
adventures.update(["TftYP", "DrDe"])
pages = []
audit = Counter()
seen = {}
topics = {}
base = {}


def edition(source, rule=None):
    if rule in ("classic", "one"):
        return 2014 if rule == "classic" else 2024
    if source in ("Field Guide", "Generic", "5etools"):
        return 0
    # Same release boundary as SourceUtil.isClassicSource. Year of publication is separate.
    return 2014 if dates[source] < dates["XPHB"] else 2024


def publish(name, category, source, page, blocks, context="", rule=None, identity=None):
    name = clean(name)
    blocks = [block for block in blocks if block]
    if not name or not blocks:
        audit["empty"] += 1
        audit["empty " + category] += 1
        return None
    spoiler = source in adventures or category == "Adventures"
    year = edition(source, rule)
    topic = (category, name.casefold().replace("’", "'"), context.casefold(), spoiler, identity)
    fingerprint = (topic, year, source, page, json.dumps(blocks, sort_keys=True, ensure_ascii=False))
    if fingerprint in seen:
        audit["repeated"] += 1
        return seen[fingerprint]
    index = len(pages)
    seen[fingerprint] = index
    group = topics.setdefault(topic, index)
    row = dict(id=index, topic=group, name=name, kind=category, source=source, book=sources.get(source, source),
               edition=year, year=dates.get(source, "")[:4], page=page, spoiler=spoiler, context=context, blocks=blocks)
    pages.append(row)
    return index


def chapter(x, source, category, ancestors=(), parent=None):
    title = clean(x.get("name") or sources[source])
    blocks = []
    children = []
    for child in x.get("entries", []):
        if isinstance(child, dict) and child.get("name") and child.get("type") in ("section", "entries"):
            children.append(child)
        else:
            content(blocks, child)
    links = []
    if children:
        blocks.append({"links": links, "label": "In this section"})
    if not blocks:
        return None
    # Chapter path distinguishes identical headings such as Treasure in different rooms.
    here = publish(title, category, source, x.get("page"), blocks, " › ".join(ancestors),
                   identity=(source, x.get("id") or x.get("page")))
    if here is None:
        return None
    if parent is not None:
        pages[here]["parent"] = parent
    for sub in children:
        index = chapter(sub, source, category, ancestors+(title,), here)
        if index is not None:
            links.append([pages[index]["name"], index])
    if children and not links:
        blocks.pop()
        pages[here]["blocks"] = blocks or [{"text": "This section contains illustrations only."}]
    return here


def variant(blocks, x):
    ref = x["_copy"]
    name, source = ref.get("name", ""), ref.get("source", "")
    if name:
        add(blocks, "text", f"Variant of {name} ({source}). Apply the changes below to the base entry.")
    for field, mods in ref.get("_mod", {}).items():
        for mod in arr(mods):
            part = SECTIONS.get(field, label(field)) if field not in ("*", "_") else "Details"
            if mod == "remove":
                add(blocks, "text", "Remove " + part.lower() + ".")
                continue
            if not isinstance(mod, dict):
                content(blocks, mod)
                continue
            mode = mod.get("mode")
            if mode == "replaceTxt":
                old = mod.get("replace", "")
                new = mod.get("with", "")
                if old and new and not any(c in old for c in "\\()[]^$"):
                    add(blocks, "text", clean(f"Replace “{old}” with “{new}”."))
            elif mode == "removeArr":
                add(blocks, "text", "Remove from " + part.lower() + " · " + fmt(mod.get("names", mod.get("items"))))
            elif mode == "setProp":
                add(blocks, "facts", [[label(mod.get("prop", field)), fmt(mod["value"]) or "None"]])
            elif "items" in mod:
                add(blocks, "heading", part + (" · Replace " + fmt(mod["replace"]) if "replace" in mod else " · Add"))
                content(blocks, mod["items"])
            else:
                add(blocks, "facts", [[label(mode), fmt({k:v for k,v in mod.items() if k != "mode"})]])


def features(blocks, kind, values):
    rows = []
    for ref in values:
        if isinstance(ref, dict):
            ref = ref.get(kind[:-1], "")
        if isinstance(ref, str) and ref:
            fields = ref.split("|")
            pos = 3 if kind == "classFeatures" else 5
            rows.append([fields[pos] if len(fields)>pos else "—", fields[0]])
    if rows:
        add(blocks, "table", rows, columns=["Level", "Feature"])


# Internal filter flags and presentation metadata have no place on a reference page.
SKIP = set("""name source page srd srd52 basicRules basicRules2024 freeRules2024 referenceSources reprintedAs
hasFluff hasFluffImages hasToken tokenUrl otherSources additionalSources entries edition uid id soundClip
tokenCustom tokenCredit altArt foundryTokenScale hasRefs isReprinted isNpc isNamedCreature shortName
classSource subclassSource raceSource alias header group template fluff inherits namePrefix nameSuffix
savingThrowForced savingThrowForcedSpell savingThrowForcedLegendary conditionInflict conditionInflictSpell
conditionInflictLegendary attachedItems attachedSpells classFeatureVariant isClassFeatureVariant
preparedSpells cantripProgression spellsKnownProgression preparedSpellsProgression optionalfeatureProgression
featProgression weaponProficienciesFilter includeSubclassesFrom classTableGroupsName armorProficienciesFilter
face back hasCardArt symbolImg entriesTemplate detail1 detail2 spellsKnownProgressionFixed
spellsKnownProgressionFixedAllowLowerLevel colLabels colStyles rows tables caption style data isHero isSidekick displayAs text entriesHigherLevel""".split())
PRIMARY = "className subclassShortName level raceName type rarity tier reqAttune prerequisite size alignment ac hp speed cr".split()


def entry(kind, x, name):
    blocks = []
    if kind in ("name", "encounter"):
        for table in x.get("tables", []):
            add(blocks, "heading", table.get("option", ""))
            cells = []
            for r in table.get("table", []):
                lo, hi = r.get("min"), r.get("max")
                cells.append([str(lo) if hi == lo or hi is None else f"{lo}–{hi}", fmt(r.get("result"))])
            add(blocks, "table", cells, columns=[table.get("diceExpression", "Roll"), label(kind)])
    elif kind in ("table", "tableGroup"):
        content(blocks, x)
    elif kind == "spell" and "range" in x:
        add(blocks, "facts", spell_facts(x, classes))
    else:
        if "_copy" in x:
            variant(blocks, x)
        if "apply" in x and isinstance(x["apply"], dict):
            root = x["apply"].get("_root", {})
            add(blocks, "facts", [[label(k), fmt(v, k)] for k, v in root.items() if fmt(v, k)])
            variant(blocks, {"_copy": x["apply"]})
        facts = []
        scores = all(k in x for k in ABILITIES)
        for key in dict.fromkeys(PRIMARY + list(x)):
            if (key in ("apply", "ingredients", "instructions") or key not in x or key in SKIP or key in SECTIONS or key.startswith("_") or
                    key.endswith(("Tags", "Filter", "Header")) or (scores and key in ABILITIES)):
                continue
            if "Tags" in key or key == "table" or (key == "type" and kind in ("magicItems","gems","artObjects")):
                continue
            if key == "type" and x[key] in ("entries", "section", "list", "table"):
                continue
            value = fmt(x[key], key)
            if key == "alignment":
                value = value.replace(", ", " ")
            if value:
                facts.append([label(key), value])
        add(blocks, "facts", facts)
        if x.get("table"):
            table = []
            for i, item in enumerate(x["table"], 1):
                if isinstance(item, dict):
                    low = item.get("min", i)
                    high = item.get("max", low)
                    roll = str(low) if low == high else f"{low}–{high}"
                    result = fmt({k:v for k,v in item.items() if k not in ("min","max")})
                else:
                    roll, result = str(i), fmt(item)
                table.append([roll, result or "—"])
            add(blocks, "table", table, columns=["Roll", "Result"])
        if scores:
            add(blocks, "scores", [str(x[k]) for k in ABILITIES])
    if kind not in ("table", "tableGroup"):
        content(blocks, x.get("entries") or x.get("text") or x.get("entriesTemplate"), x)
    if kind == "language" and not blocks:
        add(blocks, "facts", [["Language", name], ["Reference", sources[x["source"]] + ", p. " + str(x["page"])]])
    if x.get("ingredients"):
        add(blocks, "heading", "Ingredients")
        add(blocks, "list", [fmt(item) for item in x["ingredients"] if fmt(item)])
    if x.get("instructions"):
        add(blocks, "heading", "Instructions")
        content(blocks, x["instructions"], x)
    for key, title in SECTIONS.items():
        if not x.get(key):
            continue
        section = []
        content(section, x.get(key + "Header"), x)
        if key in ("classFeatures", "subclassFeatures"):
            features(section, key, x[key])
        elif key == "additionalSpells":
            for spells in arr(x[key]):
                if not isinstance(spells, dict):
                    content(section, spells)
                    continue
                for method, levels in spells.items():
                    if not isinstance(levels, dict):
                        continue
                    for level, choices in levels.items():
                        value = fmt(choices)
                        if value:
                            add(section, "facts", [[label(method) + (" · " + level if level != "_" else ""), value]])
        else:
            content(section, x[key], x, 1)
        if section:
            if section[0].get("heading", "").lower() != title.lower():
                add(blocks, "heading", title)
            blocks.extend(section)
    lore = fluff.get((kind, x.get("name"), x.get("source")), x.get("fluff", {}))
    if isinstance(lore, dict) and lore.get("entries"):
        desc = []
        content(desc, lore["entries"])
        if desc:
            add(blocks, "heading", "Background")
            blocks.extend(desc)
    if blocks and blocks[0].get("heading") == name:
        blocks.pop(0)
    return blocks


for kind, x in records:
    if kind == "itemEntry":
        ITEM_TEMPLATES[x["name"], x["source"]] = x["entriesTemplate"]
    if kind in ("itemType", "itemProperty"):
        first = (x.get("entries") or [{}])[0]
        name = x.get("name") or (first.get("name") if isinstance(first, dict) else None)
        if name:
            (TYPES if kind == "itemType" else PROPERTIES)[x["abbreviation"]] = name

copies = []
for kind, x in records:
    if kind == "magicvariant":
        x = {**x, **x.get("inherits", {})}
    source = x.get("source") or x.get("id") or "5etools"
    if kind in ("adventureData", "bookData"):
        category = "Adventures" if kind == "adventureData" else "Books"
        for section in x["data"]:
            chapter(section, source, category)
        continue
    name = x.get("name") or x.get("caption") or x.get("abbreviation") or x.get("type")
    if not isinstance(name, str) or not name:
        continue
    if kind in ("itemProperty", "itemType"):
        name = (PROPERTIES if kind == "itemProperty" else TYPES).get(name, name)
    if kind in ("reducedItemProperty", "reducedItemType"):
        name = (PROPERTIES if kind == "reducedItemProperty" else TYPES).get(name, name)
    ref = x.get("_copy", {})
    if ref.get("name") == name and ref.get("source") == source and not ref.get("_mod"):
        audit["compatibility aliases"] += 1
        continue
    blocks = entry(kind, x, name)
    context = " · ".join(str(x[k]) for k in ("className", "subclassShortName", "raceName", "pantheon", "set") if x.get(k))
    if kind in ("classFeature", "subclassFeature") and x.get("level"):
        context += " · Level " + str(x["level"])
    if kind.startswith("reducedItem"):
        context = "Quick reference"
    index = publish(name, CATEGORIES.get(kind, label(kind)), source, x.get("page"), blocks, context, x.get("edition"))
    if index is not None:
        base.setdefault((kind, str(x.get("name")).casefold(), source), index)
        if x.get("abbreviation"):
            base.setdefault((kind, x["abbreviation"].casefold(), source), index)
        if "_copy" in x:
            ref = x["_copy"]
            copies.append((index, (kind, ref.get("name", ref.get("abbreviation", "")).casefold(), ref.get("source", source))))

for index, key in copies:
    if key in base and index != base[key]:
        pages[index]["blocks"].insert(0, {"links": [[pages[base[key]]["name"], base[key]]], "label": "Base entry"})
    else:
        audit["base unavailable"] += 1
        audit["base " + key[0]] += 1


def srd(version, year):
    pdf = download(f"{year}.pdf", f"https://media.dndbeyond.com/compendium-images/srd/{version[:3]}/SRD_CC_v{version}.pdf")
    xml = subprocess.check_output(["pdftohtml", "-xml", "-stdout", "-i", str(pdf)], stderr=subprocess.DEVNULL)
    fonts = {}
    source = "SRD " + version
    previous = None
    for page in ElementTree.fromstring(re.sub(rb"</?[ib]>", b"", xml)).findall("page"):
        number = int(page.get("number"))
        fonts.update({f.get("id"): f.attrib for f in page.findall("fontspec")})
        width, height = int(page.get("width")), int(page.get("height"))
        lines = []
        for node in page.findall("text"):
            top, left = int(node.get("top")), int(node.get("left"))
            text = clean("".join(node.itertext()))
            if not text or top > height * .94:
                continue
            font = fonts[node.get("font")]
            heading = int(font["size"]) >= 18 and font["color"] in ("#943634", "#88191f")
            column = int(left > width * .50 and number > 1)
            lines.append((column, top, left, heading, text))
        lines.sort(key=lambda l: (l[0], l[1], l[2]))
        # Poppler emits table cells and mixed-font runs as separate fragments.
        merged = []
        for col, top, left, heading, text in lines:
            if merged and merged[-1][0] == col and abs(merged[-1][1]-top) < 3:
                merged[-1][3].append((left, text))
            else:
                merged.append([col, top, heading, [(left, text)]])
        blocks = []
        last = -100
        column = -1
        for col, top, heading, runs in merged:
            text = " ".join(t for _, t in sorted(runs))
            if heading:
                add(blocks, "heading", text)
            elif blocks and "text" in blocks[-1] and col == column and top-last < 25:
                prev = blocks[-1]["text"]
                if prev.endswith("-") and text[0].islower():
                    blocks[-1]["text"] = prev[:-1] + text
                else:
                    blocks[-1]["text"] += ("\n" if len(prev.split("\n")[-1]) < 34 else " ") + text
            else:
                add(blocks, "text", text)
            column, last = col, top
        if not blocks:
            continue
        for block in blocks:
            lines = block.get("text", "").splitlines()
            if len(lines) >= 2 and all(re.match(r"^(Casting Time|Range|Components|Duration|Saving Throws|Skills|Senses|Languages|Challenge|Speed|Armor Class|Hit Points): .+", line, re.I) for line in lines):
                del block["text"]
                block["facts"] = [line.split(": ", 1) for line in lines]
        title = next((b["heading"] for b in blocks if "heading" in b), source)
        here = publish(title + " · Page " + str(number), "D&D Beyond", source, number, blocks, identity=source)
        if previous is not None:
            pages[previous]["next"] = here
            pages[here]["previous"] = previous
        previous = here


srd("5.1", 2014)
srd("5.2.1", 2024)
publish("Credits & licenses", "Sources", "Field Guide", None,
        [{"text": clean(p)} for p in license_text.split("\n\n") if p.strip()])

# A broken import must never replace a usable offline index.
editions = Counter()
block_types = Counter()
problems = []
pending = out / "entries.tmp"
with gzip.GzipFile(pending, "wb", compresslevel=5, mtime=0) as stream:
    for i, row in enumerate(pages):
        assert row["id"] == i and row["blocks"] and row["name"]
        assert row["edition"] in (0, 2014, 2024)
        assert row["edition"] or row["source"] in ("Field Guide", "Generic", "5etools")
        assert pages[row["topic"]]["kind"] == row["kind"]
        assert not row["edition"] or re.fullmatch(r"\d{4}", row["year"])
        assert sum("heading" not in block for block in row["blocks"]) > 0
        editions[row["edition"]] += 1
        for key in ("parent", "next", "previous"):
            if key in row:
                assert pages[row[key]]["source"] == row["source"]
        for b in row["blocks"]:
            block_types[next(iter(b))] += 1
            for field in ("text", "heading", "quote"):
                if field in b:
                    assert isinstance(b[field], str) and b[field].strip()
            for field in ("list", "columns", "scores"):
                if field in b:
                    assert all(isinstance(value, str) for value in b[field])
            if "scores" in b:
                assert len(b["scores"]) == 6
            if "links" in b:
                assert b["links"] and all(name and 0 <= target < len(pages) for name, target in b["links"])
            if "table" in b:
                assert all(isinstance(cell, str) for cells in b["table"] for cell in cells)
                assert all(len(cells) == len(b["columns"]) for cells in b["table"])
            if "facts" in b:
                for pair in b["facts"]:
                    if len(pair) != 2 or not all(isinstance(v, str) and v.strip() for v in pair):
                        problems.append((i, row["name"], str(pair)[:100]))
        line = json.dumps(row, ensure_ascii=False, separators=(",", ":"))
        if re.search(r"\{#|\{@|\{=|\{\{|<\$", line):
            problems.append((i, row["name"], "tag"))
        stream.write((line + "\n").encode())
print(len(pages), "entries across", len(topics), "topics", editions, audit, block_types)
print("Problems", len(problems), problems[:10])
assert not problems and not audit["empty"] and not audit["base unavailable"]
pending.replace(out / "entries.gz")
