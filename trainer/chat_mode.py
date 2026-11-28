"""MaxCoder chat mode: answers questions in Arabic or English.

1. Small talk (greetings, "who are you", thanks...) is answered directly.
2. Otherwise it looks in what it has already learned (trainer/data/web/*.txt).
3. If it does not know, it searches Wikipedia (Arabic or English, no API key), answers with the most relevant
   passages, cites the source, and remembers the article so it knows it next time (and trains on it later).

Answers are extracted from real sources, never invented, so they are accurate even though the model is small.
"""
import glob, math, os, re

import web_learn

AR = re.compile(r"[؀-ۿ]")
DIACRITICS = re.compile(r"[ً-ْٰـ]")
URL = re.compile(r"https?://\S+")

STOP = set("""
ما ماذا هو هي هم من مين ايه إيه اية ايش وش كيف ازاي إزاي ليه لماذا لما متى امتى فين اين أين هل كم قد ايش عن في على الى إلى
من مع و او أو ثم ان أن إن كان كانت يكون هذا هذه ذلك تلك اللي الذي التي الذين يعني بس كده كدا جدا عايز عاوز اعرف أعرف
عرف عرفني قولي قل اشرح اشرحلي وضح وضحلي معلومات معلومه معلومة عن تعريف معنى مفهوم يا ممكن لو سمحت انا انت إنت
what who whom whose which when where why how is are was were do does did the a an of to in on for about and or
tell me explain define definition meaning please can you could i know give info information
""".split())

SMALL_TALK = [
    (re.compile(r"^(ال)?سلام|^اهلا|^أهلا|^مرحبا|^هاي\b|^hi\b|^hello|^hey|^صباح|^مساء|^good (morning|evening)", re.I),
     "وعليكم السلام! 👋 أنا **MaxCoder**، الذكاء الاصطناعي بتاع MAXMIND. اسألني عن أي حاجة: لو أعرفها هقولهالك، ولو معرفهاش هدوّر على الويب وأجيبلك الإجابة بمصدرها.",
     "Hi! 👋 I'm **MaxCoder**, MAXMIND's own AI. Ask me anything: if I know it I'll answer, otherwise I'll search the web and bring you the answer with its source."),
    (re.compile(r"(انت|إنت|أنت) (مين|مين انت|ايه)|مين (انت|إنت|أنت)|من (انت|أنت)|اسمك|who are you|your name|what are you", re.I),
     "أنا **MaxCoder** 🧠، نموذج الذكاء الاصطناعي الخاص بـ MAXMIND. عندي طورين: **طور الكودر** بيكمّل الكود، و**طور الشات** اللي بتكلمه دلوقتي: بجاوب من اللي اتعلمته، ولو معرفش بدوّر في ويكيبيديا وبتعلم الإجابة.",
     "I'm **MaxCoder** 🧠, MAXMIND's own AI model. I have two modes: **Coder** continues code, and **Chat** (this one) answers from what I've learned and searches Wikipedia when I don't know — then remembers it."),
    (re.compile(r"ازيك|إزيك|عامل ايه|عامل إيه|كيف حالك|كيفك|اخبارك|أخبارك|how are you", re.I),
     "الحمد لله تمام! 😊 جاهز لأي سؤال.", "I'm doing great, thanks! 😊 Ready for your questions."),
    (re.compile(r"^(شكرا|شكراً|متشكر|تسلم|ميرسي|thanks|thank you|thx)", re.I),
     "العفو! 🌟 لو عندك سؤال تاني أنا موجود.", "You're welcome! 🌟 Ask me anything else."),
    (re.compile(r"^(باي|سلام عليكم ورحمة|مع السلامة|bye|goodbye)", re.I),
     "مع السلامة! 👋", "Goodbye! 👋"),
]


def is_ar(text):
    return len(AR.findall(text)) >= max(1, len(re.sub(r"\s", "", text)) * 0.3)


def norm(text):
    t = DIACRITICS.sub("", text.lower())
    return t.replace("أ", "ا").replace("إ", "ا").replace("آ", "ا").replace("ى", "ي").replace("ة", "ه")


def terms(text):
    out = []
    for w in re.findall(r"\w+", norm(text)):
        if w in STOP or len(w) < 2:
            continue
        if w.startswith("ال") and len(w) > 4:
            w = w[2:]
        elif w.startswith(("وال", "بال", "لل")) and len(w) > 5:
            w = w[3:] if w.startswith(("وال", "بال")) else w[2:]
        out.append(w)
    return out


def search_query(question):
    """Turn a chat question into a short search query (drop question words)."""
    words = [w for w in re.findall(r"\w+", question) if norm(w) not in STOP]
    return " ".join(words) or question


def sentences(text):
    parts = re.split(r"(?<=[.!?؟])\s+|\n+", text)
    return [p.strip() for p in parts if 25 <= len(p.strip()) <= 600 and not p.strip().startswith("=")
            and not p.strip().endswith((":", "："))]


def score(sentence, q):
    st = set(terms(sentence))
    hit = sum(1 for w in q if w in st or any(s.startswith(w) or w.startswith(s) for s in st if len(s) > 3 and len(w) > 3))
    return hit / math.sqrt(len(st) + 4)


def extract_answer(doc, q, n=4):
    """Intro of the article (its definition) + the most relevant other sentences, in original order."""
    sents = sentences(doc["text"])
    if not sents:
        return ""
    intro = sents[:2]
    rest = sorted(((score(s, q), i) for i, s in enumerate(sents[2:], 2)), reverse=True)
    picked = sorted(i for sc, i in rest[: max(0, n - len(intro))] if sc > 0)
    return " ".join(intro + [sents[i] for i in picked])


def doc_relevance(doc, q):
    title = set(terms(doc["title"]))
    head = set(terms(doc["text"][:3000]))
    if not q:
        return 0
    t_hit = sum(1 for w in q if w in title) / len(q)
    b_hit = sum(1 for w in q if w in head) / len(q)
    return 0.6 * t_hit + 0.4 * b_hit


def memory_docs(home):
    docs = []
    for p in glob.glob(os.path.join(web_learn.web_dir(home), "*.txt")):
        with open(p, encoding="utf-8") as f:
            title = f.readline().lstrip("# ").strip()
            url = f.readline().replace("# source:", "").strip()
            docs.append(dict(title=title, url=url, text=f.read(), lang=os.path.basename(p)[:2]))
    return docs


def fmt(text, sources, ar, how):
    head = {"memory": ("📚 من اللي اتعلمته:", "📚 From what I've learned:"),
            "web": ("🌐 دوّرت على الويب ولقيت:", "🌐 I searched the web and found:"),
            "url": ("🔗 من الصفحة اللي بعتها:", "🔗 From the page you sent:")}[how][0 if ar else 1]
    src = "\n".join(f"- [{s['title']}]({s['url']})" for s in sources)
    tail = ("\n\n*المصدر:*\n" if ar else "\n\n*Source:*\n") + src
    if how == "web":
        tail += "\n\n" + ("✅ حفظت المعلومة دي في ذاكرتي وهتعلمها في التدريب الجاي." if ar else "✅ Saved to my memory — I'll also train on it next time.")
    return f"{head}\n\n{text}{tail}"


def answer(message, home=web_learn.HERE, learn=True):
    msg = (message or "").strip()
    ar = is_ar(msg) if msg else True
    if not msg:
        return dict(mode="empty", answer="اكتب سؤالك 🙂" if ar else "Type your question 🙂", sources=[])

    for rx, a_ar, a_en in SMALL_TALK:
        if rx.search(msg) and len(msg) < 60:
            return dict(mode="smalltalk", answer=a_ar if ar else a_en, sources=[])

    q = terms(msg)

    url = URL.search(msg)
    if url:
        doc = web_learn.fetch_url(url.group(0).rstrip(").,،"))
        rest = terms(URL.sub("", msg)) or terms(doc["title"])
        if learn:
            web_learn.remember(doc, home)
        return dict(mode="url", answer=fmt(extract_answer(doc, rest, 6), [doc], ar, "url"), sources=[doc["url"]])

    # 1) what it already knows
    mem = sorted(((doc_relevance(d, q), d) for d in memory_docs(home)), key=lambda x: -x[0])
    if mem and mem[0][0] >= 0.6:
        d = mem[0][1]
        return dict(mode="memory", answer=fmt(extract_answer(d, q), [d], ar, "memory"), sources=[d["url"]])

    # 2) search the web: question language first, then the other language
    sq = search_query(msg)
    for lang in (["ar", "en"] if ar else ["en", "ar"]):
        docs = web_learn.fetch_wiki(sq, lang, 3)
        ranked = sorted(docs, key=lambda d: -doc_relevance(d, q))
        if ranked and doc_relevance(ranked[0], q) > 0:
            best = ranked[0]
            if learn:
                web_learn.remember(best, home)
            note = "" if lang == ("ar" if ar else "en") else ("(لقيت المصدر بالإنجليزي)\n\n" if ar else "(Found in Arabic)\n\n")
            return dict(mode="web", answer=fmt(note + extract_answer(best, q), [best], ar, "web"), sources=[best["url"]])

    return dict(mode="none", sources=[], answer=(
        "🤔 معرفش الإجابة دي ومالقتش مصدر واضح على الويب. جرّب تكتب اسم الموضوع بشكل أوضح (مثلاً: «خوارزمية دايكسترا»)."
        if ar else "🤔 I don't know that and couldn't find a clear source on the web. Try naming the topic more precisely."))


if __name__ == "__main__":
    import sys, json
    print(json.dumps(answer(" ".join(sys.argv[1:]), learn=False), ensure_ascii=False, indent=2))
