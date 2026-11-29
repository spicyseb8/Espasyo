# Updating the PSGC address data

At the start of each quarter, replace `PSGC-3Q-2026-Publication-Datafile.xlsx`
with the official PSA PSGC publication workbook for that quarter. Keep the
workbook sheet named `PSGC` and its standard column headers.

From the `admin` directory, run:

```sh
npm run psgc:build
```

The script requires Python 3 and the `pandas` and `openpyxl` packages. Install
them with `python -m pip install pandas openpyxl` if needed. Review the printed
row counts and generated files under `public/psgc/`, then commit the updated
static JSON files together with the source workbook.
