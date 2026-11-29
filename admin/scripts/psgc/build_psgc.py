import re
import json
from collections import defaultdict
from pathlib import Path

import pandas as pd


SCRIPT_DIR = Path(__file__).resolve().parent
WORKBOOK_PATH = SCRIPT_DIR / "PSGC-3Q-2026-Publication-Datafile.xlsx"
OUTPUT_DIR = SCRIPT_DIR.parents[1] / "public" / "psgc"
CODE_PATTERN = re.compile(r"^\d{10}$")


def write_options(path, options):
    path.parent.mkdir(parents=True, exist_ok=True)
    options.sort(key=lambda option: option["name"])
    path.write_text(
        json.dumps(options, ensure_ascii=False, separators=(",", ":")),
        encoding="utf-8",
    )


def main():
    sheet = pd.read_excel(
        WORKBOOK_PATH,
        sheet_name="PSGC",
        dtype=str,
    ).fillna("")
    required_columns = ["10-digit PSGC", "Name", "Geographic Level"]
    missing_columns = [column for column in required_columns if column not in sheet.columns]
    if missing_columns:
        raise ValueError(f"Missing required workbook columns: {', '.join(missing_columns)}")

    rows = sheet[required_columns].to_dict("records")
    rows = [
        row for row in rows
        if CODE_PATTERN.fullmatch(row["10-digit PSGC"].strip())
    ]

    regions = []
    provinces_by_region = defaultdict(list)
    cities_by_parent = defaultdict(list)
    barangays_by_city = defaultdict(list)
    region_codes_with_provinces = set()
    current_region = None
    current_province = None
    current_city = None
    counts = {"Reg": 0, "Prov": 0, "Mun": 0, "City": 0, "Bgy": 0}

    for row in rows:
        code = row["10-digit PSGC"].strip()
        name = row["Name"].strip()
        level = row["Geographic Level"].strip()
        option = {"code": code, "name": name}

        if level == "Reg":
            current_region = option
            current_province = None
            current_city = None
            regions.append(option)
            provinces_by_region[code]
            counts["Reg"] += 1
        elif level == "Prov":
            if current_region is None:
                raise ValueError(f"Province appears before any region: {code} {name}")
            current_province = option
            current_city = None
            provinces_by_region[current_region["code"]].append(option)
            cities_by_parent[code]
            region_codes_with_provinces.add(current_region["code"])
            counts["Prov"] += 1
        elif level in ("Mun", "City"):
            if current_region is None:
                raise ValueError(f"City/municipality appears before any region: {code} {name}")
            parent_code = (
                current_province["code"]
                if current_province is not None
                else f"r-{current_region['code']}"
            )
            cities_by_parent[parent_code].append(option)
            current_city = option
            barangays_by_city[code]
            counts[level] += 1
        elif level == "SubMun":
            continue
        elif level == "Bgy":
            if current_city is None:
                raise ValueError(f"Barangay appears before any city/municipality: {code} {name}")
            barangays_by_city[current_city["code"]].append(option)
            counts["Bgy"] += 1

    for region in regions:
        region_code = region["code"]
        write_options(
            OUTPUT_DIR / "provinces" / f"{region_code}.json",
            provinces_by_region[region_code],
        )
        if region_code not in region_codes_with_provinces:
            cities_by_parent.setdefault(f"r-{region_code}", [])

    write_options(OUTPUT_DIR / "regions.json", regions)
    for parent_code, cities in cities_by_parent.items():
        write_options(OUTPUT_DIR / "cities" / f"{parent_code}.json", cities)
    for city_code, barangays in barangays_by_city.items():
        write_options(OUTPUT_DIR / "barangays" / f"{city_code}.json", barangays)

    print(f"Regions: {counts['Reg']}")
    print(f"Provinces: {counts['Prov']}")
    print(f"Cities + municipalities: {counts['Mun'] + counts['City']}")
    print(f"Barangays: {counts['Bgy']}")


if __name__ == "__main__":
    main()
