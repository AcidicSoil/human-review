# Human Review web assets

Derived from the existing `../logo-light.svg` and `../logo-dark.svg`.
Generated using [web-asset-generator](https://github.com/alonw0/web-asset-generator)
at revision `c6d56dc54ab86eae4eeb1393d9c8cdc71ae8d1a8`.

| Directory | Assets |
| --- | --- |
| light/ and dark/ | 16, 32 and 96px PNG favicons; ICO with 16, 32 and 48px frames; 180px Apple and 192/512px Android icons |
| social/ | Open Graph 1200×630, Twitter 1200×675, square 1200×1200 |

The source SVGs and existing project artwork are unchanged.
The generator was run with validation enabled using isolated Pillow 13.0.0
and PNG renders of the existing SVGs. ICO files were regenerated from
the full-resolution source to include every listed frame. App icons were
flattened against their respective brand backgrounds. Social cards use
the existing light logo and its cream/brown palette.

Use the wide Open Graph image for repository social previews and the
Twitter-sized image for large Twitter cards; the square image is an
alternate, not a standard wide Twitter card. These are static design
assets, not a claim of installable PWA support. Both browser shells reference the namespaced /hr-brand/ assets, using the browser color preference to select light or dark favicon. Social artwork remains available for repository sharing; no public metadata URL is assumed.
