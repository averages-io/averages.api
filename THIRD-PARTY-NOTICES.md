# Third-party notices

The Averages.io API is GPL-3.0 (see `LICENSE`). It includes, or calls, the
third-party material below, each used under its own license.

1. **The Worker** (`src/`): npm packages bundled into the deployed Worker.
2. **Ask A.I.'s models** (2026-12): A.I. models the Worker calls on Cloudflare
   Workers AI. They run on Cloudflare's servers; none of their files are in this
   repository or the Worker.

The file converter container (`container/`, 2026-10-15) and its Python packages
were removed with the Word converter, so they are no longer listed.

---

## 1. The Worker

| Package | Version | License | Copyright |
|---|---|---|---|
| [hono](https://github.com/honojs/hono) | ^4.13 | MIT | Copyright (c) 2021 - present, Yusuke Wada and Hono contributors |

Build-time only (not in the deployed Worker): `wrangler`, `typescript` and
`@cloudflare/workers-types`, each under its own license in `node_modules/`.

---

## 2. Ask A.I.'s models

Used by Ask A.I. (`src/ask.ts`, `src/askTools.ts`), through Cloudflare Workers
AI's `AI` binding. Each is used under its own license and Cloudflare's terms.

| Model | Used for | License | Copyright |
|---|---|---|---|
| [IBM Granite 4.0 H Micro](https://huggingface.co/ibm-granite/granite-4.0-h-micro) (`@cf/ibm-granite/granite-4.0-h-micro`) | Picking lookups and writing answers | Apache-2.0 | Copyright IBM Corp. |
| [BGE-M3](https://huggingface.co/BAAI/bge-m3) (`@cf/baai/bge-m3`) | Ranking lookups and results by meaning | MIT | Copyright (c) Beijing Academy of Artificial Intelligence (BAAI) |

"Granite" and "IBM" are IBM's trademarks. Ask A.I. isn't made or endorsed by
IBM, BAAI or Cloudflare. Apache-2.0's full text:
https://www.apache.org/licenses/LICENSE-2.0

---

## License texts

### MIT License (hono, BGE-M3)

```
Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```
