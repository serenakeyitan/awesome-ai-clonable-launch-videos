"""Check the data page renders from the catalog with numbers that match it."""
import html
import json
import re
import statistics
import tempfile
from pathlib import Path
from site_insights import URL, compute, render_markdown, render_page, write_insights

ROOT = Path(__file__).resolve().parent.parent
videos = json.loads((ROOT / 'data/videos.json').read_text())
stats = compute(videos)
assert stats['n'] == len(videos)
assert sum(b['count'] for b in stats['buckets']) == len(videos)
assert round(stats['median_length']) == round(statistics.median(v['originalSeconds'] for v in videos))
assert all(x['likes'] is None or x['count'] >= 8 for x in stats['styles'])
assert len(stats['top']) <= 10 and all(v['impressions'] >= stats['median_impressions'] for v in stats['top'])

page = render_page(videos)
assert f'<link rel="canonical" href="{URL}">' in page
assert page.count('<h1>') == 1
graph = json.loads(re.search(r'<script type="application/ld\+json">(.*?)</script>', page, re.S).group(1))['@graph']
assert {'Article', 'Dataset', 'BreadcrumbList'} <= {n['@type'] for n in graph}
desc = html.unescape(re.search(r'<meta name="description" content="([^"]*)"', page).group(1))
assert 50 < len(desc) <= 160, len(desc)
assert f'{len(videos)} launch videos' in page

md = render_markdown(videos)
assert md.startswith(f'# What {len(videos)} launch videos have in common')
assert URL in md and '| Length |' in md

with tempfile.TemporaryDirectory() as tmp:
    write_insights(tmp, videos)
    assert (Path(tmp) / 'insights/index.html').is_file() and (Path(tmp) / 'insights/index.md').is_file()
print('Insights page is valid:', desc)
