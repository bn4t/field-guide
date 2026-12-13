"""Convert the reference's nested entries to reader blocks. All user-visible values are text."""
import re


ABILITIES = ("str", "dex", "con", "int", "wis", "cha")
SIZES = dict(T="Tiny", S="Small", M="Medium", L="Large", H="Huge", G="Gargantuan")
ALIGN = dict(L="Lawful", N="Neutral", E="Evil", G="Good", C="Chaotic", U="Unaligned", A="Any", NX="Neutral", NY="Neutral")
LABELS = dict(ac="Armor class", hp="Hit points", cr="Challenge", skill="Skills", save="Saving throws",
              passive="Passive Perception", resist="Resistances", immune="Immunities", vulnerable="Vulnerabilities",
              reqAttune="Attunement", hd="Hit die", className="Class", subclassShortName="Subclass",
              dmg1="Damage", dmg2="Versatile damage", dmgType="Damage type", scfType="Focus type",
              bonusAc="AC bonus", spellcastingAbility="Spellcasting ability", ability="Ability scores",
              speed="Speed", property="Properties", conditionImmune="Condition immunities",
              value="Price", proficiency="Saving throws", prerequisite="Prerequisites")
CATEGORIES = dict(spell="Spells", monster="Monsters", item="Items", baseitem="Items", magicvariant="Items",
    race="Species", subrace="Species", feat="Feats", background="Backgrounds", action="Actions",
    condition="Conditions", classFeature="Class features", subclassFeature="Subclass features",
    variantrule="Rules", optionalfeature="Optional features", table="Tables", tableGroup="Tables",
    subclass="Subclasses", skill="Skills", deity="Deities", charoption="Character options",
    monsterfeatures="Monster features", makebrewCreatureAction="Monster actions", makebrewCreatureTrait="Monster traits",
    legendaryGroup="Legendary groups", card="Cards", deck="Decks", hazard="Hazards", recipe="Recipes",
    trap="Traps", language="Languages", vehicle="Vehicles", reward="Rewards", object="Objects", sense="Senses",
    disease="Diseases", itemProperty="Item properties", itemType="Item types", psionic="Psionics")
CATEGORIES.update(itemGroup="Item groups", itemMastery="Item mastery", itemEntry="Item templates",
    monsterTemplate="Monster templates", legendaryGroupTemplate="Legendary group templates", itemTypeAdditionalEntries="Item types",
    reducedItemProperty="Item properties", reducedItemType="Item types", vehicleUpgrade="Vehicle upgrades",
    name="Names", encounter="Encounters", encounterShape="Encounter shapes", status="Statuses", facility="Facilities",
    magicItems="Magic item tables", artObjects="Art objects", dragon="Dragon hoards", individual="Individual treasure",
    hoard="Treasure hoards", boon="Boons", cult="Cults", languageScript="Scripts", crochetPattern="Crochet patterns",
    lifeBackground="Life backgrounds", lifeClass="Life classes")
CATEGORIES["class"] = "Classes"
CODES = {"featureType": {}, "ruleType": {}, "preparedSpellsChange": {"restLong": "Long rest", "level": "Level up"}}
ITEM_TEMPLATES = {}
SECTIONS = dict(trait="Traits", action="Actions", reaction="Reactions", legendary="Legendary actions",
    spellcasting="Spellcasting", bonus="Bonus actions", mythic="Mythic actions", variant="Variants",
    entriesHigherLevel="At higher levels", additionalEntries="Additional details", regionalEffects="Regional effects",
    lairActions="Lair actions", classFeatures="Class features", subclassFeatures="Subclass features",
    classTableGroups="Class progression", subclassTableGroups="Subclass progression", startingEquipment="Starting equipment",
    startingProficiencies="Starting proficiencies", multiclassing="Multiclassing", additionalSpells="Additional spells")
TAGS = dict(h="Hit: ", actSaveFail="Failure: ", actSaveSuccess="Success: ", recharge="(Recharge 6)",
    actSaveSuccessOrFail="Success or failure: ", actTrigger="Trigger: ", actResponse="Response: ",
    hom="Hit or miss: ", hitYourSpellAttack="your spell attack modifier", dcYourSpellSave="your spell save DC",
    actSaveFailBy="Failure by ", actSaveFailBy5="Failure by 5 or more: ")
DAMAGE = dict(A="Acid", B="Bludgeoning", C="Cold", F="Fire", O="Force", L="Lightning", N="Necrotic",
              P="Piercing", I="Poison", Y="Psychic", R="Radiant", S="Slashing", T="Thunder")
TYPES = {}
PROPERTIES = {}


def label(key):
    if "|" in key:
        return label(key.split("|")[0])
    if key in ABILITIES:
        return key.upper()
    name = re.sub(r"([a-z])([A-Z])", r"\1 \2", key).replace("_", " ")
    return LABELS.get(key, name[:1].upper() + name[1:])


def tag(m):
    key, raw = m.groups()
    if not raw:
        return TAGS.get(key, "")
    fields = raw.split("|")
    first = fields[0]
    if key == "unit" and len(fields) >= 3:
        return fields[1] if first == "1" else fields[2]
    if key == "dc":
        return "DC " + first
    if key == "hit" and first.isdigit():
        return "+" + first
    if key == "recharge":
        return "(Recharge " + first + "–6)"
    if key == "actSave":
        return first.upper() + " save: "
    if key in ("atk", "atkr"):
        return {"mw": "Melee weapon attack", "rw": "Ranged weapon attack",
                "ms": "Melee spell attack", "rs": "Ranged spell attack", "m": "Melee attack",
                "r": "Ranged attack", "m,r": "Melee or ranged attack", "mw,rw": "Melee or ranged weapon attack"}.get(raw, "Attack") + ": "
    if key in ("spell", "item", "creature", "condition", "action", "race", "skill", "variantrule",
               "feat", "background", "sense", "disease", "status", "object", "table", "hazard") and len(fields) > 2:
        return fields[2] or first
    return first


def clean(text, data=None):
    text = str(text).replace("-‐‑", "-").replace("summonSpellLevel", "the spell’s level")
    text = re.sub(r"#c\b", " (cantrip)", text)
    def substitute(m):
        field = m[1].split("/")[0]
        if "item." in field:
            field = field.split("item.")[-1]
            return fmt((data or {}).get(field)) or {"resist": "damage type", "detail1": "item detail", "detail2": "item detail"}.get(field, field)
        return str((data or {}).get(field, {"baseName": "item", "baseNameLower": "item"}.get(field, label(field))))
    text = re.sub(r"\{=([^{}]+)\}", substitute, text)
    text = re.sub(r"\{\{([^{}]+)\}\}", substitute, text)
    text = re.sub(r"<\$([^>]+?)\$>", lambda m: label(m[1].split("__")[0]), text)
    while "{@" in text:
        new = re.sub(r"\{@(\w+)(?:\s+([^{}]*))?\}", tag, text)
        if new == text:
            break
        text = new
    text = re.sub(r"\b([\w’' -]+)\|[A-Za-z0-9_-]+(?:\|[\w’' -]*)*", r"\1", text)
    return re.sub(r"[ \t\xa0]+", " ", text.replace("\u00ad", "")).strip()


def arr(value):
    return value if isinstance(value, list) else [value]


def fmt(x, key=""):
    if isinstance(x, list):
        return ", ".join(filter(None, (fmt(v, key) for v in x)))
    if isinstance(x, dict):
        if x.get("type") in ("image", "gallery", "map") or ("href" in x and "width" in x):
            return clean(x.get("title", ""))
        if x.get("type") == "ingredient":
            return clean(x.get("entry", ""), x)
        if key == "initiative":
            if x.get("proficiency") in (1, 2):
                return ("Double proficiency" if x["proficiency"] == 2 else "Proficiency") + (" with advantage" if x.get("advantageMode") == "adv" else "")
            if x.get("advantageMode") == "adv":
                return "Advantage"
        if key == "cr" and "cr" in x:
            return str(x["cr"]) + "".join(" · " + label(k) + " " + fmt(v) for k,v in x.items() if k != "cr")
        if key == "ability" and "weighted" in x.get("choose", {}):
            choice = x["choose"]["weighted"]
            return "Assign " + ", ".join(f"{i:+}" for i in choice["weights"]) + " among " + ", ".join(choice["from"]).upper()
        if "roll" in x and isinstance(x["roll"], dict):
            return "–".join(map(str, x["roll"].values()))
        if "number" in x and "faces" in x:
            return f"{x['number']}d{x['faces']}"
        if "average" in x and "formula" in x:
            return f"{x['average']} ({x['formula']})"
        if "ac" in x:
            return str(x["ac"]) + (" (" + fmt(x["from"]) + ")" if x.get("from") else "") + (" " + fmt(x["condition"]) if x.get("condition") else "")
        if "alignment" in x:
            return fmt(x["alignment"], "alignment") + (" " + str(x["chance"]) + "%" if "chance" in x else "")
        if "type" in x and key == "type":
            return fmt(x["type"]) + (" (" + fmt(x["tags"]) + ")" if x.get("tags") else "")
        if "number" in x and "unit" in x:
            return f"{x['number']} {x['unit']}" + (" action" if x["unit"] == "bonus" else "")
        if "number" in x and "condition" in x:
            return str(x["number"]) + " ft. " + fmt(x["condition"])
        if "name" in x or "entry" in x or "entries" in x or "items" in x:
            return " ".join(filter(None, [fmt(x.get(k)) for k in ("name", "entry", "entries", "items")]))
        if "text" in x:
            return fmt(x["text"])
        if "special" in x:
            return fmt(x["special"])
        parts = []
        for k, v in x.items():
            if k in ("source", "id", "page", "style", "data", "displayMode", "type" if len(x)>1 else "") or k.startswith("_"):
                continue
            text = fmt(v, key if key == "speed" else k)
            if text:
                parts.append(label(k) if v is True else label(k) + " " + text)
        return ", ".join(parts)
    if x is None:
        return ""
    if isinstance(x, bool):
        return ("Required" if key == "reqAttune" else "Yes") if x else "No"
    if isinstance(x, (float, int)):
        if key == "value":
            return f"{x / 100:g} gp" if x % 100 == 0 else f"{x:g} cp"
        if key == "weight":
            return f"{x:g} lb."
        if key in ("speed", "darkvision", "blindsight", "truesight"):
            return f"{x:g} ft."
        return str(x)
    if key in CODES:
        return CODES[key].get(x, x)
    if "|" in x and "{" not in x and "\n" not in x:
        x = x.split("|")[0]
    if key in ("type", "property", "dmgType", "size", "alignment"):
        code = x.split("|")[0]
        return {"type": TYPES, "property": PROPERTIES, "dmgType": DAMAGE, "size": SIZES, "alignment": ALIGN}[key].get(code, code)
    if key in ("ability", "spellcastingAbility", "proficiency") and x in ABILITIES:
        return x.upper()
    if x in ("anyArtisansTool", "weaponSimpleMelee", "weaponMartialMelee", "focusSpellcastingArcane", "weaponSimple", "weaponMartial"):
        return label(x).lower()
    return clean(x)


def add(blocks, kind, value, **extra):
    if value and (kind != "heading" or not blocks or blocks[-1].get("heading") != value):
        blocks.append({kind: value, **extra})


def content(blocks, value, data=None, depth=0):
    """Keep headings, paragraphs, lists, and tables distinct at every nesting level."""
    if value is None:
        return
    if isinstance(value, list):
        for child in value:
            content(blocks, child, data, depth)
        return
    if not isinstance(value, dict):
        if isinstance(value, str) and value.startswith("{#itemEntry "):
            ref = value[12:-1].split("|")
            content(blocks, ITEM_TEMPLATES[ref[0], ref[1] if len(ref)>1 else "DMG"], data, depth)
            return
        add(blocks, "text", clean(value, data))
        return
    x = value
    typ = x.get("type", "")
    if typ in ("image", "gallery", "map"):
        return
    if typ == "ingredient":
        add(blocks, "text", clean(x.get("entry", ""), x))
        return
    if typ == "list":
        items = []
        for v in x.get("items", []):
            if isinstance(v, dict) and v.get("type") in ("table", "list", "entries", "inset"):
                add(blocks, "list", items)
                items = []
                content(blocks, v, data, depth+1)
            elif text := clean(fmt(v), data):
                items.append(text)
        add(blocks, "list", items)
        return
    title = clean(x.get("name") or x.get("caption") or x.get("title") or "", data)
    if title:
        add(blocks, "heading", title, depth=min(depth, 2))
    start = len(blocks)
    for field in ("intro", "headerEntries"):
        content(blocks, x.get(field), data, depth+1)
    if "rows" in x or "rowsSpellProgression" in x:
        labels = [fmt(c) for c in x.get("colLabels", [])]
        cells = []
        for row in x.get("rows", x.get("rowsSpellProgression", [])):
            values = row.get("row", []) if isinstance(row, dict) else row
            cells.append([fmt(c) or "—" for c in arr(values)])
        if "rowsSpellProgression" in x or (data and data.get("classFeatures") and len(cells)==20):
            labels.insert(0, "Level")
            for i, row in enumerate(cells, 1):
                row.insert(0, str(i))
        if cells:
            width = max(len(labels), max(map(len, cells)))
            if width:
                add(blocks, "table", [row + ["—"]*(width-len(row)) for row in cells], columns=labels+[""]*(width-len(labels)))
    if typ in ("quote", "insetReadaloud"):
        add(blocks, "quote", clean(fmt(x.get("entries", [])), data) + (" — " + fmt(x["by"]) if x.get("by") else ""))
    else:
        for key in ("entry", "entries", "text", "items", "tables", "lines", "by"):
            content(blocks, x.get(key), data, depth+1)
    if "spells" in x or any(k in x for k in ("will", "daily", "rest", "constant", "weekly")):
        facts = []
        for key in ("constant", "will", "daily", "rest", "weekly", "spells"):
            for k, v in (x[key].items() if isinstance(x.get(key), dict) else [("", x.get(key))]):
                if v:
                    name = ("Level " + k if key == "spells" else "At will" if key == "will" else label(key) + " " + k)
                    if key in ("daily", "rest", "weekly") and k.endswith("e"):
                        name = label(key) + " · " + k[:-1] + " each"
                    facts.append([name.strip(), fmt(v)])
        add(blocks, "facts", facts)
    for field in ("footerEntries", "outro", "footnotes"):
        content(blocks, x.get(field), data, depth+1)
    if len(blocks) == start:
        if title:
            if blocks and blocks[-1].get("heading") == title:
                blocks.pop()
        add(blocks, "text", clean(fmt(x), data))


def spell_facts(x, classes):
    school = dict(A="Abjuration", C="Conjuration", D="Divination", E="Enchantment", V="Evocation",
                  I="Illusion", N="Necromancy", T="Transmutation").get(x.get("school"), "")
    level = "Level " + str(x["level"]) if x.get("level") else "Cantrip"
    facts = [["Spell", level + " · " + school + (" · Ritual" if x.get("meta", {}).get("ritual") else "")]]
    for t in x.get("time", []):
        facts.append(["Casting time", clean(fmt(t) + " " + t.get("condition", ""))])
    r = x.get("range", {})
    d = r.get("distance", {})
    distance = clean(f"{d.get('amount', '')} {d.get('type', '')}")
    if r.get("type") not in ("point", "special"):
        distance = "Self (" + distance + " " + r["type"] + ")"
    facts.append(["Range", distance or "Special"])
    c = x.get("components", {})
    if c:
        material = fmt(c["m"]) if isinstance(c.get("m"), (dict, str)) else ""
        facts.append(["Components", ", ".join(k.upper() for k in c) + (" (" + material + ")" if material else "")])
    for t in x.get("duration", []):
        duration = t.get("duration", {})
        unit = duration.get("type", t["type"])
        if duration.get("amount", 0) > 1:
            unit += "s"
        unit = {"instant": "Instantaneous", "permanent": "Permanent", "special": "Special"}.get(unit, unit)
        value = ("Concentration, up to " if t.get("concentration") else "") + str(duration.get("amount", "")) + " " + unit
        if t.get("ends"):
            value += " (" + ", ".join(t["ends"]) + ")"
        facts.append(["Duration", clean(value)])
    lookup = classes.get(x["source"].lower(), {}).get(x["name"].lower(), {}).get("class", {})
    if lookup:
        facts.append(["Classes", ", ".join(sorted(set(k for group in lookup.values() for k in group)))])
    return facts
