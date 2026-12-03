"""Build the static Serena Launch UI library."""

import argparse
from html import escape
import json
from pathlib import Path
import re
import shutil
from urllib.parse import quote
import xml.etree.ElementTree as ET


ROOT = Path(__file__).resolve().parents[1]
BASE = '/launchvideo/'
UI = BASE + 'ui/'
ORIGIN = 'https://serenatan.org'
PLATFORMS = {'ios': 'iOS', 'android': 'Android', 'web': 'Web'}
STAGES = {'build': 'Build', 'launch': 'Launch', 'promote': 'Promote'}
STATUSES = ('draft', 'published')
IMAGE_EXTENSIONS = {'.png', '.jpg', '.jpeg', '.webp', '.svg'}
SLUG = re.compile(r'[a-z0-9]+(?:-[a-z0-9]+)*')
APP_FIELDS = 'id name platform category stage status screens flows'.split()
APP_OPTIONAL = 'kind description disclaimer source'.split()
SCREEN_FIELDS = 'id title pattern image tags'.split()
SCREEN_OPTIONAL = 'alt width height description'.split()
FLOW_FIELDS = 'id title screenIds'.split()


def _nonempty_text(value):
    return isinstance(value, str) and bool(value.strip())


def _slug(value):
    return isinstance(value, str) and bool(SLUG.fullmatch(value))


class CatalogValidator:
    def __init__(self, root):
        self.root = root.resolve()
        self.assets = self.root / 'assets/ui'
        self.errors = []

    def record(self, value, label, required, optional=()):
        if not isinstance(value, dict):
            self.errors.append(f'{label} must be an object')
            return None
        for field in required:
            if field not in value:
                self.errors.append(f'{label}.{field} is required')
        for field in sorted(set(value).difference(required, optional)):
            self.errors.append(f'{label}.{field} is not a supported field')
        return value

    def field(self, record, key, label, valid, expected):
        if key in record and not valid(record[key]):
            self.errors.append(f'{label}.{key} must be {expected}')

    def records(self, record, key, label, required, optional=()):
        if key not in record:
            return
        if not isinstance(record[key], list):
            self.errors.append(f'{label}.{key} must be a list')
            return
        seen = set()
        for index, value in enumerate(record[key]):
            item_label = f'{label}.{key}[{index}]'
            item = self.record(value, item_label, required, optional)
            if item is None:
                continue
            identifier = item.get('id')
            if 'id' in item:
                if not _slug(identifier):
                    self.errors.append(f'{item_label}.id must be lowercase kebab-case')
                elif identifier in seen:
                    self.errors.append(f'{item_label}.id is a duplicate id: {identifier}')
                else:
                    seen.add(identifier)
            yield item, item_label

    def image(self, value, label, filenames):
        if not _nonempty_text(value):
            self.errors.append(f'{label} must be a repo-relative image path')
            return
        path = Path(value)
        if (path.parts[:2] != ('assets', 'ui') or '..' in path.parts or '\\' in value):
            self.errors.append(f'{label} must be under assets/ui: {value}')
            return
        if path.suffix.lower() not in IMAGE_EXTENSIONS:
            self.errors.append(f'{label} must have a supported image extension: {value}')
        try:
            resolved = (self.root / path).resolve()
            if not resolved.is_relative_to(self.assets):
                self.errors.append(f'{label} must resolve inside the repo under assets/ui: {value}')
            elif not resolved.is_file():
                self.errors.append(f'{label} image is missing: {value}')
        except (OSError, RuntimeError, ValueError):
            self.errors.append(f'{label} cannot resolve image path: {value}')
        previous = filenames.setdefault(path.name, path)
        if previous != path:
            self.errors.append(f'{label} duplicates another image filename in this app: {path.name}')

    def app(self, app, label):
        for key in ('name', 'category', 'description', 'disclaimer'):
            self.field(app, key, label, _nonempty_text, 'a nonempty string')
        self.field(app, 'kind', label, _slug, 'lowercase kebab-case')
        self.field(app, 'source', label, lambda value: isinstance(value, dict), 'an object')
        for key, values in (('platform', PLATFORMS), ('stage', STAGES), ('status', STATUSES)):
            self.field(app, key, label, lambda value: isinstance(value, str) and value in values,
                       'one of ' + ', '.join(values))

        screen_ids = set()
        filenames = {}
        for screen, screen_label in self.records(app, 'screens', label, SCREEN_FIELDS, SCREEN_OPTIONAL):
            if _slug(screen.get('id')):
                screen_ids.add(screen['id'])
            for key in ('title', 'pattern', 'alt', 'description'):
                self.field(screen, key, screen_label, _nonempty_text, 'a nonempty string')
            for key in ('width', 'height'):
                self.field(screen, key, screen_label, lambda value: type(value) is int and value > 0,
                           'a positive integer')
            self.field(screen, 'tags', screen_label,
                       lambda value: isinstance(value, list) and all(map(_nonempty_text, value)),
                       'a list of nonempty strings')
            if 'image' in screen:
                self.image(screen['image'], f'{screen_label}.image', filenames)

        for flow, flow_label in self.records(app, 'flows', label, FLOW_FIELDS):
            self.field(flow, 'title', flow_label, _nonempty_text, 'a nonempty string')
            if 'screenIds' not in flow:
                continue
            if not isinstance(flow['screenIds'], list):
                self.errors.append(f'{flow_label}.screenIds must be a list')
                continue
            for index, screen_id in enumerate(flow['screenIds']):
                if not _slug(screen_id) or screen_id not in screen_ids:
                    self.errors.append(f'{flow_label}.screenIds[{index}] references unknown screen: {screen_id!r}')


def load_catalog(root: Path) -> list:
    """Validate the whole catalog, including drafts, before generating files."""
    path = root / 'data/ui-library.json'
    try:
        data = json.loads(path.read_text(encoding='utf-8'))
    except (OSError, ValueError) as error:
        raise ValueError(f'Cannot read {path}: {error}') from error

    validator = CatalogValidator(root)
    data = validator.record(data, 'catalog', ('version', 'apps'))
    if data is not None:
        validator.field(data, 'version', 'catalog', lambda value: type(value) is int and value == 1, '1')
        for app, label in validator.records(data, 'apps', 'catalog', APP_FIELDS, APP_OPTIONAL):
            validator.app(app, label)
    if validator.errors:
        raise ValueError('\n'.join(validator.errors))
    return data['apps']


def app_url(app):
    return f"{UI}{app['id']}/"


def screen_url(app, screen):
    return f"{app_url(app)}{screen['id']}/"


def image_url(app, screen):
    return f"{UI}img/{app['id']}/{quote(Path(screen['image']).name)}"


def image_alt(app, screen):
    return screen.get('alt', f"{app['name']} {screen['pattern']} screen: {screen['title']}")


def image_html(app, screen):
    dimensions = ''.join(f' {key}="{screen[key]}"' for key in ('width', 'height') if key in screen)
    return (f'<img src="{escape(image_url(app, screen))}" alt="{escape(image_alt(app, screen))}"'
            f'{dimensions} loading="lazy">')


def draft_badge(app):
    return '<span class="ui-draft">Draft — not published</span>' if app['status'] == 'draft' else ''


def disclaimer(app):
    return f'<p class="ui-disclaimer">{escape(app["disclaimer"])}</p>' if 'disclaimer' in app else ''


def chips(values):
    return ''.join(f'<span class="ui-chip">{escape(value)}</span>' for value in values)


def schema_json(data):
    # Escape script delimiters while preserving the original JSON-LD strings.
    return (json.dumps({'@context': 'https://schema.org', **data}, ensure_ascii=False)
            .replace('&', r'\u0026').replace('<', r'\u003c').replace('>', r'\u003e'))


def page(path, title, description, body, *, noindex=False, image=None, schema=None):
    canonical = ORIGIN + path
    robots = '\n  <meta name="robots" content="noindex">' if noindex else ''
    og_image = f'\n  <meta property="og:image" content="{escape(ORIGIN + image)}">' if image else ''
    structured = f'\n  <script type="application/ld+json">{schema_json(schema)}</script>' if schema else ''
    current = ' aria-current="page"' if path == UI else ''
    return f'''<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>{escape(title)}</title>
  <meta name="description" content="{escape(description)}">
  <link rel="canonical" href="{escape(canonical)}">
  <meta property="og:type" content="website">
  <meta property="og:title" content="{escape(title)}">
  <meta property="og:description" content="{escape(description)}">
  <meta property="og:url" content="{escape(canonical)}">{og_image}{robots}
  <link rel="icon" href="{BASE}favicon-32.png?v=popcorn-1" type="image/png" sizes="32x32">
  <link rel="icon" href="{BASE}favicon.svg?v=popcorn-1" type="image/svg+xml">
  <link rel="apple-touch-icon" href="{BASE}favicon-180.png?v=popcorn-1">
  <link rel="stylesheet" href="{BASE}style.css">
  <link rel="stylesheet" href="/shared/site-header.css">
  <link rel="stylesheet" href="{BASE}ui-library.css">
  <script src="/shared/site-header.js" defer></script>
  <script src="{BASE}ui-library.js" type="module"></script>{structured}
</head>
<body>
  <a class="skip-link" href="#content">Skip to content</a>
  <header class="masthead site-header" data-site-header data-site-page="ui-library">
    <div class="brand"><a class="logo" href="/">Serena Tan</a></div>
    <nav class="meta" aria-label="Page navigation"><a href="{BASE}">Launch videos</a><a href="{UI}"{current}>UI library</a></nav>
  </header>
  <main class="document ui-library" id="content">
{body}
    <footer class="footer numbered" data-line="007"><span>Serena Launch</span><a href="{BASE}privacy.html">Privacy</a><a href="#">Back to top ↑</a></footer>
  </main>
</body>
</html>
'''


def screen_card(app, screen, *, browse=False):
    attributes = ''
    if browse:
        search = ' '.join([app['name'], app['category'], app.get('kind', 'app-ui'), screen['title'],
                           screen['pattern'], *screen['tags'], screen.get('description', '')])
        attributes = (f' data-ui-card data-pattern="{escape(screen["pattern"])}"'
                      f' data-platform="{app["platform"]}" data-stage="{app["stage"]}"'
                      f' data-search="{escape(search)}"')
    return f'''      <article class="ui-card"{attributes}>
        <a class="ui-card-link" href="{screen_url(app, screen)}">
          {image_html(app, screen)}
          <h3>{escape(screen['title'])}</h3>
        </a>
        <p class="ui-byline">{escape(app['name'])}</p>
        <div class="ui-chips">{chips([screen['pattern'], PLATFORMS[app['platform']]])}</div>
        {draft_badge(app) if browse else ''}
      </article>'''


def select_filter(key, heading, options):
    choices = ''.join(f'<option value="{escape(value)}">{escape(label)}</option>' for value, label in options)
    return (f'<label><span class="sr-only">{heading}</span><select name="{key}">'
            f'<option value="">All {heading.lower()}s</option>{choices}</select></label>')


def count_text(count):
    return f"{count} {'screen' if count == 1 else 'screens'}"


def browse_page(apps):
    tagline = 'Free UI screenshots, no login required. Browse by launch stage from build → launch → promote.'
    screens = [(app, screen) for app in apps for screen in app['screens']]
    patterns = sorted({screen['pattern'] for _, screen in screens}, key=lambda value: (value.casefold(), value))
    pattern_filter = select_filter('pattern', 'Pattern', [(pattern, pattern) for pattern in patterns])
    platform_filter = select_filter('platform', 'Platform', PLATFORMS.items())
    stage_filter = select_filter('stage', 'Stage', STAGES.items())
    cards = '\n'.join(screen_card(app, screen, browse=True) for app, screen in screens)
    app_list = '\n'.join(
        f'        <li><a href="{app_url(app)}">{escape(app["name"])}</a> '
        f'<span class="ui-byline">{PLATFORMS[app["platform"]]} · {STAGES[app["stage"]]}</span> '
        f'{draft_badge(app)}</li>'
        for app in apps
    )
    apps_section = f'''    <section class="section numbered" data-line="004" aria-labelledby="apps-title">
      <div class="section-heading"><h2 id="apps-title">Apps</h2></div>
      <ul class="ui-app-list">
{app_list}
      </ul>
    </section>''' if apps else ''
    empty_state = (
        '<p class="empty" data-ui-empty hidden>No matching screens.</p>' if screens
        else '<p class="empty">Screens are on the way.</p>'
    )
    body = f'''    <section class="ui-intro numbered" data-line="002" aria-labelledby="ui-title">
      <h1 id="ui-title">UI library</h1>
      <p class="intro-tagline">{tagline}</p>
    </section>
    <section class="section numbered" data-line="003" aria-labelledby="screens-title">
      <div class="section-heading"><h2 id="screens-title">Screens</h2><span data-ui-count role="status">{count_text(len(screens))}</span></div>
      <div class="filter-bar ui-filters" data-ui-filters hidden>
        <label class="search-label"><span class="sr-only">Search screens</span><input type="search" name="q" placeholder="Search screens…"></label>
        {pattern_filter}
        {platform_filter}
        {stage_filter}
      </div>
      <div class="ui-grid">
{cards}
      </div>
      {empty_state}
    </section>
{apps_section}'''
    return page(UI, 'UI library — Serena Launch', tagline, body,
                noindex=any(app['status'] == 'draft' for app in apps))


def flow_html(app, flow, screens):
    steps = '\n'.join(
        f'        <li><a href="{screen_url(app, screens[screen_id])}">'
        f'{image_html(app, screens[screen_id])}<span>{escape(screens[screen_id]["title"])}</span></a></li>'
        for screen_id in flow['screenIds']
    )
    return f'''      <h3>{escape(flow['title'])}</h3>
      <ol class="ui-flow">
{steps}
      </ol>'''


def breadcrumbs(app=None):
    app_link = f' <span aria-hidden="true">/</span> <a href="{app_url(app)}">{escape(app["name"])}</a>' if app else ''
    return f'<nav class="ui-breadcrumbs" aria-label="Breadcrumb"><a href="{UI}">UI library</a>{app_link}</nav>'


def app_page(app):
    platform = PLATFORMS[app['platform']]
    title = f"{app['name']} UI screens — {platform} — Serena Launch"
    description = app.get('description', f"Browse {app['name']} UI screenshots and flows for {platform}.")
    cards = '\n'.join(screen_card(app, screen) for screen in app['screens'])
    by_id = {screen['id']: screen for screen in app['screens']}
    flows = '\n'.join(flow_html(app, flow, by_id) for flow in app['flows'])
    flow_section = f'''    <section class="section numbered" data-line="004" aria-labelledby="flows-title">
      <div class="section-heading"><h2 id="flows-title">Flows</h2></div>
{flows}
    </section>''' if flows else ''
    body = f'''    <section class="ui-intro numbered" data-line="002" aria-labelledby="ui-title">
      {breadcrumbs()}
      <h1 id="ui-title">{escape(app['name'])}</h1>
      <p class="intro-tagline">{escape(description)}</p>
      <div class="ui-chips">{chips([platform, STAGES[app['stage']], app['category']])}</div>
      {draft_badge(app)}
      {disclaimer(app)}
    </section>
    <section class="section numbered" data-line="003" aria-labelledby="screens-title">
      <div class="section-heading"><h2 id="screens-title">Screens</h2><span>{count_text(len(by_id))}</span></div>
      <div class="ui-grid">
{cards}
      </div>
    </section>
{flow_section}'''
    schema = {
        '@type': 'CollectionPage',
        'name': app['name'],
        'url': ORIGIN + app_url(app),
        'description': description,
        'mainEntity': {
            '@type': 'ItemList',
            'itemListElement': [
                {'@type': 'ListItem', 'position': index, 'url': ORIGIN + screen_url(app, screen)}
                for index, screen in enumerate(app['screens'], start=1)
            ],
        },
    }
    first_image = image_url(app, app['screens'][0]) if app['screens'] else None
    return page(app_url(app), title, description, body, noindex=app['status'] == 'draft',
                image=first_image, schema=schema)


def screen_page(app, index):
    screens = app['screens']
    screen = screens[index]
    title = f"{screen['title']} — {app['name']} {screen['pattern']} screen — Serena Launch"
    description = screen.get('description',
                             f"View {screen['title']}, the {screen['pattern']} screen from {app['name']} on {PLATFORMS[app['platform']]}.")
    neighbors = []
    for step, direction in ((-1, '← Previous'), (1, 'Next →')):
        if 0 <= index + step < len(screens):
            neighbor = screens[index + step]
            neighbors.append(f'<a href="{screen_url(app, neighbor)}">{direction} · {escape(neighbor["title"])}</a>')
    body = f'''    <section class="ui-intro numbered" data-line="002" aria-labelledby="ui-title">
      {breadcrumbs(app)}
      <h1 id="ui-title">{escape(screen['title'])}</h1>
      <p class="intro-tagline">{escape(description)}</p>
      <div class="ui-chips">{chips([screen['pattern'], PLATFORMS[app['platform']], *screen['tags']])}</div>
      {draft_badge(app)}
      {disclaimer(app)}
    </section>
    <section class="section numbered ui-screen" data-line="003" aria-label="Screenshot">
      {image_html(app, screen)}
      <nav class="ui-screen-nav" aria-label="More screens">
        <a href="{app_url(app)}">All {escape(app['name'])} screens</a>
        {' '.join(neighbors)}
      </nav>
    </section>'''
    image = image_url(app, screen)
    schema = {
        '@type': 'ImageObject',
        'name': screen['title'],
        'description': description,
        'url': ORIGIN + screen_url(app, screen),
        'contentUrl': ORIGIN + image,
    }
    for key in ('width', 'height'):
        if key in screen:
            schema[key] = screen[key]
    return page(screen_url(app, screen), title, description, body, noindex=app['status'] == 'draft',
                image=image, schema=schema)


def write_page(directory, url, html):
    target = directory / url.removeprefix(UI) / 'index.html'
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_text(html, encoding='utf-8')


def write_sitemap(directory, apps):
    urls = [UI]
    for app in apps:
        if app['status'] == 'published':
            urls.append(app_url(app))
            urls.extend(screen_url(app, screen) for screen in app['screens'])
    sitemap = ET.Element('urlset', xmlns='http://www.sitemaps.org/schemas/sitemap/0.9')
    for url in urls:
        ET.SubElement(ET.SubElement(sitemap, 'url'), 'loc').text = ORIGIN + url
    ET.indent(sitemap)
    ET.ElementTree(sitemap).write(directory / 'sitemap.xml', encoding='utf-8', xml_declaration=True)


def build_ui_library(root: Path, out: Path, include_drafts: bool = False) -> int:
    """Generate the UI subtree and return the number of rendered screens."""
    apps = [app for app in load_catalog(root) if include_drafts or app['status'] == 'published']
    stage_order = list(STAGES)
    apps.sort(key=lambda app: (stage_order.index(app['stage']), app['name'].casefold(), app['id']))
    directory = out / 'ui'
    if directory.resolve().is_relative_to((root / 'assets/ui').resolve()):
        raise ValueError('The UI output directory cannot be inside the source image directory')
    # This subtree is generated. Rebuild it so removed pages and preview drafts
    # cannot survive a later production build into the same output directory.
    if directory.exists():
        shutil.rmtree(directory)
    write_page(directory, UI, browse_page(apps))
    for app in apps:
        write_page(directory, app_url(app), app_page(app))
        for index, screen in enumerate(app['screens']):
            source = root / screen['image']
            target = directory / 'img' / app['id'] / source.name
            target.parent.mkdir(parents=True, exist_ok=True)
            shutil.copy2(source, target)
            write_page(directory, screen_url(app, screen), screen_page(app, index))
    write_sitemap(directory, apps)
    return sum(len(app['screens']) for app in apps)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument('--output', type=Path, help='Directory served at /launchvideo/')
    mode.add_argument('--validate-only', action='store_true', help='Validate the catalog and source images without building')
    parser.add_argument('--include-drafts', action='store_true', help='Include drafts in the preview')
    args = parser.parse_args()
    if args.validate_only:
        try:
            apps = load_catalog(ROOT)
        except ValueError as error:
            parser.exit(1, f'{error}\n')
        print(f'Validated the UI catalog ({len(apps)} apps).')
        return
    count = build_ui_library(ROOT, args.output, include_drafts=args.include_drafts)
    for filename in ('style.css', 'ui-library.css', 'ui-library.js', 'favicon-32.png', 'favicon.svg', 'favicon-180.png'):
        shutil.copy2(ROOT / 'site' / filename, args.output / filename)
    print(f'Built {args.output / "ui"} with {count_text(count)}.')


if __name__ == '__main__':
    main()
