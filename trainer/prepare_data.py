"""MaxCoder dataset builder.

Tokenizer: raw UTF-8 bytes (vocab 256). Works for any language (Arabic, English) and any programming language,
and new text learned from the web can be added later without changing the vocabulary.

Sources (all optional, mixed together):
  * Python code   - the Python standard library on this machine (or --code-src)
  * Web knowledge - trainer/data/web/*.txt, written by web_learn.py (Arabic + English articles)

Usage:  python trainer/prepare_data.py [--max-code-chars 12000000] [--web-repeat 3]
Output: trainer/data/corpus/{train.bin,val.bin,info.json}
"""
import argparse, glob, json, os, random, sys, sysconfig
import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
SKIP = {"test", "tests", "site-packages", "idlelib", "__pycache__", "lib2to3", "tkinter", "turtledemo"}
VOCAB = 256


def encode(text):
    return list(text.encode("utf-8", errors="ignore"))


def decode(ids):
    return bytes(i for i in ids if 0 <= i < 256).decode("utf-8", errors="replace")


def code_docs(src, max_chars):
    files = []
    for root, dirs, fs in os.walk(src):
        dirs[:] = [d for d in dirs if d not in SKIP]
        files += [os.path.join(root, f) for f in fs if f.endswith(".py")]
    random.Random(0).shuffle(files)
    out, total = [], 0
    for p in files:
        try:
            t = open(p, encoding="utf-8").read().replace("\t", "    ")
        except Exception:
            continue
        out.append(f"# file: {os.path.relpath(p, src)}\n{t}\n\n")
        total += len(out[-1])
        if total > max_chars:
            break
    return out


def web_docs(web_dir):
    docs = []
    for p in sorted(glob.glob(os.path.join(web_dir, "*.txt"))):
        t = open(p, encoding="utf-8").read().strip()
        if t:
            docs.append(t + "\n\n")
    return docs


def build(home=HERE, code_src=None, max_code_chars=12_000_000, web_repeat=3):
    code = code_docs(code_src or sysconfig.get_paths()["stdlib"], max_code_chars)
    web = web_docs(os.path.join(home, "data", "web"))
    # web text is small compared with code, so it is repeated to get a fair share of the training signal
    docs = code + web * max(1, web_repeat)
    random.Random(1).shuffle(docs)
    ids = np.frombuffer("".join(docs).encode("utf-8", errors="ignore"), dtype=np.uint8).astype(np.uint16)
    n = int(len(ids) * 0.95)
    out = os.path.join(home, "data", "corpus")
    os.makedirs(out, exist_ok=True)
    ids[:n].tofile(os.path.join(out, "train.bin"))
    ids[n:].tofile(os.path.join(out, "val.bin"))
    info = dict(tokenizer="utf8-bytes", vocab=VOCAB, code_files=len(code), web_docs=len(web),
                code_bytes=sum(len(d.encode()) for d in code), web_bytes=sum(len(d.encode()) for d in web),
                train_tokens=int(n), val_tokens=int(len(ids) - n))
    json.dump(info, open(os.path.join(out, "info.json"), "w"), indent=2)
    return info


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--home", default=HERE)
    ap.add_argument("--code-src", default=None)
    ap.add_argument("--max-code-chars", type=int, default=12_000_000)
    ap.add_argument("--web-repeat", type=int, default=3)
    a = ap.parse_args()
    print(json.dumps(build(a.home, a.code_src, a.max_code_chars, a.web_repeat), indent=2))
