"""Stitch the existing hk-live page + parking map + cafe list into one tabbed index.html."""

import os

ROOT = os.path.dirname(os.path.abspath(__file__))
BASE = os.path.join(ROOT, "base_hk_live.html")
PARTS = os.path.join(ROOT, "parts")
OUT = os.path.join(ROOT, "index.html")

MAPLIBRE_CSS = '<link rel="stylesheet" href="https://fastly.jsdelivr.net/npm/maplibre-gl@4.7.1/dist/maplibre-gl.css">\n'
MAPLIBRE_JS = '<script src="https://fastly.jsdelivr.net/npm/maplibre-gl@4.7.1/dist/maplibre-gl.js"></script>\n'


def read(name):
    with open(os.path.join(PARTS, name), encoding="utf-8") as fh:
        return fh.read()


def main():
    with open(BASE, encoding="utf-8") as fh:
        html = fh.read()

    css = read("extra.css")
    body_parts = read("extra.html")
    net = read("net.js")
    js = read("app.js")

    # 1) head: maplibre css + extra css
    html = html.replace("</head>", MAPLIBRE_CSS + "<style>\n" + css + "\n</style>\n</head>", 1)

    # 2) open the "now" tab right after <body>
    html = html.replace(
        "<body>",
        "<body>\n" + body_parts.split("<section class=\"tabpage on\" id=\"p-park\"")[0]
        + '<section class="tabpage" id="p-now" role="tabpanel" aria-labelledby="tab-now">',
        1)

    # 3) close it before the original inline <script>
    idx = html.rfind("\n<script>")
    if idx < 0:
        raise SystemExit("anchor not found: inline script")
    html = html[:idx] + "\n</section>\n" + html[idx:]

    # 4) append park/cafe sections + libs + app.js after the original script block
    end = html.rfind("</script>")
    marker = '<section class="tabpage on" id="p-park"'
    tail = ("\n" + marker
            + body_parts.split(marker, 1)[1].rstrip()
            + "\n" + MAPLIBRE_JS
            + "<script>\n" + net + "\n</script>\n"
            + "<script>\n" + js + "\n</script>\n")
    html = html[:end + len("</script>")] + tail + html[end + len("</script>"):]

    with open(OUT, "w", encoding="utf-8") as fh:
        fh.write(html)

    print(f"index.html: {os.path.getsize(OUT)//1024} KB")


if __name__ == "__main__":
    main()

