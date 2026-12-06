"""Check every video gets an indexable page and a video-sitemap entry."""
import html
import json
import re
import tempfile
from pathlib import Path
from xml.etree import ElementTree
from site_seo import markdown_url, page_path, page_url, render_markdown, render_page, render_sitemap, write_seo_pages

ROOT = Path(__file__).resolve().parent.parent
videos = json.loads((ROOT / 'data/videos.json').read_text())
paths = [page_path(v) for v in videos]
assert len(set(paths)) == len(videos), 'page paths must be unique'
assert all(re.fullmatch(r'v/\d+-[a-z0-9-]+/', p) for p in paths), paths

for v in videos:
    page = render_page(v, videos)
    assert f'<link rel="canonical" href="{page_url(v)}">' in page, v['id']
    assert page.count('<h1>') == 1, v['id']
    block = re.search(r'<script type="application/ld\+json">(.*?)</script>', page, re.S).group(1)
    graph = json.loads(block)['@graph']
    video = next(n for n in graph if n['@type'] == 'VideoObject')
    for key in ('name', 'description', 'thumbnailUrl', 'uploadDate', 'contentUrl'):
        assert video.get(key), (v['id'], key)
    md = render_markdown(v, videos)
    assert md.startswith(f"# {v['title']} launch video"), v['id']
    assert v['watchUrl'] in md and page_url(v) in md, v['id']
    assert markdown_url(v) in page, v['id']
    desc = html.unescape(re.search(r'<meta name="description" content="([^"]*)"', page).group(1))
    assert 20 < len(desc) <= 160, (v['id'], len(desc))

sitemap = ElementTree.fromstring(render_sitemap(videos))
ns = {'s': 'http://www.sitemaps.org/schemas/sitemap/0.9', 'video': 'http://www.google.com/schemas/sitemap-video/1.1'}
locs = [u.find('s:loc', ns).text for u in sitemap.findall('s:url', ns)]
assert set(page_url(v) for v in videos) <= set(locs)
assert len(sitemap.findall('.//video:video', ns)) == len(videos)

with tempfile.TemporaryDirectory() as tmp:
    (Path(tmp) / 'v' / '999-removed').mkdir(parents=True)
    write_seo_pages(tmp, videos)
    assert not (Path(tmp) / 'v' / '999-removed').exists()
    assert len(list(Path(tmp).glob('v/*/index.html'))) == len(videos)
    assert len(list(Path(tmp).glob('v/*/index.md'))) == len(videos)
print(f'{len(videos)} video pages and sitemap entries are valid.')
