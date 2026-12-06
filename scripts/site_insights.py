"""Render /launchvideo/insights/: what the catalog's launch videos have in common.

Every number is computed from data/videos.json at build time, so the page stays
in step with the catalog. Engagement is likes (and bookmarks) per 1,000 post
impressions, because plays are missing for many posts while impressions and
likes are present for all of them.
"""
import html
import statistics
from collections import Counter
from pathlib import Path

from site_seo import GALLERY, SITE, STYLE, compact, json_ld, page_path, page_url, poster_url

esc = html.escape
URL = GALLERY + 'insights/'
MIN_GROUP = 8  # smallest group whose median is reported
LENGTH_BUCKETS = [(0, 15, 'Under 15s'), (15, 30, '15–30s'), (30, 60, '30–60s'), (60, 10**9, '60s or longer')]


def seconds(v):
    return v.get('originalSeconds') or v.get('clipSeconds') or 0


def per_k(v, key):
    return v[key] / v['impressions'] * 1000


def measured(videos):
    return [v for v in videos if v.get('impressions') and v.get('likes') is not None]


def med(values):
    return statistics.median(values) if values else 0


def pct(part, whole):
    return round(part / whole * 100) if whole else 0


def fmt(x, digits=1):
    return f'{x:.{digits}f}'


def compute(videos):
    m = measured(videos)
    n = len(videos)
    lengths = [seconds(v) for v in videos]
    buckets = []
    for lo, hi, label in LENGTH_BUCKETS:
        group = [v for v in videos if lo <= seconds(v) < hi]
        gm = [v for v in group if v in m]
        buckets.append({
            'label': label, 'count': len(group), 'share': pct(len(group), n),
            'likes': med([per_k(v, 'likes') for v in gm]), 'bookmarks': med([per_k(v, 'bookmarks') for v in gm]),
        })
    style_counts = Counter(s for v in videos for s in v.get('styles') or [])
    styles = []
    for style, count in style_counts.most_common():
        gm = [v for v in m if style in (v.get('styles') or [])]
        styles.append({'style': style, 'count': count, 'share': pct(count, n),
                       'likes': med([per_k(v, 'likes') for v in gm]) if len(gm) >= MIN_GROUP else None})
    ratios = Counter(v.get('ratio') for v in videos)
    with_audio = sum(1 for v in videos if v.get('hasAudio'))
    cutoff = med([v['impressions'] for v in m])
    top = sorted((v for v in m if v['impressions'] >= cutoff), key=lambda v: per_k(v, 'likes'), reverse=True)[:10]
    dates = sorted(v.get('date') for v in videos if v.get('date'))
    snapshots = sorted(v.get('snapshotDate') for v in videos if v.get('snapshotDate'))
    return {
        'n': n, 'measured': len(m),
        'median_length': med(lengths), 'shortest': min(lengths), 'longest': max(lengths),
        'under_60': pct(sum(1 for s in lengths if s < 60), n),
        'buckets': buckets, 'styles': styles,
        'ratios': ratios.most_common(), 'landscape': pct(ratios.get('16:9', 0), n),
        'with_audio': with_audio, 'audio_share': pct(with_audio, n),
        'categories': Counter(v.get('category') for v in videos).most_common(),
        'median_likes': med([per_k(v, 'likes') for v in m]),
        'median_impressions': cutoff, 'top': top,
        'first_date': dates[0] if dates else '', 'last_date': dates[-1] if dates else '',
        'as_of': snapshots[-1] if snapshots else (dates[-1] if dates else ''),
        'no_plays': sum(1 for v in videos if not v.get('views')),
    }


def findings(s):
    """Answer-first sentences, each carrying its own numbers."""
    b = s['buckets']
    short, long_ = b[0], b[-1]
    top_style = s['styles'][0]
    second = s['styles'][1] if len(s['styles']) > 1 else None
    rated = [x for x in s['styles'] if x['likes'] is not None]
    best = max(rated, key=lambda x: x['likes']) if rated else None
    lines = [
        f"The median launch video runs {round(s['median_length'])} seconds; {s['under_60']}% finish in under a minute.",
        f"Videos under 15 seconds earned a median {fmt(short['likes'])} likes per 1,000 impressions, against "
        f"{fmt(long_['likes'])} for videos of 60 seconds or longer.",
        f"{s['landscape']}% are 16:9 landscape and {s['audio_share']}% have a soundtrack or voiceover.",
        f"{top_style['style']} appears in {top_style['share']}% of videos" +
        (f", {second['style'].lower()} in {second['share']}%." if second else '.'),
    ]
    if best:
        lines.append(f"Among styles used at least {MIN_GROUP} times, {best['style'].lower()} drew the most likes per impression: "
                     f"a median {fmt(best['likes'])} per 1,000.")
    return lines


def engagement_sentence(s):
    likes = [b['likes'] for b in s['buckets'] if b['count']]
    falling = all(a >= b for a, b in zip(likes, likes[1:]))
    lead = ('In this set, yes: median likes per 1,000 impressions fall as videos get longer.' if falling else
            'Partly: the shortest videos and the longest differ, but likes per 1,000 impressions do not fall at every step.')
    peak = max(s['buckets'], key=lambda b: b['bookmarks'])
    tail = (' Bookmarks behave differently: they peak at {}, ahead of the shortest clips, so fuller demos get saved for later even when they get fewer likes.'
            .format(peak['label']) if peak is not s['buckets'][0] else ' Bookmarks follow the same pattern.')
    return lead + tail


def bar(value, top, label, note):
    width = round(value / top * 100) if top else 0
    return (f'<div class="row"><span class="k">{esc(label)}</span>'
            f'<span class="track"><span class="fill" style="width:{width}%"></span></span>'
            f'<span class="v">{esc(note)}</span></div>')


INSIGHT_STYLE = """
.bars{display:grid;gap:6px;margin:16px 0}.row{display:grid;grid-template-columns:150px 1fr 120px;gap:12px;align-items:center;font-size:14px}
.track{background:#e6e6e6;border-radius:4px;height:14px;overflow:hidden}.fill{display:block;height:100%;background:var(--accent)}
.v{color:var(--muted);text-align:right;font-variant-numeric:tabular-nums}
.stats{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:12px;margin:20px 0}
.stats div{background:#fff;border:1px solid var(--line);border-radius:8px;padding:12px 16px}.stats b{display:block;font-size:26px}
.stats span{font-size:13px;color:var(--muted)}ol.findings li{margin:6px 0}
table{width:100%;border-collapse:collapse;font-size:14px;background:#fff}th,td{text-align:left;padding:8px 10px;border-bottom:1px solid var(--line)}
td.n,th.n{text-align:right;font-variant-numeric:tabular-nums}.scroll{overflow-x:auto}
@media(max-width:560px){.row{grid-template-columns:100px 1fr 90px}}
""".strip()


def render_page(videos):
    s = compute(videos)
    n = s['n']
    title = f'What {n} launch videos have in common: length, format and style data'
    description = (f"Data from {n} product launch videos: median length {round(s['median_length'])}s, "
                   f"{s['landscape']}% 16:9, and which lengths and styles earn the most likes per impression.")
    items = findings(s)
    top_bucket = max(b['likes'] for b in s['buckets']) or 1
    max_count = max(b['count'] for b in s['buckets']) or 1
    length_bars = ''.join(bar(b['count'], max_count, b['label'], f"{b['count']} videos · {b['share']}%") for b in s['buckets'])
    engage_bars = ''.join(bar(b['likes'], top_bucket, b['label'], f"{fmt(b['likes'])} likes/1k") for b in s['buckets'])
    style_max = s['styles'][0]['count'] if s['styles'] else 1
    style_bars = ''.join(bar(x['count'], style_max, x['style'], f"{x['count']} · {x['share']}%") for x in s['styles'])
    rated = sorted((x for x in s['styles'] if x['likes'] is not None), key=lambda x: x['likes'], reverse=True)
    rated_max = rated[0]['likes'] if rated else 1
    style_engage = ''.join(bar(x['likes'], rated_max, x['style'], f"{fmt(x['likes'])} likes/1k") for x in rated)
    ratio_rows = ''.join(f'<tr><td>{esc(str(r))}</td><td class="n">{c}</td><td class="n">{pct(c, n)}%</td></tr>' for r, c in s['ratios'])
    cat_rows = ''.join(f'<tr><td>{esc(str(k))}</td><td class="n">{c}</td><td class="n">{pct(c, n)}%</td></tr>' for k, c in s['categories'])
    top_rows = ''.join(
        f'<tr><td><a href="/launchvideo/{esc(page_path(v))}">{esc(v["title"])}</a></td><td>{esc(v.get("account", ""))}</td>'
        f'<td class="n">{round(seconds(v))}s</td><td class="n">{compact(v["impressions"])}</td><td class="n">{fmt(per_k(v, "likes"))}</td></tr>'
        for v in s['top'])
    graph = {
        '@context': 'https://schema.org',
        '@graph': [
            {'@type': 'Article', '@id': URL + '#article', 'headline': title, 'description': description, 'url': URL,
             'dateModified': s['as_of'], 'inLanguage': 'en', 'author': {'@id': GALLERY + '#org'},
             'publisher': {'@id': GALLERY + '#org'}, 'about': {'@id': URL + '#dataset'},
             'image': poster_url(s['top'][0]) if s['top'] else f'{SITE}/assets/apple-touch-icon.png'},
            {'@type': 'Dataset', '@id': URL + '#dataset', 'name': f'Serena Launch catalog of {n} product launch videos',
             'description': (f'{n} product launch videos posted on X between {s["first_date"]} and {s["last_date"]}, with length, '
                             'aspect ratio, audio, visual style, category, and post impressions, likes and bookmarks.'),
             'url': URL, 'dateModified': s['as_of'], 'creator': {'@id': GALLERY + '#org'},
             'license': 'https://github.com/serenakeyitan/awesome-ai-clonable-launch-videos',
             'variableMeasured': ['duration', 'aspect ratio', 'has audio', 'visual style', 'category',
                                  'impressions', 'likes', 'bookmarks'],
             'distribution': [{'@type': 'DataDownload', 'encodingFormat': 'application/json', 'contentUrl': GALLERY + 'videos.json'}]},
            {'@type': 'BreadcrumbList', 'itemListElement': [
                {'@type': 'ListItem', 'position': 1, 'name': 'Serena Tan', 'item': SITE + '/'},
                {'@type': 'ListItem', 'position': 2, 'name': 'Serena Launch', 'item': GALLERY},
                {'@type': 'ListItem', 'position': 3, 'name': 'Launch video data', 'item': URL},
            ]},
            {'@type': 'Organization', '@id': GALLERY + '#org', 'name': 'Serena Launch', 'url': GALLERY,
             'logo': f'{SITE}/assets/apple-touch-icon.png'},
        ],
    }
    return f"""<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="theme-color" content="#f4f4f4">
<title>{esc(title)} | Serena Launch</title>
<meta name="description" content="{esc(description)}">
<link rel="canonical" href="{URL}">
<meta property="og:type" content="article">
<meta property="og:site_name" content="Serena Launch">
<meta property="og:url" content="{URL}">
<meta property="og:title" content="{esc(title)}">
<meta property="og:description" content="{esc(description)}">
<meta name="twitter:card" content="summary">
<meta name="twitter:title" content="{esc(title)}">
<meta name="twitter:description" content="{esc(description)}">
<link rel="icon" type="image/png" sizes="32x32" href="/assets/favicon-32.png?v=popcorn-2">
<link rel="icon" type="image/svg+xml" sizes="any" href="/favicon.svg?v=popcorn-2">
<link rel="alternate" type="text/markdown" href="{URL}index.md" title="Markdown">
<script type="application/ld+json">{json_ld(graph)}</script>
<style>{STYLE}
{INSIGHT_STYLE}</style>
</head>
<body>
<main>
<nav class="crumbs" aria-label="Breadcrumb"><a href="/">Serena Tan</a> / <a href="/launchvideo/">Serena Launch</a> / Launch video data</nav>
<article>
<h1>{esc(title)}</h1>
<p class="lede">We looked at {n} product launch videos posted on X between {esc(s['first_date'])} and {esc(s['last_date'])}: how long they run, how they are framed, what they look like, and which ones people liked most per impression. Stats as of {esc(s['as_of'])}.</p>
<div class="stats">
<div><b>{n}</b><span>launch videos</span></div>
<div><b>{round(s['median_length'])}s</b><span>median length</span></div>
<div><b>{s['landscape']}%</b><span>16:9 landscape</span></div>
<div><b>{s['audio_share']}%</b><span>with sound</span></div>
<div><b>{fmt(s['median_likes'])}</b><span>median likes per 1k impressions</span></div>
</div>
<h2>Key findings</h2>
<ol class="findings">{''.join(f'<li>{esc(x)}</li>' for x in items)}</ol>
<h2>How long is a launch video?</h2>
<p>The median is {round(s['median_length'])} seconds. The shortest is {round(s['shortest'])}s and the longest {round(s['longest'])}s; {s['under_60']}% are under a minute.</p>
<div class="bars" role="img" aria-label="Number of videos by length">{length_bars}</div>
<h2>Do shorter launch videos get more engagement?</h2>
<p>{esc(engagement_sentence(s))}</p>
<div class="bars" role="img" aria-label="Median likes per 1,000 impressions by length">{engage_bars}</div>
<div class="scroll"><table><thead><tr><th>Length</th><th class="n">Videos</th><th class="n">Likes / 1k impr.</th><th class="n">Bookmarks / 1k impr.</th></tr></thead>
<tbody>{''.join(f'<tr><td>{esc(b["label"])}</td><td class="n">{b["count"]}</td><td class="n">{fmt(b["likes"])}</td><td class="n">{fmt(b["bookmarks"])}</td></tr>' for b in s['buckets'])}</tbody></table></div>
<h2>Which visual styles do launch videos use?</h2>
<p>Most launch videos show the product itself: animated interface footage leads, usually paired with large kinetic captions. A video can use several styles.</p>
<div class="bars" role="img" aria-label="Number of videos using each visual style">{style_bars}</div>
<h3>Engagement by style</h3>
<p>Median likes per 1,000 impressions, for styles used in at least {MIN_GROUP} videos.</p>
<div class="bars" role="img" aria-label="Median likes per 1,000 impressions by visual style">{style_engage}</div>
<h2>Aspect ratio and sound</h2>
<p>{s['landscape']}% are 16:9, the native shape of an X or YouTube player; vertical video is rare in launch posts. {s['with_audio']} of {n} have music or voiceover.</p>
<div class="scroll"><table><thead><tr><th>Aspect ratio</th><th class="n">Videos</th><th class="n">Share</th></tr></thead><tbody>{ratio_rows}</tbody></table></div>
<h2>What kind of launch is it?</h2>
<div class="scroll"><table><thead><tr><th>Category</th><th class="n">Videos</th><th class="n">Share</th></tr></thead><tbody>{cat_rows}</tbody></table></div>
<h2>Top launch videos by likes per impression</h2>
<p>Among videos with at least the median reach ({compact(s['median_impressions'])} impressions), so a small post with a few likes cannot top the list.</p>
<div class="scroll"><table><thead><tr><th>Video</th><th>Creator</th><th class="n">Length</th><th class="n">Impressions</th><th class="n">Likes / 1k</th></tr></thead><tbody>{top_rows}</tbody></table></div>
<h2>Method</h2>
<p>The set is every video in the <a href="/launchvideo/">Serena Launch</a> catalog: launch and feature videos from AI and software companies, chosen because they are good references to remake, not at random. Lengths, ratios and audio come from the video files. Impressions, likes and bookmarks are public post metrics captured on the dated snapshot; play counts are missing for {s['no_plays']} posts, so engagement is measured against impressions. Figures are medians, which keep one viral post from moving the result. These are correlations in a curated set, not proof that a shorter video will do better for your launch.</p>
<p>Raw data: <a href="/launchvideo/videos.json">videos.json</a> · <a href="https://github.com/serenakeyitan/awesome-ai-clonable-launch-videos">GitHub</a> · <a href="{URL}index.md">this page as Markdown</a></p>
</article>
<footer><a href="/launchvideo/">All {n} launch videos</a> · <a href="/launchvideo/llms.txt">llms.txt</a> · <a href="/launchvideo/sitemap.xml">Sitemap</a></footer>
</main>
</body>
</html>
"""


def render_markdown(videos):
    s = compute(videos)
    n = s['n']
    table = lambda head, rows: ['| ' + ' | '.join(head) + ' |', '|' + '---|' * len(head), *['| ' + ' | '.join(map(str, r)) + ' |' for r in rows]]
    lines = [
        f'# What {n} launch videos have in common: length, format and style data',
        '',
        f"{n} product launch videos posted on X between {s['first_date']} and {s['last_date']}. Stats as of {s['as_of']}. "
        'Engagement is likes per 1,000 post impressions (median).',
        '',
        f'Page: {URL}',
        '',
        '## Key findings',
        '',
        *[f'{i}. {x}' for i, x in enumerate(findings(s), 1)],
        '',
        '## Length and engagement',
        '',
        *table(['Length', 'Videos', 'Likes / 1k impr.', 'Bookmarks / 1k impr.'],
               [(b['label'], b['count'], fmt(b['likes']), fmt(b['bookmarks'])) for b in s['buckets']]),
        '',
        '## Visual styles',
        '',
        *table(['Style', 'Videos', 'Share', 'Likes / 1k impr.'],
               [(x['style'], x['count'], f"{x['share']}%", fmt(x['likes']) if x['likes'] is not None else '—') for x in s['styles']]),
        '',
        '## Aspect ratio',
        '',
        *table(['Ratio', 'Videos', 'Share'], [(r, c, f'{pct(c, n)}%') for r, c in s['ratios']]),
        '',
        f"{s['with_audio']} of {n} videos have music or voiceover.",
        '',
        '## Category',
        '',
        *table(['Category', 'Videos', 'Share'], [(k, c, f'{pct(c, n)}%') for k, c in s['categories']]),
        '',
        f"## Top launch videos by likes per impression (at least {compact(s['median_impressions'])} impressions)",
        '',
        *table(['Video', 'Creator', 'Length', 'Impressions', 'Likes / 1k'],
               [(f"[{v['title']}]({page_url(v)})", v.get('account', ''), f"{round(seconds(v))}s", compact(v['impressions']), fmt(per_k(v, 'likes')))
                for v in s['top']]),
        '',
        '## Method',
        '',
        'Every video in the Serena Launch catalog, a curated set of launch references, not a random sample. Public post metrics '
        f"from a dated snapshot; play counts are missing for {s['no_plays']} posts, so engagement uses impressions. "
        'Medians throughout. Correlations, not causes.',
        '',
        f'Raw data: {GALLERY}videos.json · Gallery: {GALLERY}',
        '',
    ]
    return '\n'.join(lines)


def write_insights(out, videos):
    target = Path(out) / 'insights'
    target.mkdir(parents=True, exist_ok=True)
    (target / 'index.html').write_text(render_page(videos))
    (target / 'index.md').write_text(render_markdown(videos))
    return URL
