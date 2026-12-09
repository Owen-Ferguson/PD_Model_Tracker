"""Build the static PubMed publication count snapshot using NCBI ESearch."""

import argparse
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
import json
import os
from pathlib import Path
import threading
import time
from urllib.error import HTTPError, URLError
from urllib.parse import urlencode
from urllib.request import urlopen

ENDPOINT = "https://eutils.ncbi.nlm.nih.gov/entrez/eutils/esearch.fcgi"
PD = '"Parkinson Disease"[MeSH Terms]'
QUERIES = {key: f"{PD} AND {term}" for key, term in
           (("mouse", "mouse"), ("rat", "rat"), ("inVitro", "in vitro"))}
IPSC = '("Induced Pluripotent Stem Cells"[mh] OR ipsc*[tiab] OR "induced pluripotent stem cell*"[tiab])'
HIPSC = f'(hipsc*[tiab] OR "human induced pluripotent stem cell*"[tiab] OR ("Humans"[mh] AND {IPSC}))'
HUMAN_POST_MORTEM = '("Humans"[mh] AND ("Autopsy"[mh] OR postmortem[tiab] OR "post mortem"[tiab]))'
CLINICAL_TRIAL = '"Clinical Trial"[pt]'
EXPANDED_QUERIES = {
    "human": f"{PD} AND ({HUMAN_POST_MORTEM} OR {CLINICAL_TRIAL} OR {HIPSC})",
    "rodent": f"{PD} AND (mouse OR rat)",
    "hipsc": f"{PD} AND {HIPSC}",
    "organoid": f'{PD} AND ("Organoids"[mh] OR organoid*[tiab])',
    "assembloid": f"{PD} AND assembloid*[tiab]",
}
DATA_DIR = Path(__file__).resolve().parents[1] / "data"
REQUEST_LOCK = threading.Lock()
NEXT_REQUEST = 0.0


def count_publications(query, year):
    global NEXT_REQUEST
    term = f"({query}) AND {year}/01/01:{year}/12/31[dp]"
    params = {"db": "pubmed", "term": term, "retmode": "json", "retmax": 0,
              "tool": "PD_Model_Tracker"}
    if email := os.getenv("NCBI_EMAIL"):
        params["email"] = email
    url = f"{ENDPOINT}?{urlencode(params)}"

    for attempt in range(4):
        with REQUEST_LOCK:
            time.sleep(max(0, NEXT_REQUEST - time.monotonic()))
            NEXT_REQUEST = time.monotonic() + 0.4
        try:
            with urlopen(url, timeout=25) as response:
                payload = json.load(response)
            result = payload["esearchresult"]
            if result.get("errorlist"):
                raise ValueError(f"PubMed query error for {term}: {result['errorlist']}")
            return int(result["count"])
        except HTTPError as error:
            if error.code != 429 and error.code < 500:
                raise
            if attempt == 3:
                raise
            delay = error.headers.get("Retry-After", "")
            time.sleep(max(2 ** attempt, int(delay) if delay.isdecimal() else 0))
        except (URLError, TimeoutError, json.JSONDecodeError):
            if attempt == 3:
                raise
            time.sleep(2 ** attempt)


def main():
    now = datetime.now(timezone.utc)
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--start", type=int, default=1990)
    parser.add_argument("--end", type=int, default=now.year - 1)
    parser.add_argument("--expanded", action="store_true", help="Fetch the two additional comparison views.")
    parser.add_argument("--output", type=Path)
    args = parser.parse_args()
    if not 1800 <= args.start <= args.end <= now.year:
        parser.error("Choose an ascending publication year range ending by the current year.")

    queries = EXPANDED_QUERIES if args.expanded else QUERIES
    output = args.output or DATA_DIR / ("expanded-counts.json" if args.expanded else "pubmed-counts.json")
    years = {year: {"year": year} for year in range(args.start, args.end + 1)}
    with ThreadPoolExecutor(max_workers=6) as pool:
        requests = {
            (year, key): pool.submit(count_publications, query, year)
            for year in years for key, query in queries.items()
        }
        for (year, key), request in requests.items():
            years[year][key] = request.result()
            if len(years[year]) == len(queries) + 1 and (year == args.end or year % 5 == 4):
                print(f"Retrieved through {year}", flush=True)

    snapshot = {
        "fetchedAt": now.date().isoformat(),
        "queries": queries,
        "years": list(years.values()),
    }
    output.parent.mkdir(parents=True, exist_ok=True)
    temporary = output.with_suffix(".tmp")
    temporary.write_text(json.dumps(snapshot, indent=2) + "\n", encoding="utf-8")
    temporary.replace(output)
    print(f"Wrote {len(years)} years to {output}")


if __name__ == "__main__":
    main()
