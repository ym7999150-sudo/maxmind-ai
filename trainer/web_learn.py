"""MaxCoder web learning: collect Arabic + English text from the web into trainer/data/web/*.txt.
The next training run (local or on GitHub Actions) mixes this text with the Python code corpus.

  python trainer/web_learn.py --from-sources            # every topic/url listed in trainer/sources.json
  python trainer/web_learn.py --search "خوارزمية" --lang ar --limit 3
  python trainer/web_learn.py --url https://example.org/article

Search uses the public Wikipedia API (no key). Only stdlib is used.
"""
import argparse, hashlib, ipaddress, json, os, re, socket, sys, urllib.parse, urllib.request
from html.parser import HTMLParser

HERE = os.path.dirname(os.path.abspath(__file__))
UA = "MaxCoder/1.0 (MAXMIND local trainer; +https://github.com/ym7999150-sudo/maxmind-ai)"
MAX_BYTES = 3_000_000
LANGS = ("ar", "en")


def web_dir(home=HERE):
    d = os.path.join(home, "data", "web")
    os.makedirs(d, exist_ok=True)
    return d


class _SafeRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        u = urllib.parse.urlparse(newurl)
        if u.scheme not in ("http", "https") or not u.hostname or not _public_host(u.hostname):
            raise ValueError("Redirect to a non-public address was blocked")
        return super().redirect_request(req, fp, code, msg, headers, newurl)


def _get(url, timeout=20):
    req = urllib.request.Request(url, headers={"User-Agent": UA, "Accept-Language": "ar,en"})
    with urllib.request.build_opener(_SafeRedirect).open(req, timeout=timeout) as r:
        return r.read(MAX_BYTES + 1)[:MAX_BYTES], r.headers.get_content_charset() or "utf-8", r.headers.get_content_type()


def _wiki(lang, params):
    q = urllib.parse.urlencode({**params, "format": "json", "formatversion": 2})
    body, cs, _ = _get(f"https://{lang}.wikipedia.org/w/api.php?{q}")
    return json.loads(body.decode(cs, errors="replace"))


def _clean(text):
    text = re.sub(r"\n==+\s*(References|External links|See also|Further reading|Notes|المراجع|وصلات خارجية|انظر أيضًا|انظر أيضا|مصادر|ملاحظات)\s*==+[\s\S]*$", "", text)
    text = re.sub(r"\n{3,}", "\n\n", text)
    return text.strip()


def _save(home, lang, title, source, text):
    slug = hashlib.sha1(source.encode()).hexdigest()[:12]
    path = os.path.join(web_dir(home), f"{lang}-{slug}.txt")
    with open(path, "w", encoding="utf-8") as f:
        f.write(f"# {title}\n# source: {source}\n\n{text}\n")
    return dict(file=os.path.basename(path), title=title, lang=lang, source=source, chars=len(text))


def remember(doc, home=HERE):
    """Store a fetched document in the knowledge folder (used by the next training run and by chat memory)."""
    return _save(home, doc["lang"], doc["title"], doc["url"], doc["text"])


def fetch_wiki(query, lang="ar", limit=3):
    """Search Wikipedia in `lang`; return the plain text of the top `limit` articles (nothing is saved)."""
    if lang not in LANGS:
        raise ValueError("lang must be ar or en")
    hits = _wiki(lang, dict(action="query", list="search", srsearch=query, srlimit=max(1, min(int(limit), 10))))
    titles = [h["title"] for h in hits.get("query", {}).get("search", [])]
    docs = []
    for t in titles:
        pages = _wiki(lang, dict(action="query", prop="extracts", explaintext=1, titles=t)).get("query", {}).get("pages", [])
        text = _clean((pages[0].get("extract") or "") if pages else "")
        if len(text) > 200:
            docs.append(dict(title=t, lang=lang, text=text,
                             url=f"https://{lang}.wikipedia.org/wiki/{urllib.parse.quote(t.replace(' ', '_'))}"))
    return docs


def learn_search(query, lang="ar", limit=3, home=HERE):
    """Search Wikipedia in `lang` and store the plain text of the top `limit` articles."""
    return [remember(d, home) for d in fetch_wiki(query, lang, limit)]


class _Text(HTMLParser):
    SKIP = {"script", "style", "noscript", "nav", "footer", "header", "svg", "form"}
    BLOCK = {"p", "div", "br", "li", "h1", "h2", "h3", "h4", "pre", "tr", "section", "article"}

    def __init__(self):
        super().__init__()
        self.out, self.skip, self.title, self._in_title = [], 0, "", False

    def handle_starttag(self, tag, a):
        if tag in self.SKIP:
            self.skip += 1
        if tag == "title":
            self._in_title = True
        if tag in self.BLOCK:
            self.out.append("\n")

    def handle_endtag(self, tag):
        if tag in self.SKIP and self.skip:
            self.skip -= 1
        if tag == "title":
            self._in_title = False

    def handle_data(self, d):
        if self._in_title:
            self.title += d
        elif not self.skip:
            self.out.append(d)


def _public_host(host):
    """Refuse URLs that resolve to loopback / private / link-local addresses (no SSRF into the local network)."""
    try:
        infos = socket.getaddrinfo(host, None)
    except socket.gaierror:
        return False
    return all(ipaddress.ip_address(i[4][0]).is_global for i in infos)


def learn_url(url, home=HERE):
    return [remember(fetch_url(url), home)]


def fetch_url(url):
    """Fetch a public web page and return {title, lang, text, url} (nothing is saved)."""
    u = urllib.parse.urlparse(url)
    if u.scheme not in ("http", "https") or not u.hostname:
        raise ValueError("Only http(s) URLs are allowed")
    if not _public_host(u.hostname):
        raise ValueError("That address is not a public web site")
    body, cs, ctype = _get(url)
    text = body.decode(cs, errors="replace")
    title = u.hostname
    if "html" in ctype:
        p = _Text()
        p.feed(text)
        title = re.sub(r"\s+", " ", p.title).strip() or title
        text = "".join(p.out)
    text = _clean(re.sub(r"[ \t]+", " ", text))
    if len(text) < 200:
        raise ValueError("Not enough readable text on that page")
    lang = "ar" if len(re.findall(r"[؀-ۿ]", text)) > len(text) * 0.2 else "en"
    return dict(title=title, lang=lang, text=text, url=url)


def load_sources(home=HERE):
    p = os.path.join(HERE, "sources.json")
    return json.load(open(p, encoding="utf-8")) if os.path.exists(p) else {"topics": {}, "urls": []}


def learn_sources(home=HERE, per_topic=2, log=print):
    src, saved = load_sources(home), []
    for lang, topics in src.get("topics", {}).items():
        for t in topics:
            try:
                got = learn_search(t, lang, per_topic, home)
                saved += got
                log(f"[{lang}] {t}: {len(got)} article(s)")
            except Exception as e:
                log(f"[{lang}] {t}: failed ({e})")
    for url in src.get("urls", []):
        try:
            saved += learn_url(url, home)
            log(f"[url] {url}: ok")
        except Exception as e:
            log(f"[url] {url}: failed ({e})")
    return saved


def knowledge(home=HERE):
    docs = []
    for f in sorted(os.listdir(web_dir(home))):
        if f.endswith(".txt"):
            p = os.path.join(web_dir(home), f)
            with open(p, encoding="utf-8") as fh:
                title = fh.readline().lstrip("# ").strip()
                source = fh.readline().replace("# source:", "").strip()
            docs.append(dict(file=f, title=title, source=source, lang=f[:2], bytes=os.path.getsize(p)))
    return docs


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--home", default=HERE)
    ap.add_argument("--from-sources", action="store_true")
    ap.add_argument("--per-topic", type=int, default=2)
    ap.add_argument("--search")
    ap.add_argument("--lang", default="ar")
    ap.add_argument("--limit", type=int, default=3)
    ap.add_argument("--url")
    a = ap.parse_args()
    if a.from_sources:
        r = learn_sources(a.home, a.per_topic)
    elif a.search:
        r = learn_search(a.search, a.lang, a.limit, a.home)
    elif a.url:
        r = learn_url(a.url, a.home)
    else:
        ap.print_help()
        sys.exit(1)
    print(f"saved {len(r)} document(s), {sum(d['chars'] for d in r):,} characters")
