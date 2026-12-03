import json
from pathlib import Path
import tempfile
import unittest
import xml.etree.ElementTree as ET

from build_ui_library import ROOT, build_ui_library, load_catalog


class UILibraryTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.out = self.root / 'output'
        (self.root / 'data').mkdir()
        images = self.root / 'assets/ui'
        images.mkdir(parents=True)
        for name in ('live', 'draft'):
            (images / f'{name}.svg').write_text('<svg xmlns="http://www.w3.org/2000/svg"/>', encoding='utf-8')
        self.apps = [self.app('live', 'published'), self.app('draft', 'draft')]

    @staticmethod
    def app(app_id, status):
        return {
            'id': app_id,
            'name': app_id.title(),
            'platform': 'web',
            'category': 'Productivity',
            'stage': 'build',
            'status': status,
            'screens': [{
                'id': 'start',
                'title': 'Start',
                'pattern': 'onboarding',
                'image': f'assets/ui/{app_id}.svg',
                'tags': [],
            }],
            'flows': [{'id': 'first-run', 'title': 'First run', 'screenIds': ['start']}],
        }

    def write_data(self):
        (self.root / 'data/ui-library.json').write_text(
            json.dumps({'version': 1, 'apps': self.apps}), encoding='utf-8'
        )

    def page(self, path):
        return (self.out / 'ui' / path / 'index.html').read_text(encoding='utf-8')

    def test_validation_aggregates_errors(self):
        live, draft = self.apps
        live['platform'] = 'desktop'
        live['stage'] = 'ship'
        live['status'] = 'private'
        live['screens'][0]['image'] = 'assets/ui/missing.svg'
        live['flows'][0]['screenIds'] = ['unknown']
        draft['id'] = live['id']
        draft['screens'][0]['id'] = 'Bad_Name'
        draft['screens'][0]['image'] = 'assets/elsewhere.svg'
        (self.root / 'assets/elsewhere.svg').touch()
        self.write_data()

        with self.assertRaises(ValueError) as error:
            build_ui_library(self.root, self.out)
        for detail in ('platform must be one of', 'stage must be one of', 'status must be one of',
                       'duplicate id', 'image is missing', 'references unknown screen',
                       'must be under assets/ui', 'id must be lowercase kebab-case'):
            self.assertIn(detail, str(error.exception))
        self.assertFalse(self.out.exists())

    def test_image_cannot_escape_through_symlink(self):
        outside = self.root / 'other.svg'
        outside.touch()
        (self.root / 'assets/ui/escape.svg').symlink_to(outside)
        self.apps[0]['screens'][0]['image'] = 'assets/ui/escape.svg'
        self.write_data()

        with self.assertRaisesRegex(ValueError, 'must resolve inside the repo under assets/ui'):
            load_catalog(self.root)

    def test_drafts_are_opt_in_and_removed_from_reused_output(self):
        self.write_data()
        self.assertEqual(build_ui_library(self.root, self.out), 1)
        self.assertIn('href="/launchvideo/ui/live/start/"', self.page(''))
        self.assertNotIn('/launchvideo/ui/draft/', self.page(''))
        self.assertFalse((self.out / 'ui/draft').exists())
        self.assertFalse((self.out / 'ui/img/draft').exists())

        self.assertEqual(build_ui_library(self.root, self.out, include_drafts=True), 2)
        for path in ('', 'draft', 'draft/start'):
            self.assertIn('<meta name="robots" content="noindex">', self.page(path))
            self.assertIn('Draft — not published', self.page(path))
        self.assertNotIn('noindex', self.page('live/start'))
        self.assertTrue((self.out / 'ui/img/draft/draft.svg').is_file())

        build_ui_library(self.root, self.out)
        self.assertFalse((self.out / 'ui/draft').exists())
        self.assertFalse((self.out / 'ui/img/draft').exists())
        self.assertNotIn('noindex', self.page(''))

    def test_drafts_only_leave_an_indexable_empty_browse_page(self):
        self.apps.pop(0)
        self.write_data()
        self.assertEqual(build_ui_library(self.root, self.out), 0)
        self.assertIn('Screens are on the way.', self.page(''))
        self.assertNotIn('noindex', self.page(''))
        self.assertFalse((self.out / 'ui/img').exists())

    def test_pages_escape_text_attributes_and_structured_data(self):
        self.apps[0]['name'] = 'Notes & "Lists" </script><b>'
        self.apps[0]['screens'][0]['title'] = '<Start>'
        self.apps[0]['screens'][0]['alt'] = 'Tap "Start" & continue'
        self.write_data()
        build_ui_library(self.root, self.out)

        for path in ('', 'live', 'live/start'):
            html = self.page(path)
            self.assertIn('Notes &amp; &quot;Lists&quot; &lt;/script&gt;&lt;b&gt;', html)
            self.assertIn('&lt;Start&gt;', html)
            self.assertNotIn('</script><b>', html)
            self.assertIn('alt="Tap &quot;Start&quot; &amp; continue"', html)
        self.assertIn(r'\u003c/script\u003e', self.page('live'))
        self.assertIn('content="https://serenatan.org/launchvideo/ui/img/live/live.svg"', self.page('live/start'))

    def test_preview_sitemap_includes_only_public_urls(self):
        self.write_data()
        build_ui_library(self.root, self.out, include_drafts=True)
        sitemap = ET.parse(self.out / 'ui/sitemap.xml')
        urls = [node.text for node in sitemap.findall('.//{http://www.sitemaps.org/schemas/sitemap/0.9}loc')]
        self.assertEqual(urls, [
            'https://serenatan.org/launchvideo/ui/',
            'https://serenatan.org/launchvideo/ui/live/',
            'https://serenatan.org/launchvideo/ui/live/start/',
        ])

    def test_repository_catalog_validates(self):
        load_catalog(ROOT)


if __name__ == '__main__':
    unittest.main()
