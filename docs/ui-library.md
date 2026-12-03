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
- Use ios, android, or web for platform, and build, launch, or promote for stage. Category and pattern are nonempty strings. The importer's pattern vocabulary includes `onboarding`, `home`, `feed`, `list`, `detail`, `form`, `checkout`, `paywall`, `chat`, `profile`, `settings`, `search`, `empty-state`, and `chart`. Tags are a list of strings.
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

## Importing screens from AnyoneOS

Run a real import only after the app owner confirms which AnyoneOS apps are final. Use Node.js 22.13 or newer for the local QA server's SQLite support. The AnyoneOS checkout must already be on `cloudflare`, and you must run `node scripts/build.mjs` yourself in that checkout to create `.build/public/index.html`. The catalog records the checkout's HEAD, so build from the revision you intend to credit.

Use an existing Playwright installation. Set `UI_IMPORT_PLAYWRIGHT` to the absolute path to its `playwright/index.mjs` if `import('playwright')` does not resolve from this worktree. The importer uses local Google Chrome at `/Applications/Google Chrome.app/Contents/MacOS/Google Chrome` by default. Set `PW_EXECUTABLE` to override that path.

From this worktree, list the recipe IDs and check the plan.

```sh
node scripts/import-ui-screens.mjs --list
node scripts/import-ui-screens.mjs --apps notes,settings,calendar,venmo,robinhood --anyoneos ~/code/anyoneos --dry-run
```

Once the app owner has confirmed the selection, run the import for those recipe IDs.

```sh
node scripts/import-ui-screens.mjs --apps notes,settings,calendar,venmo,robinhood --anyoneos ~/code/anyoneos --port 8797
```

The local QA server uses a fresh temporary data directory and defaults to port 8797. The importer checks that the port is available and cleans up the server and temporary data when it exits. Dry runs check prerequisites and print planned writes without starting the server or browser.

Captures are static iPhone 13 PNGs. The importer uses a temporary browser save with a fixture identity, no story text, and no transactions. It blocks external requests and AI endpoints, stops before submitting any payment or order, and excludes story, chat, gambling, and NSFW surfaces. It replaces app media and image backgrounds with gray blocks, with explicit exceptions for the Venmo logo and Robinhood chart, and masks names and other sensitive text. A screen with NSFW terms in visible text is skipped. Each capture carries an on-image Recreation badge.

The importer writes `assets/ui/anyoneos-<recipeId>/<screenId>.png` and upserts the selected apps in `data/ui-library.json`. Each import forces those apps to draft, records recreation attribution and source metadata, and validates the catalog. If a screen fails, the importer saves the successful captures to the draft, removes stale screenshots from the app's output directory, and exits nonzero with the skipped screens. An app with zero successful captures has an empty draft.

Use these commands to preview the drafts locally.

```sh
python3 scripts/build_ui_library.py --output site-public/launchvideo --include-drafts
python3 -m http.server --bind 127.0.0.1 --directory site-public
```

Open `http://127.0.0.1:8000/launchvideo/ui/`. Review every image for cropping, redaction and the Recreation badge, then check the disclaimer, source and flow order on the app page. After review, change that app's `status` to `published` in the catalog and run `python3 scripts/build_ui_library.py --validate-only`. A later import moves the app back to draft for a new review.
