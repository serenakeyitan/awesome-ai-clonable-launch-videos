# UI library

The library at /launchvideo/ui/ is free to browse without an account. Edit the shared catalog at [data/ui-library.json](../data/ui-library.json). The website generator and the MCP search tool read the same file.

## Catalog schema

The top-level object has an integer version of 1 and an apps array.

| Record | Required fields | Optional fields |
| --- | --- | --- |
| App | id, name, platform, category, stage, status, screens, flows | kind, description, disclaimer, source |
| Screen | id, title, pattern, image, tags | alt, width, height, description |
| Flow | id, title, screenIds | |

- Use lowercase kebab-case IDs. App IDs are unique in the catalog. Screen IDs and flow IDs are unique within their respective lists in an app. A flow lists its screen IDs in playback order, and each ID must belong to that app.
- Use ios, android, or web for platform, and build, launch, or promote for stage. Category and pattern are nonempty strings. Use consistent pattern labels such as onboarding, paywall, feed, chat, and settings so related screens share a filter. Tags are a list of strings.
- Store source image files in assets/ui/ and use repo-relative image paths. Supported extensions are PNG, JPG, JPEG, WebP and SVG. The file must resolve inside assets/ui/. Distinct images in the same app need distinct filenames because the build copies them into ui/img/<appId>/.
- Set kind to a lowercase kebab-case value. Its default is app-ui. Future collections such as pitch-deck, landing-page, and app-store-screenshots can use their own kind with an existing stage. For example, a landing-page collection can use the launch stage. Entries keep the same app, screen, and flow structure.
- An app description overrides the generated app summary. A disclaimer appears on the app and its screens. Source is an optional provenance object, for example {"type":"recreation","repo":"anyoneos"}.
- A screen description overrides the generated screen summary. Alt overrides the generated image description. Supply width and height as positive integers in pixels when known.

## Publishing and preview

Use published for entries ready to appear on the site and in the sitemap. Use draft for work in progress. Draft pages and images are generated only with the --include-drafts flag. The preview app and screen pages show a draft badge, and any browse page containing drafts and all draft detail pages send a noindex directive in HTML. Preview drafts are omitted from the sitemap.

To preview without building the full video site, run these commands from the worktree:

    python3 scripts/build_ui_library.py --output site-public/launchvideo --include-drafts
    python3 -m http.server --bind 127.0.0.1 --directory site-public

Open http://127.0.0.1:8000/launchvideo/ui/. The shared header assets are hosted by the portfolio site. The preview includes the library styles, filters, and icons.

The generator owns the ui/ directory inside the output directory and rebuilds it on each run. The production site build excludes drafts by default.
