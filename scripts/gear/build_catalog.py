"""Build battleplanner.gear-catalog.v1 from downloaded brybry files.

Usage: python -I build_catalog.py <download-dir> <out.json>
Reads only JSON data; executes nothing from the download dir.
"""
import sys, os, json, re, hashlib, collections, datetime
sys.stdout.reconfigure(encoding="utf-8")
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import resolve as R

D, OUT = sys.argv[1], sys.argv[2]
BASE = "https://pokemon.brybry.ch/masters"
FILES = {
    "DeckItem.json": "data/proto/DeckItem.json",
    "DeckItemParam.json": "data/proto/DeckItemParam.json",
    "DeckItemConfig.json": "data/proto/DeckItemConfig.json",
    "SkillDeckItemSkillFeatherItem.json": "data/proto/SkillDeckItemSkillFeatherItem.json",
    "SkillDeckItemParamLot.json": "data/proto/SkillDeckItemParamLot.json",
    "SkillDeckItemLotParamCoefficient.json": "data/proto/SkillDeckItemLotParamCoefficient.json",
    "SkillDeckItemNumLot.json": "data/proto/SkillDeckItemNumLot.json",
    "SkillDeckItemConditionTeamSkillTagLot.json": "data/proto/SkillDeckItemConditionTeamSkillTagLot.json",
    "SkillDeckItemEffect.json": "data/proto/SkillDeckItemEffect.json",
    "SkillDeckItemEffectLot.json": "data/proto/SkillDeckItemEffectLot.json",
    "lsd_deck_item_name.json": "data/lsd/deck_item_name_en.json",
    "lsd_skill_deck_item_skill_feather_item_name.json": "data/lsd/skill_deck_item_skill_feather_item_name_en.json",
    "lsd_team_skill_tag.json": "data/lsd/team_skill_tag_en.json",
    "lsd_passive_skill_name.json": "data/lsd/passive_skill_name_en.json",
    "lsd_passive_skill_name_parts.json": "data/lsd/passive_skill_name_parts_en.json",
    "lsd_passive_skill_description.json": "data/lsd/passive_skill_description_en.json",
    "lsd_passive_skill_description_parts.json": "data/lsd/passive_skill_description_parts_en.json",
    "lsd_passive_skill_and_move_number.json": "data/lsd/passive_skill_and_move_number_en.json",
    "lsd_tag_name_with_prepositions.json": "data/lsd/tag_name_with_prepositions_en.json",
    "lsd_move_name.json": "data/lsd/move_name_en.json",
    "slim_digit.json": "data-slim/move-and-passive-skill-digit.json",
    "version_release_dates.json": "data/custom/version_release_dates.json",
}
L = R.L
TYPES = ["Normal", "Fire", "Water", "Electric", "Grass", "Ice", "Fighting", "Poison", "Ground", "Flying",
         "Psychic", "Bug", "Rock", "Ghost", "Dragon", "Dark", "Steel", "Fairy"]
STAT = {"HP": "hp", "ATK": "attack", "DEF": "defense", "SPA": "specialAttack", "SPD": "specialDefense", "SPE": "speed",
        "hp": "hp", "atk": "attack", "def": "defense", "spa": "specialAttack", "spd": "specialDefense", "spe": "speed"}
ENGINE_STATS = {"attack", "specialAttack"}

sources = []
for local, remote in FILES.items():
    b = open(os.path.join(D, local), "rb").read()
    sources.append({"url": f"{BASE}/{remote}", "sha256": hashlib.sha256(b).hexdigest(), "bytes": len(b)})
versions = L("version_release_dates.json")
game_version = versions[0]["version"]

cfg = {x["deckItemConfigId"]: x["value"] for x in L("DeckItemConfig.json")}
params = {x["deckItemParamId"]: x for x in L("DeckItemParam.json")}
BREAKS = [1, 3, 6, 9, 12, 15]

def param_entry(pid):
    p = params[str(pid)]
    st = STAT[p["Boost"]]
    return {"stat": st, "engineUses": st in ENGINE_STATS, "deckItemParamId": str(pid),
            "valueAtLevel": {str(lv): p[f"Lv{lv}Boost"] for lv in BREAKS}}

names = L("lsd_deck_item_name.json")
gear = []
skill_gear_bases = []
for x in L("DeckItem.json"):
    if x["u10"] == 1:
        skill_gear_bases.append({"itemId": x["itemId"], "name": names.get(x["itemId"]), "slot": x["equipmentType"]})
        continue
    ps = [param_entry(x["deckItemParamId"])]
    if x["u9"] != -1:
        ps.append(param_entry(x["u9"]))
    gear.append({"itemId": x["itemId"], "name": names.get(x["itemId"]), "slot": x["equipmentType"],
                 "rarity": x["rarity"], "typeId": x["Type"], "type": TYPES[x["Type"] - 1], "params": ps})

# ---- skill gear ----
tag_names = L("lsd_team_skill_tag.json")
def tag_cat(i):
    return "type" if 20010000 <= i <= 20019999 else "region" if 20020000 <= i <= 20029999 else \
        "trainerGroup" if 20030000 <= i <= 20039999 else "misc"
tag_lot = L("SkillDeckItemConditionTeamSkillTagLot.json")
tags = {}
tag_sets = collections.defaultdict(list)
for t in tag_lot:
    i = t["teamSkillTagId"]
    tags[str(i)] = {"themeId": i, "name": tag_names.get(str(i)), "category": tag_cat(i)}
    e = {"themeId": i, "scheduleId": t["scheduleId"]}
    if t["u3"]:
        e["fixedSlot"] = t["u3"]
    tag_sets[t["setId"]].append(e)

coef = {STAT[c["stat"]]: c["coefficient"] for c in L("SkillDeckItemLotParamCoefficient.json")}
stat_pools = collections.defaultdict(lambda: collections.defaultdict(list))
for p in L("SkillDeckItemParamLot.json"):
    st = STAT[p["stat"]]
    c = coef.get(st, 1)
    stat_pools[str(p["skillDeckItemNumLot"])][p["equipmentType"]].append({
        "stat": st, "engineUses": st in ENGINE_STATS, "rawMin": p["minStat"], "rawMax": p["maxStat"],
        "coefficient": c, "min": p["minStat"] * c, "max": p["maxStat"] * c,
        "entryWeight": p["entryWeight"], "isPriority": p["isPriority"]})
slot_counts = collections.defaultdict(list)
for n in L("SkillDeckItemNumLot.json"):
    slot_counts[n["numLot"]].append({"count": n["numGuaranteedSlots"], "entryWeight": n["entryWeight"]})

# effects
FAMILY = {"3001": "moveDamage", "3002": "syncMoveDamage", "3003": "damageReduction"}
ENGINE_FIELD = {"moveDamage": "moveDamagePercent", "syncMoveDamage": "syncDamagePercent", "damageReduction": None}
STATUS = {"burned": "burn", "frozen": "freeze", "paralyzed": "paralysis", "poisoned": "poison", "asleep": "sleep"}
INTERF = {"confused": "confusion", "flinching": "flinch", "trapped": "trap"}

def condition(desc):
    d = desc.lower()
    c = {}
    m = re.search(r"\b(normal|fire|water|electric|grass|ice|fighting|poison|ground|flying|psychic|bug|rock|ghost|dragon|dark|steel|fairy)-type", d)
    if m:
        c["moveTypeId"] = TYPES.index(m.group(1).capitalize()) + 1
    if "physical" in d: c["moveCategory"] = "physical"
    if "special" in d: c["moveCategory"] = "special"
    if "critical hit" in d: c["critical"] = True
    if "status condition, flinching, confused, or trapped" in d:
        c["target"] = "statusOrInterference"
    elif "flinching, confused, or trapped" in d:
        c["target"] = "interference"
    elif "targets that are affected by a status condition" in d:
        c["target"] = "anyStatus"
    else:
        for k, v in {**STATUS, **INTERF}.items():
            if re.search(r"(target is|targets that are|against targets that are) " + k, d):
                c["target"] = v
    if "weather conditions, a terrain, or a zone are in effect" in d:
        c["field"] = "anyWeatherTerrainZone"
    else:
        m = re.search(r"weather is (sunny|rainy)|during a (hailstorm|sandstorm)|terrain is (\w+) terrain|zone is an? (\w+) zone", d)
        if m:
            if m.group(1): c["weather"] = {"sunny": "sun", "rainy": "rain"}[m.group(1)]
            elif m.group(2): c["weather"] = {"hailstorm": "hail", "sandstorm": "sandstorm"}[m.group(2)]
            elif m.group(3): c["terrain"] = m.group(3)
            else: c["zoneTypeId"] = TYPES.index(m.group(4).capitalize()) + 1
    if "in a pinch" in d: c["user"] = "pinch"
    elif "hp is full" in d: c["user"] = "fullHp"
    elif "when it is affected by a status condition" in d or "while it is affected by a status condition" in d: c["user"] = "statusCondition"
    if "hit by" in d:  # damage reduction: what kind of incoming hit
        if "attack move or sync move" in d or "attack moves or sync moves" in d: c["incoming"] = "moveOrSync"
        elif "physical attack move" in d: c["incoming"] = "physicalMove"
        elif "special attack move" in d: c["incoming"] = "specialMove"
        elif "physical sync move" in d: c["incoming"] = "physicalSync"
        elif "special sync move" in d: c["incoming"] = "specialSync"
        elif "sync move" in d: c["incoming"] = "sync"
        elif "attack move" in d: c["incoming"] = "move"
        if "moveCategory" in c and "incoming" in c: del c["moveCategory"]
    return c or {"always": True}

effects = {}
for e in L("SkillDeckItemEffect.json"):
    i = str(e["passiveSkillId"])
    fam = FAMILY[i[:4]]
    desc = R.pdesc(i)
    pct = int(i[-2:])
    per = [v for v in R.params(i) if v and str(v).startswith("per_")]
    assert per and int(per[0][4:]) == pct, i
    effects[i] = {"passiveSkillId": int(i), "name": R.pname(i), "description": desc, "family": fam,
                  "group": int(i[4:6]), "percent": pct, "isBest": e["isBest"], "condition": condition(desc),
                  "engineField": ENGINE_FIELD[fam]}
effect_sets = collections.defaultdict(list)
for x in L("SkillDeckItemEffectLot.json"):
    en = {"passiveSkillId": x["passiveSkillId"], "entryWeight": x["u4"]}
    if x["u3"]:
        en["fixedSlot"] = x["u3"]
    effect_sets[x["skillSetId"]].append(en)

fnames = L("lsd_skill_deck_item_skill_feather_item_name.json")
feathers = []
for f in L("SkillDeckItemSkillFeatherItem.json"):
    special = f["skillFeatherItemDescription"] == "9302"
    feathers.append({"itemId": f["itemId"], "name": fnames.get(f["itemId"]), "rarity": f["rarity"],
                     "kind": "special" if special else "standard",
                     "tagSlotLot": str(f["teamSkillTagNumLot"]), "tagSetId": f["teamSkillTagLotSetId"],
                     "statSlotLot": str(f["statsNumLot"]), "statPoolId": str(f["statsParamLot"]),
                     "effectSlotLot": str(f["skillNumLot"]), "effectSetId": f["skillSetId"]})

catalog = {
    "schema": "battleplanner.gear-catalog.v1",
    "gameVersion": game_version,
    "generatedAt": datetime.datetime.now(datetime.timezone.utc).replace(microsecond=0).isoformat(),
    "provider": "brybry",
    "sources": sources,
    "notes": [
        "See docs/GEAR.md for semantics, stacking rules and open questions.",
        "Stat keys use BattlePlanner names; engineUses marks the stats the damage engine reads today (attack, specialAttack).",
        "Type gear values exist only at levels 1, 3, 6, 9, 12 and 15 in the source; other levels are not in the data.",
    ],
    "slots": [{"slot": "Bandana", "equipmentSlot": 1}, {"slot": "Bracelet", "equipmentSlot": 2}, {"slot": "Pin", "equipmentSlot": 3}],
    "typeGear": {
        "levelBreakpoints": BREAKS,
        "maxLevel": int(cfg["lv_limit_phase.4.max_level"]),
        "levelCapPhases": [int(cfg[f"lv_limit_phase.{k}.max_level"]) for k in range(5)],
        "typeMatchRatePercent": int(cfg["param.type_match_effect_rate"]),
        "typeMismatchRatePercent": int(cfg["param.type_mismatch_effect_rate"]),
        "items": gear,
    },
    "skillGear": {
        "baseItems": skill_gear_bases,
        "statPools": {k: dict(v) for k, v in stat_pools.items()},
        "slotCountLots": dict(slot_counts),
        "themes": tags,
        "themeSets": dict(tag_sets),
        "effects": effects,
        "effectSets": dict(effect_sets),
        "feathers": feathers,
    },
}
os.makedirs(os.path.dirname(OUT), exist_ok=True)
with open(OUT, "w", encoding="utf-8", newline="\n") as fh:
    json.dump(catalog, fh, ensure_ascii=False, indent=1)
    fh.write("\n")
print("version", game_version, "typeGear", len(gear), "effects", len(effects), "feathers", len(feathers),
      "themeSets", len(tag_sets), "effectSets", len(effect_sets), "bytes", os.path.getsize(OUT))
print(collections.Counter(json.dumps(v["condition"], sort_keys=True) for v in effects.values() if v["family"] != "damageReduction").most_common(8))
print([ (k,v["condition"]) for k,v in effects.items() if k.endswith("03") and k[:4]=="3003"][:8])
