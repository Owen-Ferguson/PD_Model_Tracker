# PD Model Tracker

Explore PubMed publication trends for experimental Parkinson’s disease research. Pick a view and year range, then play or export the annual counts, annual shares, or cumulative counts. The cumulative view starts at the first selected year. Video exports use the selected measure and light or dark theme.

The included data snapshot covers 1990–2025. To run the site locally, start `python -m http.server 8000` from the repository root and open <http://localhost:8000>. For GitHub Pages, serve the root of the publishing branch. The site uses static files and the committed data snapshot.

## Methods

This is an interactive adaptation of the three-category time comparison in Figure 1B of [Marshall et al. (2023)](https://doi.org/10.1177/02611929231157756). The original figure grouped results into five-year intervals. This tracker displays calendar years and adds the annual results across the interval a visitor selects.

For each year, NCBI ESearch counts PubMed records matching one of the following queries. The script adds the same publication-date restriction to each, for example `AND 2020/01/01:2020/12/31[dp]`.

| Category | PubMed query |
| --- | --- |
| Mouse | `"Parkinson Disease"[MeSH Terms] AND mouse` |
| Rat | `"Parkinson Disease"[MeSH Terms] AND rat` |
| In vitro | `"Parkinson Disease"[MeSH Terms] AND in vitro` |

The paper describes the disease heading and the three model terms but does not provide complete executable queries or say how overlapping hits were handled. This implementation uses PubMed's default mapping for the untagged model terms. For the percentage view, each category’s count is divided by the sum of the displayed category counts for the same interval. A record can contribute to multiple categories, so these percentages are shares of search hits. Keyword and indexing matches are proxies for model use. Counts are aggregate search results and can change as PubMed updates its index.

### Additional views

- **Human vs. Rodent** compares two PubMed unions. Human combines human-indexed articles with post-mortem or autopsy terms, the Clinical Trial publication type, and the hiPSC search. Rodent combines the same mouse and rat search terms used in the original view. PubMed deduplicates matches within each group. A publication can appear in both groups.
- **Stem Cell Models** compares hiPSC, organoid, and assembloid searches. The hiPSC query combines explicit human iPSC terms with human-indexed iPSC records. Organoid and assembloid searches can match a publication independently of its hiPSC status.

These additional views use the same Parkinson Disease MeSH heading and publication date filter as the original view. The exact queries are available in the interface and in [the additional data snapshot](data/expanded-counts.json).

To refresh the snapshot with the same queries, run the following with Python 3.8 or newer. The optional `NCBI_EMAIL` environment variable sets a contact address for NCBI. The generated JSON records the retrieval date, queries, and annual counts.

```sh
python scripts/fetch_counts.py --start 1990 --end 2025
python scripts/fetch_counts.py --expanded --start 1990 --end 2025
```
