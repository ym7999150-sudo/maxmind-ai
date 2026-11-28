"""MaxCoder chat mode: understands Arabic (incl. Egyptian) and English, and learns from you.

Order of understanding for every message:
  1. Feedback on the last answer: "غلط" (wrong -> next candidate, remembered as wrong), "صح" (right -> remembered),
     "الصح هو ..." (you correct it -> remembered as your fact), "كمّل / قولي أكتر" (more from the same source).
  2. Teaching: "اتعلم إن ..." / "افتكر إن ..." -> stored as a fact you taught it.
  3. Small talk (greetings, who are you, thanks, ok, bye).
  4. Tools: arithmetic ("كام 15 ضرب 4"), time/date, code requests (-> Coder mode).
  5. Knowledge: facts you taught it > answers you confirmed > what it learned > Wikipedia search (Arabic/English).
     Web answers are extracted from the article (never invented), cite the source, and are remembered.

Feedback and taught facts are stored in trainer/data/feedback.json, so it keeps them after restarts.
"""
import ast, glob, json, math, operator, os, re, time
from concurrent.futures import ThreadPoolExecutor

import web_learn

AR = re.compile(r"[؀-ۿ]")
DIACRITICS = re.compile(r"[ً-ْٰـ]")
URL = re.compile(r"https?://\S+")
AR_DIGITS = str.maketrans("٠١٢٣٤٥٦٧٨٩٫", "0123456789.")

STOP = set("""
ما ماذا هو هي هم من مين ايه إيه اية ايش وش كيف ازاي إزاي ليه لماذا لما متى امتى فين اين أين هل كم قد ايش عن في على الى إلى
من مع و او أو ثم ان أن إن كان كانت يكون هذا هذه ذلك تلك اللي الذي التي الذين يعني بس كده كدا جدا عايز عاوز اعرف أعرف
عرف عرفني قولي قل اشرح اشرحلي وضح وضحلي معلومات معلومه معلومة عن تعريف معنى مفهوم يا ممكن لو سمحت انا انت إنت
عاوزه عايزه حابب نفسي اسأل سؤال فكرة فكره حاجة حاجه بقى طب طيب ده دي دا دول ايوه لا مش
what who whom whose which when where why how is are was were do does did the a an of to in on for about and or
tell me explain define definition meaning please can you could i know give info information
""".split())

SMALL_TALK = [
    (re.compile(r"^(يا )?(ال)?سلام\b|^(يا )?(هلا|هلو|هلاو|اهلا|أهلا|اهلين|أهلين|مرحب|مرحبا|هاي|هالو|هللو|سلامو)\b|^صباح\b|^مساء\b|^نهارك\b|^hi\b|^hii|^hello|^hey|^yo\b|^good (morning|evening)", re.I),
     "وعليكم السلام! أنا **MaxCoder**، الذكاء الاصطناعي بتاع MAXMIND. اسألني عن أي حاجة: لو أعرفها هقولهالك، ولو معرفهاش هدوّر على الويب وأجيبلك الإجابة بمصدرها.",
     "Hi! I'm **MaxCoder**, MAXMIND's own AI. Ask me anything: if I know it I'll answer, otherwise I'll search the web and bring you the answer with its source."),
    (re.compile(r"(انت|إنت|أنت) (مين|مين انت|ايه)|مين (انت|إنت|أنت)|من (انت|أنت)|اسمك|who are you|your name|what are you", re.I),
     "أنا **MaxCoder** ، نموذج الذكاء الاصطناعي الخاص بـ MAXMIND. عندي طورين: **طور الكودر** بيكمّل الكود، و**طور الشات** اللي بتكلمه دلوقتي: بجاوب من اللي اتعلمته، ولو معرفش بدوّر في ويكيبيديا وبتعلم الإجابة. ولو غلطت قولي «غلط» وصحّحلي، وأنا هتعلم.",
     "I'm **MaxCoder** , MAXMIND's own AI model. **Coder** mode continues code; **Chat** mode (this one) answers from what I've learned and searches Wikipedia when I don't know. If I'm wrong, say \"wrong\" and correct me — I'll learn."),
    (re.compile(r"ازيك|إزيك|عامل ايه|عامل إيه|كيف حالك|كيفك|اخبارك|أخبارك|how are you", re.I),
     "الحمد لله تمام! جاهز لأي سؤال.", "I'm doing great, thanks! Ready for your questions."),
    (re.compile(r"^(شكرا|شكراً|متشكر|تسلم|ميرسي|thanks|thank you|thx)", re.I),
     "العفو! لو عندك سؤال تاني أنا موجود.", "You're welcome! Ask me anything else."),
    (re.compile(r"^(تمام|تمم|اوك|أوك|اوكي|ماشي|طيب|حلو|جميل|ok|okay|cool|nice)\W*$", re.I),
     "تمام! عايز تسأل عن إيه؟", "Great! What would you like to know?"),
    (re.compile(r"^(باي|سلام عليكم ورحمة|مع السلامة|bye|goodbye)\b", re.I),
     "مع السلامة! ", "Goodbye! "),
    (re.compile(r"(بتعرف|تقدر|ممكن) (تعمل|تساعد|تساعدني).*(ايه|إيه)|what can you do|help me|^مساعده$|^مساعدة$|^help$", re.I),
     "أقدر أعمل كذا حاجة \n- أجاوب على أسئلتك من اللي اتعلمته، أو أدوّر في ويكيبيديا بالعربي والإنجليزي.\n- لو غلطت قولي **«غلط»** وأجيب احتمال تاني، أو **«الصح هو …»** وأتعلم منك.\n- لو صح قولي **«صح»** وأفتكر.\n- **«كمّل»** أو **«قولي أكتر»** لتفاصيل زيادة.\n- **«اتعلم إن …»** تعلّمني معلومة.\n- أحسب: «كام 25 ضرب 4».\n- الساعة والتاريخ.",
     "Here's what I can do \n- Answer from what I've learned, or search Wikipedia (Arabic/English).\n- Say **\"wrong\"** and I'll try another result, or **\"the answer is …\"** to teach me.\n- Say **\"right\"** and I'll remember it.\n- **\"more\"** for details.\n- **\"learn that …\"** to teach me a fact.\n- Math: \"what is 25 * 4\".\n- Time and date."),
]

WRONG = re.compile(r"^(لا+[،,.!]?\s*)?(غلط|خطأ|خطا|مش صح|مش صحيح|مش مظبوط|مش ده|مش دا|مش هو|مش قصدي|مش ده قصدي|مش دي|wrong|incorrect|not (that|it|this)|that'?s wrong|no,? that'?s not)\b", re.I)
CORRECTION = re.compile(r"^(لا+[،,.!]?\s*)?(الصح|الصحيح|الاجابه الصح|الاجابة الصح|الإجابة الصح|الإجابة الصحيحة|الاجابة الصحيحة|الاجابه الصحيحه|the (correct |right )?answer is|actually)\s*(هو|هي|انه|إنه|إن|ان|:|is)?\s*(?P<fact>.{3,})$", re.I)
RIGHT = re.compile(r"^(صح|صحيح|مظبوط|بالظبط|اه صح|آه صح|أيوه|ايوه|ايوا|ايوة|تمام كده|كده صح|برافو|correct|right|exactly|yes,? (that'?s )?(right|correct))\W*$", re.I)
MORE = re.compile(r"^(قولي|قول|احكيلي|عايز)?\s*(اكتر|أكتر|أكثر|اكثر|كمل|كمّل|زود|زوّد|تفاصيل|تفاصيل اكتر|وضح اكتر|اشرح اكتر|more|tell me more|continue|go on|details)\b", re.I)
TEACH = re.compile(r"^(اتعلم|تعلم|افتكر|احفظ|خلي في بالك|خليك فاكر|remember|learn)\s*(ان|أن|إن|انه|إنه|that)?\s*(?P<fact>.{3,})$", re.I)
TIME_Q = re.compile(r"(الساعه|الساعة)\s*(كام|كم)|الوقت\s*(كام|كم|ايه)|what time", re.I)
DATE_Q = re.compile(r"(النهارده|النهاردة|اليوم|انهارده)\s*(ايه|إيه|كام|يوم)|تاريخ\s*(النهارده|النهاردة|اليوم)|what('?s| is) the date|today'?s date|what day", re.I)
CODE_Q = re.compile(r"(اكتب|اكتبلي|اعمل|اعملي|اعملّي|برمج|برمجلي|سوي|سويلي)\s*(لي|لى)?\s*(كود|برنامج|لعبه|لعبة|سكريبت|موقع|تطبيق|دالة|داله|فانكشن)|write (me )?(a |some )?(code|program|function|script|game|app)", re.I)
MATH_WORDS = [(r"\bزائد\b|\bزايد\b|\bplus\b", "+"), (r"\bناقص\b|\bminus\b", "-"), (r"\bضرب\b|\bفي\b(?=\s*[\d(])|×|\btimes\b", "*"),
              (r"\bعلى\b(?=\s*[\d(])|\bقسمة\b|\bقسمه\b|÷|\bdivided by\b", "/"), (r"\bاس\b|\bأس\b|\bpower\b", "**"), (r"\^", "**")]

SESSIONS = {}


# ------------------------------------------------------------------ text helpers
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
        elif w.startswith(("وال", "بال")) and len(w) > 5:
            w = w[3:]
        elif w.startswith("لل") and len(w) > 5:
            w = w[2:]
        out.append(w)
    return out


def qkey(q):
    return " ".join(sorted(set(q)))


def search_query(question):
    words = [w for w in re.findall(r"\w+", question) if norm(w) not in STOP]
    return " ".join(words) or question


def sentences(text):
    parts = re.split(r"(?<=[.!?؟])\s+|\n+", text)
    return [p.strip() for p in parts if 25 <= len(p.strip()) <= 600 and not p.strip().startswith(("=", "#"))
            and not p.strip().endswith((":", "："))]


def score(sentence, q):
    st = set(terms(sentence))
    hit = sum(1 for w in q if w in st or any(s.startswith(w) or w.startswith(s) for s in st if len(s) > 3 and len(w) > 3))
    return hit / math.sqrt(len(st) + 4)


def pick_sentences(doc, q, n=4, max_chars=700, skip=()):
    """Return (text, indices): article definition + most relevant sentences, in order, kept short."""
    sents = sentences(doc["text"])
    if not sents:
        return "", []
    first = next((i for i in range(len(sents)) if i not in skip), None)
    if first is None:
        return "", []
    rest = sorted(((score(s, q), i) for i, s in enumerate(sents) if i != first and i not in skip), reverse=True)
    picked, total = [first], len(sents[first])
    for sc, i in rest[: n * 3]:
        if sc <= 0 or len(picked) >= n or total + len(sents[i]) > max_chars:
            continue
        picked.append(i)
        total += len(sents[i])
    picked.sort()
    text = " ".join(sents[i] for i in picked)
    if len(text) > max_chars + 200:
        text = text[:max_chars].rsplit(" ", 1)[0] + "…"
    return text, picked


def next_sentences(doc, shown, n=4, max_chars=700):
    """Continue the article after what was already shown."""
    sents = sentences(doc["text"])
    start = max(shown) + 1 if shown else 0
    out, total = [], 0
    for i in range(start, len(sents)):
        if total + len(sents[i]) > max_chars and out:
            break
        out.append(i)
        total += len(sents[i])
        if len(out) >= n:
            break
    return " ".join(sents[i] for i in out), out


def doc_relevance(doc, q):
    if not q:
        return 0
    title = set(terms(doc["title"]))
    head = set(terms(doc["text"][:3000]))
    return 0.6 * sum(1 for w in q if w in title) / len(q) + 0.4 * sum(1 for w in q if w in head) / len(q)


# ------------------------------------------------------------------ persistent memory
def _fb_path(home):
    return os.path.join(home, "data", "feedback.json")


def load_feedback(home):
    try:
        return json.load(open(_fb_path(home), encoding="utf-8"))
    except Exception:
        return {"facts": [], "good": {}, "bad": {}}


def save_feedback(home, fb):
    os.makedirs(os.path.dirname(_fb_path(home)), exist_ok=True)
    tmp = _fb_path(home) + ".tmp"
    json.dump(fb, open(tmp, "w", encoding="utf-8"), ensure_ascii=False, indent=1)
    os.replace(tmp, _fb_path(home))


def memory_docs(home):
    docs = []
    for p in glob.glob(os.path.join(web_learn.web_dir(home), "*.txt")):
        with open(p, encoding="utf-8") as f:
            title = f.readline().lstrip("# ").strip()
            url = f.readline().replace("# source:", "").strip()
            docs.append(dict(title=title, url=url, text=f.read(), lang=os.path.basename(p)[:2]))
    return docs


def find_fact(fb, q):
    """A fact the user taught that matches the question (most terms of its subject appear in the question)."""
    best, best_sc = None, 0
    for f in fb["facts"]:
        subj = f.get("q") or []
        if not subj:
            continue
        sc = sum(1 for w in subj if w in q) / len(subj)
        if sc > best_sc:
            best, best_sc = f, sc
    return best if best_sc >= 0.7 else None


# ------------------------------------------------------------------ tools
def try_math(msg):
    t = msg.translate(AR_DIGITS)
    t = re.sub(r"^(كام|كم|احسب|احسبلي|ايه|إيه|ما|what is|what's|calculate|compute)\s*(ناتج|حاصل)?\s*", "", t.strip(), flags=re.I)
    for rx, op in MATH_WORDS:
        t = re.sub(rx, op, t, flags=re.I)
    t = re.sub(r"(يساوي|يساوى|بكام|=|\?|؟)\s*$", "", t.strip()).replace(",", "")
    if not re.fullmatch(r"[\d\.\s\+\-\*/\(\)%]+", t) or not re.search(r"\d\s*(\*\*|[\+\-\*/%])\s*[\d(]", t):
        return None
    ops = {ast.Add: operator.add, ast.Sub: operator.sub, ast.Mult: operator.mul, ast.Div: operator.truediv,
           ast.Pow: operator.pow, ast.Mod: operator.mod, ast.USub: operator.neg, ast.UAdd: operator.pos}

    def ev(n):
        if isinstance(n, ast.Expression):
            return ev(n.body)
        if isinstance(n, ast.Constant) and isinstance(n.value, (int, float)):
            return n.value
        if isinstance(n, ast.BinOp) and type(n.op) in ops:
            a, b = ev(n.left), ev(n.right)
            if isinstance(n.op, ast.Pow) and (abs(b) > 100 or abs(a) > 1e6):
                raise ValueError("too big")
            return ops[type(n.op)](a, b)
        if isinstance(n, ast.UnaryOp) and type(n.op) in ops:
            return ops[type(n.op)](ev(n.operand))
        raise ValueError("unsupported")
    try:
        v = ev(ast.parse(t, mode="eval"))
    except ZeroDivisionError:
        return t.strip(), "∞ (القسمة على صفر مش معرّفة)"
    except Exception:
        return None
    if isinstance(v, float) and v.is_integer():
        v = int(v)
    return t.strip(), (f"{v:,.6g}" if isinstance(v, float) else f"{v:,}")


AR_DAYS = ["الاثنين", "الثلاثاء", "الأربعاء", "الخميس", "الجمعة", "السبت", "الأحد"]


# ------------------------------------------------------------------ formatting
def fmt(text, sources, ar, how):
    head = {"memory": ("من اللي اتعلمته:", "From what I've learned:"),
            "good": ("من اللي أكدتلي إنه صح:", "From what you confirmed is right:"),
            "web": ("دوّرت على الويب ولقيت:", "I searched the web and found:"),
            "url": ("من الصفحة اللي بعتها:", "From the page you sent:"),
            "retry": ("تمام، جرّبت احتمال تاني:", "OK, here's another possibility:"),
            "more": ("تكملة من نفس المصدر:", "More from the same source:")}[how][0 if ar else 1]
    src = "\n".join(f"- [{s['title']}]({s['url']})" for s in sources)
    tail = ("\n\n*المصدر:*\n" if ar else "\n\n*Source:*\n") + src
    if how in ("web", "retry"):
        tail += "\n\n" + ("حفظت المعلومة دي في ذاكرتي." if ar else "Saved to my memory.")
    tail += "\n\n" + ("_لو غلط قولي «غلط»، ولو صح قولي «صح»، ولتفاصيل أكتر قولي «كمّل»._" if ar
                      else "_Say \"wrong\" if it's wrong, \"right\" if it's right, or \"more\" for details._")
    return f"{head}\n\n{text}{tail}"


# ------------------------------------------------------------------ the agent team
# Each answer is produced by a small team; every agent records what it did so the user can see the "thinking".
AGENTS = {
    "router": ("الموجّه", "Router"), "memory": ("الذاكرة", "Memory"), "research": ("الباحث", "Researcher"),
    "verify": ("المدقّق", "Verifier"), "writer": ("الكاتب", "Writer"), "calc": ("الحاسب", "Calculator"),
    "coder": ("الكودر", "Coder"), "learner": ("المتعلّم", "Learner"),
}
_CTX = {"trace": [], "ar": True}


def step(agent, t_ar, t_en):
    _CTX["trace"].append((agent, t_ar, t_en))


def _reply(mode, text, sources=()):
    ar = _CTX["ar"]
    steps = [dict(key=a, agent=AGENTS[a][0 if ar else 1], text=(t_ar if ar else t_en)) for a, t_ar, t_en in _CTX["trace"]]
    names = list(dict.fromkeys(AGENTS[a][0 if ar else 1] for a, _, _ in _CTX["trace"]))
    thinking = ((("فريق MaxCoder: " if ar else "MaxCoder team: ") + (" ← " if ar else " → ").join(names)) if names else "")
    return dict(mode=mode, answer=text, sources=list(sources), steps=steps, thinking=thinking)


# ------------------------------------------------------------------ main entry
def answer(message, home=web_learn.HERE, learn=True, session="default", coder=None):
    """coder: optional callable(prompt) -> completion text, provided by the service when a Coder model is trained."""
    msg = (message or "").strip()
    ar = is_ar(msg) if msg else True
    st = SESSIONS.setdefault(session, {})
    if st.get("ar") is not None and msg and not AR.search(msg) and not re.search(r"[a-zA-Z]", msg):
        ar = st["ar"]
    _CTX.update(trace=[], ar=ar)
    if not msg:
        return _reply("empty", "اكتب سؤالك " if ar else "Type your question ")

    # 1) feedback on the last answer --------------------------------------------------
    m = CORRECTION.match(msg)
    if m and st.get("q"):
        step("router", "ده تصحيح لإجابتي اللي فاتت.", "This is a correction of my last answer.")
        step("learner", "حفظت الإجابة الصح اللي قلتها، وعلّمت المصدر القديم إنه غلط.", "Stored your answer as a fact and marked the old source as wrong.")
        fb = load_feedback(home)
        fact = m.group("fact").strip()
        fb["facts"].append(dict(q=st["q"], question=st.get("question"), text=fact, at=int(time.time())))
        if st.get("doc"):
            fb["bad"].setdefault(qkey(st["q"]), [])
            if st["doc"]["url"] not in fb["bad"][qkey(st["q"])]:
                fb["bad"][qkey(st["q"])].append(st["doc"]["url"])
        fb["good"].pop(qkey(st["q"]), None)
        save_feedback(home, fb)
        return _reply("learned", (f"شكراً على التصحيح! اتعلمت إن إجابة «{st.get('question')}» هي:\n\n> {fact}\n\nالمرة الجاية هجاوب كده."
                                  if ar else f"Thanks for correcting me! I learned that the answer to \"{st.get('question')}\" is:\n\n> {fact}\n\nI'll answer that next time."))

    if WRONG.match(msg):
        step("router", "قلت إن إجابتي غلط.", "You said my answer was wrong.")
        if not st.get("q"):
            return _reply("clarify", "غلط في إيه؟ اسألني سؤال الأول " if ar else "Wrong about what? Ask me something first ")
        fb = load_feedback(home)
        k = qkey(st["q"])
        if st.get("doc"):
            fb["bad"].setdefault(k, [])
            if st["doc"]["url"] not in fb["bad"][k]:
                fb["bad"][k].append(st["doc"]["url"])
            if fb["good"].get(k) == st["doc"]["url"]:
                fb["good"].pop(k)
        if st.get("fact"):
            fb["facts"] = [f for f in fb["facts"] if f is not st["fact"] and f.get("text") != st["fact"].get("text")]
        save_feedback(home, fb)
        step("learner", "علّمت المصدر ده إنه غلط للسؤال ده عشان مارجعلوش.", "Marked that source as wrong for this question.")
        bad = set(fb["bad"].get(k, []))
        for d in st.get("candidates", []):
            if d["url"] not in bad:
                text, idx = pick_sentences(d, st["q"])
                if text:
                    step("verify", f"جرّبت الاحتمال اللي بعده: «{d['title']}».", f"Tried the next candidate: \"{d['title']}\".")
                    st.update(doc=d, shown=idx, fact=None)
                    if learn:
                        web_learn.remember(d, home)
                    return _reply("retry", ("آسف! " if ar else "Sorry! ") + fmt(text, [d], ar, "retry"), [d["url"]])
        st.update(doc=None, fact=None)
        return _reply("ask_correction", (
            "آسف، ده كان آخر احتمال عندي. قولي الإجابة الصح بالشكل ده:\n\n**الصح هو …**\n\nوأنا هتعلمها وأفتكرها."
            if ar else "Sorry, that was my last guess. Tell me the right answer like this:\n\n**The answer is …**\n\nand I'll remember it."))

    if RIGHT.match(msg) and st.get("q") and (st.get("doc") or st.get("fact")):
        step("router", "أكدت إن إجابتي صح.", "You confirmed my answer.")
        step("learner", "ربطت السؤال ده بالمصدر الصح.", "Linked this question to the confirmed source.")
        fb = load_feedback(home)
        if st.get("doc"):
            fb["good"][qkey(st["q"])] = st["doc"]["url"]
        save_feedback(home, fb)
        return _reply("confirmed", "تمام! حفظت إن دي الإجابة الصح، وهجاوب بيها على طول المرة الجاية." if ar
                      else "Great! I saved that as the right answer and will use it next time.")

    if MORE.match(msg) and st.get("doc"):
        step("router", "عايز تفاصيل أكتر عن نفس الموضوع.", "You want more on the same topic.")
        step("writer", f"كمّلت من «{st['doc']['title']}».", f"Continued from \"{st['doc']['title']}\".")
        text, idx = next_sentences(st["doc"], st.get("shown", []))
        if not text:
            return _reply("more", "ده كل اللي في المصدر ده تحب تسأل عن حاجة تانية؟" if ar else "That's all from this source Anything else?")
        st["shown"] = st.get("shown", []) + idx
        return _reply("more", fmt(text, [st["doc"]], ar, "more"), [st["doc"]["url"]])

    m = TEACH.match(msg)
    if m:
        fact = m.group("fact").strip()
        parts = re.split(r"\s+(هو|هي|هم|يعني|معناه|is|are|means|=)\s+", fact, maxsplit=1)
        subject = terms(parts[0]) if len(parts) > 1 else terms(fact)
        if subject:
            step("router", "بتعلّمني معلومة جديدة.", "You are teaching me a new fact.")
            step("learner", "حفظت المعلومة في ذاكرتي الدائمة.", "Saved it to my permanent memory.")
            fb = load_feedback(home)
            fb["facts"].append(dict(q=subject, question=parts[0] if len(parts) > 1 else fact, text=fact, at=int(time.time())))
            save_feedback(home, fb)
            return _reply("learned", f"اتعلمت! هفتكر إن: {fact}" if ar else f"Learned! I'll remember: {fact}")

    # 2) small talk ---------------------------------------------------------------------
    for rx, a_ar, a_en in SMALL_TALK:
        if rx.search(msg) and len(msg) < 60:
            step("router", "ده كلام عادي (تحية/دردشة)، مش سؤال محتاج بحث.", "Small talk, no research needed.")
            return _reply("smalltalk", a_ar if ar else a_en)

    # 3) tools --------------------------------------------------------------------------
    math_res = try_math(msg)
    if math_res:
        expr, val = math_res
        step("router", "ده سؤال حسابي.", "This is arithmetic.")
        step("calc", f"حسبت {expr}.", f"Computed {expr}.")
        return _reply("math", f"{expr} = **{val}**")
    if TIME_Q.search(msg):
        step("router", "بتسأل عن الوقت.", "You asked for the time.")
        return _reply("time", f"الساعة دلوقتي {time.strftime('%I:%M %p')}" if ar else f"It's {time.strftime('%I:%M %p')}")
    if DATE_Q.search(msg):
        step("router", "بتسأل عن التاريخ.", "You asked for the date.")
        lt = time.localtime()
        return _reply("date", f"النهارده {AR_DAYS[lt.tm_wday]} {time.strftime('%d/%m/%Y')}" if ar
                      else f"Today is {time.strftime('%A, %d %B %Y')}")
    code_part = re.search(r"```[a-zA-Z]*\n([\s\S]+?)(```|$)", msg)
    looks_code = code_part or re.search(r"^\s*(def |class |import |from |for |while |function |const |let )", msg, re.M)
    if CODE_Q.search(msg) or looks_code:
        step("router", "ده طلب برمجة، حوّلته للكودر.", "A coding request; routed to the Coder.")
        if looks_code and coder:
            src = (code_part.group(1) if code_part else msg).rstrip() + "\n"
            try:
                out = coder(src)
                step("coder", "كمّلت الكود بنموذج MaxCoder المدرّب.", "Completed the code with the trained MaxCoder model.")
                return _reply("code", ("كمّلت الكود ده (النموذج لسه صغير، فراجع النتيجة):" if ar else
                                       "Here is my completion (the model is still small, so review it):") + f"\n\n```python\n{src}{out}\n```")
            except Exception as e:
                step("coder", f"النموذج مش جاهز: {e}", f"Model not ready: {e}")
        return _reply("code", (
            "كتابة الكود شغل **الكودر**: ابعتلي بداية الكود (مثلاً `def fibonacci(n):`) أو حوّل لطور الكودر، وهو يكمّل.\n\n"
            "بصراحة: نماذج الكودر لسه صغيرة (5–20 مليون باراميتر)، فمش هتكتب برنامج كامل شغال. لو عايز شرح فكرة برمجية، اسألني عنها وأنا أدوّرلك."
            if ar else
            "Code is the **Coder**'s job: send me the start of the code (e.g. `def fibonacci(n):`) or switch to Coder mode.\n\n"
            "Honestly, the Coder models are small (5–20M parameters), so they won't write a full working program. Ask me about a programming concept and I'll look it up."))

    # 4) knowledge ----------------------------------------------------------------------
    q = terms(msg)
    if not q:
        step("router", "مش لاقي كلمات مفهومة أدوّر بيها.", "No meaningful words to search for.")
        return _reply("clarify", "مش فاهم قصدك. اكتب سؤالك كامل، مثلاً: «مين هو ابن سينا؟» أو «ايه هي لغة بايثون؟»"
                      if ar else 'I didn\'t get that. Ask a full question, e.g. "Who was Ibn Sina?"')
    step("router", f"ده سؤال معرفة. الكلمات المهمة: {'، '.join(q[:6])}.", f"A knowledge question. Key words: {', '.join(q[:6])}.")
    single = len(re.findall(r"\w+", msg)) == 1
    fb = load_feedback(home)
    k = qkey(q)
    bad = set(fb["bad"].get(k, []))
    st.update(q=q, question=msg, ar=ar, doc=None, fact=None, candidates=[], shown=[])

    fact = find_fact(fb, q)
    if fact:
        st["fact"] = fact
        step("memory", "لقيت معلومة انت علمتهالي قبل كده.", "Found a fact you taught me.")
        return _reply("taught", ("انت علمتني إن:\n\n> " if ar else "You taught me:\n\n> ") + fact["text"]
                      + ("\n\n_لو اتغيرت المعلومة قولي «الصح هو …»._" if ar else "\n\n_If it changed, say \"the answer is …\"._"))

    url = URL.search(msg)
    if url:
        step("research", "فتحت الرابط اللي بعته وقريت الصفحة.", "Opened and read the link you sent.")
        doc = web_learn.fetch_url(url.group(0).rstrip(").,،"))
        rest = terms(URL.sub("", msg)) or terms(doc["title"])
        text, idx = pick_sentences(doc, rest, 6)
        st.update(doc=doc, shown=idx, candidates=[doc])
        if learn:
            web_learn.remember(doc, home)
        step("writer", "لخّصت أهم الجمل من الصفحة.", "Summarised the key sentences.")
        return _reply("url", fmt(text, [doc], ar, "url"), [doc["url"]])

    mem = memory_docs(home)
    good_url = fb["good"].get(k)
    if good_url:
        d = next((d for d in mem if d["url"] == good_url), None)
        if d:
            step("memory", "السؤال ده أكدتلي إجابته قبل كده.", "You confirmed this answer before.")
            text, idx = pick_sentences(d, q)
            st.update(doc=d, shown=idx, candidates=[d])
            return _reply("good", fmt(text, [d], ar, "good"), [d["url"]])

    ranked_mem = sorted(((doc_relevance(d, q), d) for d in mem if d["url"] not in bad and sentences(d["text"])), key=lambda x: -x[0])
    if ranked_mem and ranked_mem[0][0] >= 0.6:
        d = ranked_mem[0][1]
        step("memory", f"لقيت الموضوع في اللي اتعلمته: «{d['title']}».", f"Found it in what I learned: \"{d['title']}\".")
        text, idx = pick_sentences(d, q)
        st.update(doc=d, shown=idx, candidates=[x for s, x in ranked_mem[:3] if s >= 0.4])
        step("writer", "اخترت التعريف وأهم الجمل المرتبطة بسؤالك.", "Picked the definition and the most relevant sentences.")
        return _reply("memory", fmt(text, [d], ar, "memory"), [d["url"]])
    step("memory", "مش لاقي الإجابة في ذاكرتي.", "Not in my memory.")

    # Researcher: search Arabic and English Wikipedia at the same time
    sq = search_query(msg)
    step("research", f"بدوّر في ويكيبيديا العربي والإنجليزي في نفس الوقت عن «{sq}».", f"Searching Arabic and English Wikipedia in parallel for \"{sq}\".")
    found = {}
    with ThreadPoolExecutor(max_workers=2) as ex:
        futs = {ex.submit(web_learn.fetch_wiki, sq, lang, 4): lang for lang in ("ar", "en")}
        for f in futs:
            try:
                found[futs[f]] = f.result()
            except Exception:
                found[futs[f]] = []
    first, second = ("ar", "en") if ar else ("en", "ar")
    docs = [d for lang in (first, second) for d in found.get(lang, []) if d["url"] not in bad and sentences(d["text"])]
    step("research", f"لقيت {len(found.get('ar', []))} مقال عربي و{len(found.get('en', []))} إنجليزي.",
         f"Found {len(found.get('ar', []))} Arabic and {len(found.get('en', []))} English articles.")

    # Verifier: rank by relevance, prefer the question's language when close
    scored = sorted(((doc_relevance(d, q) + (0.1 if d["lang"] == first else 0), d) for d in docs), key=lambda x: -x[0])
    if scored and scored[0][0] > 0.1:
        conf, best = scored[0]
        level = ("عالية" if conf >= 0.6 else "متوسطة" if conf >= 0.35 else "ضعيفة") if ar else ("high" if conf >= 0.6 else "medium" if conf >= 0.35 else "low")
        step("verify", f"قارنت المصادر واخترت «{best['title']}» (ثقة {level}).", f"Compared sources and chose \"{best['title']}\" ({level} confidence).")
        text, idx = pick_sentences(best, q)
        ranked = [d for s, d in scored]
        st.update(doc=best, shown=idx, candidates=ranked)
        if learn:
            web_learn.remember(best, home)
            step("learner", "حفظت المقال في ذاكرتي عشان أعرفه المرة الجاية.", "Saved the article to memory for next time.")
        note = "" if best["lang"] == first else ("(لقيت المصدر بالإنجليزي)\n\n" if ar else "(Found in Arabic)\n\n")
        if single:
            note = (f"لو قصدك «{best['title']}»:\n\n" if ar else f'If you mean "{best["title"]}":\n\n') + note
        if conf < 0.35:
            note = ("مش متأكد أوي إن ده اللي تقصده، بس ده أقرب حاجة لقيتها:\n\n" if ar else "I'm not fully sure this is what you mean, but it's the closest match:\n\n") + note
        others = [d for d in ranked[1:4] if d["url"] != best["url"]]
        if others:
            text += ("\n\n**ممكن تقصد كمان:** " if ar else "\n\n**You might also mean:** ") + "، ".join(f"[{d['title']}]({d['url']})" for d in others)
        step("writer", "صغت الإجابة من التعريف وأهم الجمل، وحطيت المصدر.", "Wrote the answer from the definition and key sentences, with the source.")
        return _reply("web", fmt(note + text, [best], ar, "web"), [best["url"]])

    step("verify", "ولا مصدر مناسب لسؤالك.", "No source matched your question.")
    return _reply("none", (
        "معرفش الإجابة دي ومالقتش مصدر واضح على الويب. جرّب تكتب اسم الموضوع بشكل أوضح، أو علّمني: «اتعلم إن … هو …»."
        if ar else "I don't know that and couldn't find a clear source. Try naming the topic more precisely, or teach me: \"learn that … is …\"."))

if __name__ == "__main__":
    import sys
    print(json.dumps(answer(" ".join(sys.argv[1:]), learn=False), ensure_ascii=False, indent=2))
