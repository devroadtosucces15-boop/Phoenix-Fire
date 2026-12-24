# Prepared files for a faster page load

`phoenix/speed.mjs` puts these in the built site. The art they are made from stays in `phoenix/overlay/`. The logo-sized `phoenix/overlay/crest-sm.png` was repacked in place (61 KB to 18 KB, same picture).

| File | Made from | How |
|---|---|---|
| `crest-lg.avif` | `crest-lg.png` | same size, AVIF quality 62, 4:4:4 |
| `crest-md.png` | `crest.png` | 360 px wide, 256-colour PNG |
| `font-*.woff2`, `fonts.css` | Google Fonts | Inter 400 to 700 and Oswald 500 to 700, every alphabet, licence in `font-LICENSE.txt` |

**Changed the crest?** The build notices, uses the new original and prints a warning. To get the light versions back, in any folder outside this repo:

```bash
npm i sharp
node /path/to/Phoenix-Fire/phoenix/speed/make.mjs
```
