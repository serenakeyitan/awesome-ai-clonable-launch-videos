"""Render one indexable page per video plus /launchvideo/sitemap.xml.

The gallery is a single page, so search engines and answer engines only ever see
`#video-N` fragments. Each video gets a static page at
/launchvideo/v/<id>-<slug>/ with its own title, description, VideoObject
structured data, the written breakdown and links to similar videos.
"""
import html
import json
import re
import shutil
from pathlib import Path

SITE = 'https://serenatan.org'
GALLERY = f'{SITE}/launchvideo/'
MCP_PROMPT = 'Connect to Serena Launch MCP at https://serenatan.org/launchvideo/mcp.'
POSTER_BASE = 'https://raw.githubusercontent.com/serenakeyitan/awesome-ai-clonable-launch-videos/main/'

esc = html.escape


def page_path(video):
    """Public path of a video's page, relative to /launchvideo/."""
    slug = re.sub(r'[^a-z0-9]+', '-', str(video.get('slug') or video['title']).lower()).strip('-')
    return f"v/{video['id']}-{slug}/"


def page_url(video):
    return GALLERY + page_path(video)


def notes_list(video):
    notes = video.get('notes') or []
    return [n for n in (notes if isinstance(notes, list) else [notes]) if n]


def summary(video, limit=155):
    text = ' '.join(notes_list(video)) or f"{video['title']} launch video by {video.get('account', '')}."
    text = re.sub(r'\s+', ' ', text).strip()
    if len(text) <= limit:
        return text
    cut = text[:limit - 1].rsplit(' ', 1)[0].rstrip(',;:—-')
    return cut + '…'


def poster_url(video):
    poster = video.get('poster', '')
    return poster if poster.startswith('https://') else POSTER_BASE + poster


def compact(n):
    if not n:
        return '—'
    for size, unit in ((1e9, 'B'), (1e6, 'M'), (1e3, 'K')):
        if n >= size:
            return f'{n / size:.2f}'.rstrip('0').rstrip('.') + unit
    return str(n)


def handle_url(account):
    handle = str(account or '').lstrip('@')
    return f'https://x.com/{handle}' if re.fullmatch(r'\w{1,15}', handle) else None


def json_ld(data):
    # Keep "</script>" out of the inline block.
    return json.dumps(data, ensure_ascii=False, separators=(',', ':')).replace('</', '<\\/')


def video_object(video):
    seconds = round(video.get('clipSeconds') or video.get('originalSeconds') or 0)
    creator = {'@type': 'Person', 'name': video.get('account')}
    if handle_url(video.get('account')):
        creator['url'] = handle_url(video.get('account'))
    data = {
        '@type': 'VideoObject',
        '@id': page_url(video) + '#video',
        'name': video['title'],
        'description': ' '.join(notes_list(video))[:2000] or summary(video),
        'thumbnailUrl': [poster_url(video)],
        'uploadDate': f"{video['date']}T12:00:00Z",
        'contentUrl': video['watchUrl'],
        'url': page_url(video),
        'creator': creator,
        'isBasedOn': video.get('source'),
        'keywords': ', '.join(['launch video', video.get('category', ''), *(video.get('styles') or [])]).strip(', '),
        'genre': video.get('category'),
        'publisher': {'@id': GALLERY + '#org'},
    }
    if seconds:
        data['duration'] = f'PT{seconds}S'
    if video.get('width') and video.get('height'):
        data['width'], data['height'] = video['width'], video['height']
    if video.get('views'):
        data['interactionStatistic'] = {
            '@type': 'InteractionCounter',
            'interactionType': {'@type': 'WatchAction'},
            'userInteractionCount': video['views'],
        }
    return {k: v for k, v in data.items() if v}


def related(video, videos, count=6):
    styles = set(video.get('styles') or [])

    def score(other):
        return (len(styles & set(other.get('styles') or [])) * 2 + (other.get('category') == video.get('category')),
                other.get('impressions') or 0)

    others = [v for v in videos if v['id'] != video['id']]
    return sorted(others, key=score, reverse=True)[:count]


STYLE = """
:root{color-scheme:light;--ink:#111;--muted:#5c5c5c;--line:#d9d9d9;--bg:#f4f4f4;--accent:#1f4fff}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--ink);font:16px/1.6 ui-sans-serif,system-ui,-apple-system,"Segoe UI",sans-serif}
a{color:var(--accent)}main{max-width:860px;margin:0 auto;padding:24px 20px 64px}
.crumbs{font-size:14px;color:var(--muted)}.crumbs a{color:inherit}
h1{font-size:clamp(28px,5vw,40px);line-height:1.15;margin:16px 0 8px}h2{font-size:20px;margin:40px 0 8px;border-top:1px solid var(--line);padding-top:24px}
.lede{color:var(--muted);margin:0 0 20px}video{width:100%;height:auto;background:#000;border-radius:8px}
dl{display:grid;grid-template-columns:max-content 1fr;gap:4px 20px;margin:16px 0}dt{color:var(--muted)}dd{margin:0}
blockquote{margin:0;padding:12px 16px;border-left:3px solid var(--line);background:#fff;white-space:pre-line}
pre{white-space:pre-wrap;background:#fff;border:1px solid var(--line);padding:12px 16px;border-radius:6px;font-size:14px}
ul.related{list-style:none;padding:0;display:grid;grid-template-columns:repeat(auto-fill,minmax(240px,1fr));gap:12px}
ul.related a{display:block;background:#fff;border:1px solid var(--line);border-radius:8px;overflow:hidden;text-decoration:none;color:inherit}
ul.related img{width:100%;aspect-ratio:16/9;object-fit:cover;display:block;background:#ddd}ul.related span{display:block;padding:8px 12px;font-size:14px}
footer{margin-top:48px;font-size:14px;color:var(--muted)}
""".strip()


def render_page(video, videos):
    url = page_url(video)
    title = video['title']
    account = video.get('account') or ''
    styles = ', '.join(video.get('styles') or [])
    seconds = round(video.get('clipSeconds') or 0)
    head_title = f'{title} launch video by {account} — breakdown & remake prompt | Serena Launch'
    description = summary(video)
    as_of = video.get('snapshotDate') or video.get('date')
    graph = {
        '@context': 'https://schema.org',
        '@graph': [
            video_object(video),
            {
                '@type': 'WebPage', '@id': url, 'url': url, 'name': head_title, 'description': description,
                'isPartOf': {'@id': GALLERY + '#collection'}, 'primaryImageOfPage': poster_url(video),
                'mainEntity': {'@id': url + '#video'}, 'inLanguage': 'en',
            },
            {
                '@type': 'BreadcrumbList', 'itemListElement': [
                    {'@type': 'ListItem', 'position': 1, 'name': 'Serena Tan', 'item': SITE + '/'},
                    {'@type': 'ListItem', 'position': 2, 'name': 'Serena Launch', 'item': GALLERY},
                    {'@type': 'ListItem', 'position': 3, 'name': title, 'item': url},
                ],
            },
            {'@type': 'Organization', '@id': GALLERY + '#org', 'name': 'Serena Launch', 'url': GALLERY,
             'logo': f'{SITE}/assets/apple-touch-icon.png'},
        ],
    }
    facts = [
        ('Creator', f'<a href="{esc(handle_url(account))}" rel="nofollow noopener">{esc(account)}</a>' if handle_url(account) else esc(account)),
        ('Launch date', esc(video.get('date', ''))),
        ('Category', esc(video.get('category', ''))),
        ('Visual style', esc(styles)),
        ('Format', esc(f"{video.get('ratio', '')} · {seconds}s · {'with audio' if video.get('hasAudio') else 'no audio'}")),
        (f'Impressions (as of {esc(as_of)})', esc(compact(video.get('impressions')))),
        ('Plays · Likes · Bookmarks', esc(' · '.join(compact(video.get(k)) for k in ('views', 'likes', 'bookmarks')))),
    ]
    notes = ''.join(f'<p>{esc(n)}</p>' for n in notes_list(video))
    quote = f"<blockquote>{esc(video['quote'])}</blockquote>" if video.get('quote') else ''
    remake = video.get('remakePrompt') or f"Remake this video's motion and vibe for my product:\n{video.get('source', '')}"
    cards = ''.join(
        f'<li><a href="/launchvideo/{esc(page_path(o))}"><img src="{esc(poster_url(o))}" alt="" loading="lazy" width="320" height="180">'
        f'<span>{esc(o["title"])} · {esc(o.get("account", ""))}</span></a></li>'
        for o in related(video, videos))
    return f"""<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="theme-color" content="#f4f4f4">
<title>{esc(head_title)}</title>
<meta name="description" content="{esc(description)}">
<link rel="canonical" href="{url}">
<meta property="og:type" content="video.other">
<meta property="og:site_name" content="Serena Launch">
<meta property="og:url" content="{url}">
<meta property="og:title" content="{esc(title)} — launch video breakdown">
<meta property="og:description" content="{esc(description)}">
<meta property="og:image" content="{esc(poster_url(video))}">
<meta property="og:video" content="{esc(video['watchUrl'])}">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:title" content="{esc(title)} — launch video breakdown">
<meta name="twitter:description" content="{esc(description)}">
<meta name="twitter:image" content="{esc(poster_url(video))}">
<link rel="icon" type="image/png" sizes="32x32" href="/assets/favicon-32.png?v=popcorn-2">
<link rel="icon" type="image/svg+xml" sizes="any" href="/favicon.svg?v=popcorn-2">
<link rel="alternate" type="text/markdown" href="{url}index.md" title="Markdown">
<link rel="alternate" type="text/plain" href="{GALLERY}llms.txt" title="llms.txt">
<script type="application/ld+json">{json_ld(graph)}</script>
<style>{STYLE}</style>
</head>
<body>
<main>
<nav class="crumbs" aria-label="Breadcrumb"><a href="/">Serena Tan</a> / <a href="/launchvideo/">Serena Launch</a> / {esc(title)}</nav>
<article>
<h1>{esc(title)} launch video</h1>
<p class="lede">{esc(description)}</p>
<video controls playsinline preload="metadata" poster="{esc(poster_url(video))}" src="{esc(video['watchUrl'])}" width="{video.get('width') or 1280}" height="{video.get('height') or 720}" aria-label="{esc(title)} launch video"></video>
<dl>{''.join(f'<dt>{k}</dt><dd>{v}</dd>' for k, v in facts)}</dl>
<h2>What happens in the {esc(title)} video</h2>
{notes}
<h2>Original post</h2>
{quote}
<p><a href="{esc(video.get('source', ''))}" rel="nofollow noopener">View the original post by {esc(account)} ↗</a> · <a href="{esc(video.get('detailUrl') or GALLERY)}">Open in the gallery</a></p>
<h2>How to remake this launch video with AI</h2>
<p>Paste this prompt into Claude, Claude Code, Codex or Cursor after connecting the Serena Launch MCP server. The agent fetches this reference and rebuilds its motion and pacing for your product.</p>
<pre>{esc(remake)}</pre>
<p>Connect once with: <code>{esc(MCP_PROMPT)}</code></p>
</article>
<h2>Similar launch videos</h2>
<ul class="related">{cards}</ul>
<footer><a href="/launchvideo/">All {len(videos)} launch videos</a> · <a href="/launchvideo/insights/">Launch video data</a> · <a href="/launchvideo/llms.txt">llms.txt</a> · <a href="/launchvideo/videos.json">videos.json</a> · <a href="https://github.com/serenakeyitan/awesome-ai-clonable-launch-videos">Source on GitHub</a></footer>
</main>
</body>
</html>
"""


def markdown_url(video):
    return page_url(video) + 'index.md'


def render_markdown(video, videos):
    """Plain Markdown twin of the video page, for agents and answer engines."""
    account = video.get('account') or ''
    seconds = round(video.get('clipSeconds') or 0)
    as_of = video.get('snapshotDate') or video.get('date')
    remake = video.get('remakePrompt') or f"Remake this video's motion and vibe for my product:\n{video.get('source', '')}"
    facts = [
        ('Creator', f"[{account}]({handle_url(account)})" if handle_url(account) else account),
        ('Launch date', video.get('date', '')),
        ('Category', video.get('category', '')),
        ('Visual style', ', '.join(video.get('styles') or [])),
        ('Format', f"{video.get('ratio', '')}, {seconds}s, {'with audio' if video.get('hasAudio') else 'no audio'}"),
        (f'Impressions (as of {as_of})', compact(video.get('impressions'))),
        ('Plays / likes / bookmarks', ' / '.join(compact(video.get(k)) for k in ('views', 'likes', 'bookmarks'))),
    ]
    quote = '\n'.join('> ' + line for line in str(video.get('quote') or '').splitlines()) if video.get('quote') else ''
    related_lines = [f"- [{o['title']}]({markdown_url(o)}) — {o.get('account', '')}" for o in related(video, videos)]
    parts = [
        f"# {video['title']} launch video",
        '',
        summary(video, 300),
        '',
        f"- Page: {page_url(video)}",
        f"- Watch (MP4): {video['watchUrl']}",
        f"- Original post: {video.get('source', '')}",
        '',
        *[f"- {k}: {v}" for k, v in facts if v],
        '',
        f"## What happens in the {video['title']} video",
        '',
        '\n\n'.join(notes_list(video)),
        '',
    ]
    if quote:
        parts += ['## Original post', '', quote, '']
    parts += [
        '## How to remake this launch video with AI',
        '',
        'Connect Claude, Claude Code, Codex or Cursor to the Serena Launch MCP server, then paste:',
        '',
        '```text',
        remake,
        '```',
        '',
        f"Connect once with: `{MCP_PROMPT}`",
        '',
        '## Similar launch videos',
        '',
        *related_lines,
        '',
        f"Source: Serena Launch ({GALLERY}) · All videos: {GALLERY}llms.txt",
        '',
    ]
    return '\n'.join(parts)


def render_sitemap(videos):
    def video_tag(v):
        seconds = round(v.get('clipSeconds') or 0)
        duration = f'<video:duration>{seconds}</video:duration>' if 0 < seconds <= 28800 else ''
        return (f"<video:video><video:thumbnail_loc>{esc(poster_url(v))}</video:thumbnail_loc>"
                f"<video:title>{esc(v['title'])}</video:title>"
                f"<video:description>{esc(summary(v, 2000))}</video:description>"
                f"<video:content_loc>{esc(v['watchUrl'])}</video:content_loc>{duration}"
                f"<video:publication_date>{esc(v['date'])}</video:publication_date></video:video>")

    newest = max((v.get('date') or '' for v in videos), default='')
    rows = [f'  <url><loc>{GALLERY}</loc><lastmod>{newest}</lastmod></url>',
            f'  <url><loc>{GALLERY}insights/</loc><lastmod>{newest}</lastmod></url>']
    rows += [f"  <url><loc>{page_url(v)}</loc><lastmod>{v.get('snapshotDate') or v.get('date')}</lastmod>{video_tag(v)}</url>"
             for v in sorted(videos, key=lambda v: (str(v.get('date')), v['id']), reverse=True)]
    return ('<?xml version="1.0" encoding="UTF-8"?>\n'
            '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" '
            'xmlns:video="http://www.google.com/schemas/sitemap-video/1.1">\n' + '\n'.join(rows) + '\n</urlset>\n')


def write_seo_pages(out, videos):
    out = Path(out)
    shutil.rmtree(out / 'v', ignore_errors=True)  # drop pages of removed videos
    for video in videos:
        target = out / page_path(video) / 'index.html'
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_text(render_page(video, videos))
        (target.parent / 'index.md').write_text(render_markdown(video, videos))
    (out / 'sitemap.xml').write_text(render_sitemap(videos))
    return len(videos)
