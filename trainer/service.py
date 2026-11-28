"""MaxCoder training + inference service (~7M-parameter nanoGPT, UTF-8 byte tokenizer: Arabic + English + code).

Started and supervised by the MAXMIND server (src/services/trainer.js). It listens on 127.0.0.1 only and
every request must carry the X-MaxCoder-Token header that MAXMIND generated for this process.

Light by default: the process runs at below-normal priority and uses only a quarter of the CPU cores
(MAXCODER_THREADS or the "threads" setting). Heavy training is meant to run on GitHub Actions
(.github/workflows/maxcoder-train.yml); this app can then download the result ("pull").

Terminal training (no server):  python trainer/service.py --train [--resume] [max_iters=5000 threads=4 max_minutes=300]

Env: MAXCODER_PORT (5055), MAXCODER_TOKEN (required for the server), MAXCODER_HOME (this folder),
     MAXCODER_THREADS (cores/4), MAXCODER_REPO (GitHub "owner/repo" whose release holds the cloud-trained model)
"""
import json, math, os, re, sys, threading, time, urllib.request
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

import numpy as np
import torch

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
from model import GPT, GPTConfig  # noqa: E402
import prepare_data  # noqa: E402
import web_learn  # noqa: E402
import chat_mode  # noqa: E402

HOME = os.environ.get("MAXCODER_HOME", HERE)
DATA = os.path.join(HOME, "data", "corpus")
CKPT = os.path.join(HOME, "out", "ckpt.pt")
TOKEN = os.environ.get("MAXCODER_TOKEN", "")
PORT = int(os.environ.get("MAXCODER_PORT", "5055"))
REPO = os.environ.get("MAXCODER_REPO", "ym7999150-sudo/maxmind-ai")
RELEASE_TAG = "maxcoder-latest"
DEVICE = "cuda" if torch.cuda.is_available() else "cpu"
CORES = os.cpu_count() or 4
LIGHT_THREADS = max(1, int(os.environ.get("MAXCODER_THREADS") or CORES // 4))
TOKENIZER = "utf8-bytes"
VOCAB = 256

MODEL_ID = "maxcoder-7m"
DEFAULTS = dict(n_layer=6, n_head=5, n_embd=320, block_size=256, dropout=0.1, batch_size=16, max_iters=3000,
                learning_rate=1e-3, min_lr=1e-4, warmup_iters=100, eval_interval=100, eval_iters=10, weight_decay=0.1,
                threads=LIGHT_THREADS, max_minutes=0.0)
LIMITS = dict(n_layer=(1, 24), n_head=(1, 16), n_embd=(16, 1024), block_size=(16, 1024), dropout=(0, 0.9),
              batch_size=(1, 256), max_iters=(1, 1_000_000), learning_rate=(1e-6, 1e-1), min_lr=(0, 1e-1),
              warmup_iters=(0, 100_000), eval_interval=(1, 100_000), eval_iters=(1, 1000), weight_decay=(0, 1),
              threads=(1, CORES), max_minutes=(0, 100_000))

lock = threading.Lock()
S = dict(running=False, stop=False, phase="idle", iter=0, cfg=None, params=0, history=[], log=[], tok_per_s=0,
         last_loss=None, started=None, model=None, busy=None)


def log(msg):
    S["log"] = (S["log"] + [f"[{time.strftime('%H:%M:%S')}] {msg}"])[-200:]


def be_nice():
    """Lower this process's priority so MAXCODER never slows the user's machine down."""
    try:
        if os.name == "nt":
            import ctypes
            ctypes.windll.kernel32.SetPriorityClass(ctypes.windll.kernel32.GetCurrentProcess(), 0x00004000)  # BELOW_NORMAL
        else:
            os.nice(10)
    except Exception:
        pass
    torch.set_num_threads(LIGHT_THREADS)


def corpus_info():
    p = os.path.join(DATA, "info.json")
    return json.load(open(p)) if os.path.exists(p) else None


def prepare_corpus():
    S["phase"] = "preparing_data"
    log("Building the corpus: Python code + web knowledge (Arabic/English)...")
    info = prepare_data.build(HOME)
    log(f"Corpus ready: {info['code_files']} code files, {info['web_docs']} web documents, "
        f"{info['train_tokens'] + info['val_tokens']:,} bytes")
    return info


def get_batch(split, cfg):
    d = np.memmap(os.path.join(DATA, f"{split}.bin"), dtype=np.uint16, mode="r")
    ix = torch.randint(len(d) - cfg["block_size"] - 1, (cfg["batch_size"],))
    x = torch.stack([torch.from_numpy(d[i:i + cfg["block_size"]].astype(np.int64)) for i in ix])
    y = torch.stack([torch.from_numpy(d[i + 1:i + 1 + cfg["block_size"]].astype(np.int64)) for i in ix])
    return x.to(DEVICE), y.to(DEVICE)


def build(cfg):
    return GPT(GPTConfig(n_layer=cfg["n_layer"], n_head=cfg["n_head"], n_embd=cfg["n_embd"], block_size=cfg["block_size"],
                         vocab_size=VOCAB, dropout=cfg["dropout"], bias=False)).to(DEVICE)


@torch.no_grad()
def evaluate(model, cfg):
    model.eval()
    out = {s: sum(model(*get_batch(s, cfg))[1].item() for _ in range(cfg["eval_iters"])) / cfg["eval_iters"]
           for s in ("train", "val")}
    model.train()
    return out


def lr_at(it, cfg):
    if it < cfg["warmup_iters"]:
        return cfg["learning_rate"] * (it + 1) / cfg["warmup_iters"]
    r = min(1.0, (it - cfg["warmup_iters"]) / max(1, cfg["max_iters"] - cfg["warmup_iters"]))
    return cfg["min_lr"] + 0.5 * (1 + math.cos(math.pi * r)) * (cfg["learning_rate"] - cfg["min_lr"])


def save(model, opt, cfg, it):
    os.makedirs(os.path.dirname(CKPT), exist_ok=True)
    tmp = CKPT + ".tmp"
    torch.save(dict(model=model.state_dict(), optimizer=opt.state_dict(), cfg=cfg, iter=it, history=S["history"],
                    tokenizer=TOKENIZER, corpus=corpus_info(), saved_at=time.time()), tmp)
    os.replace(tmp, CKPT)


def load_ckpt():
    """Load the checkpoint; set aside an incompatible one from the old character-level version."""
    if not os.path.exists(CKPT):
        return None
    ck = torch.load(CKPT, map_location=DEVICE, weights_only=False)
    if ck.get("tokenizer") != TOKENIZER:
        os.replace(CKPT, CKPT.replace("ckpt.pt", "ckpt-legacy-char.pt"))
        log("Old character-level checkpoint moved to out/ckpt-legacy-char.pt (incompatible with the new Arabic+code tokenizer)")
        return None
    return ck


def train_loop(cfg, resume):
    try:
        torch.set_num_threads(int(cfg["threads"]))
        prepare_corpus()
        S["phase"] = "training"
        start_it = 0
        ck = load_ckpt() if resume else None
        if ck:
            keep = {k: cfg[k] for k in ("threads", "max_minutes")}
            cfg = {**DEFAULTS, **ck["cfg"], **keep, "max_iters": max(cfg["max_iters"], ck["iter"] + 1)}
            model = build(cfg)
            model.load_state_dict(ck["model"])
            start_it, S["history"] = ck["iter"], ck.get("history", [])
            opt = model.configure_optimizers(cfg["weight_decay"], cfg["learning_rate"], (0.9, 0.99), DEVICE)
            opt.load_state_dict(ck["optimizer"])
            log(f"Resuming from step {start_it}")
        else:
            if resume:
                log("No compatible checkpoint - starting a new model")
            torch.manual_seed(1337)
            model = build(cfg)
            opt = model.configure_optimizers(cfg["weight_decay"], cfg["learning_rate"], (0.9, 0.99), DEVICE)
            S["history"] = []
        S.update(model=model, cfg=cfg, params=model.get_num_params(), started=time.time())
        log(f"MaxCoder: {S['params'] / 1e6:.2f}M parameters on {DEVICE}, {int(cfg['threads'])} thread(s)")
        deadline = time.time() + cfg["max_minutes"] * 60 if cfg["max_minutes"] else None
        model.train()
        t0 = time.time()
        for it in range(start_it, cfg["max_iters"] + 1):
            S["iter"] = it
            out_of_time = deadline is not None and time.time() > deadline
            if it % cfg["eval_interval"] == 0 or it == cfg["max_iters"] or out_of_time:
                with lock:
                    ev = evaluate(model, cfg)
                    S["history"].append(dict(iter=it, train=ev["train"], val=ev["val"]))
                    save(model, opt, cfg, it)
                log(f"step {it}: train {ev['train']:.4f} | val {ev['val']:.4f}")
            if out_of_time:
                log("Time budget reached")
            if S["stop"] or it == cfg["max_iters"] or out_of_time:
                break
            for g in opt.param_groups:
                g["lr"] = lr_at(it, cfg)
            with lock:
                x, y = get_batch("train", cfg)
                _, loss = model(x, y)
                opt.zero_grad(set_to_none=True)
                loss.backward()
                torch.nn.utils.clip_grad_norm_(model.parameters(), 1.0)
                opt.step()
            dt, t0 = time.time() - t0, time.time()
            S["tok_per_s"] = int(cfg["batch_size"] * cfg["block_size"] / max(dt, 1e-6))
            S["last_loss"] = loss.item()
        with lock:
            save(model, opt, cfg, S["iter"])
        log("Checkpoint saved" + (" (stopped)" if S["stop"] else " - training finished"))
    except Exception as e:
        log(f"ERROR: {e!r}")
    finally:
        torch.set_num_threads(LIGHT_THREADS)
        S.update(running=False, stop=False, phase="idle")


def ensure_model():
    # Reload when the checkpoint changed on disk (terminal training, or a model pulled from GitHub).
    mt = os.path.getmtime(CKPT) if os.path.exists(CKPT) else None
    if not mt:
        if not S["running"]:
            S["model"] = None
        return S["model"]
    if not S["running"] and (S["model"] is None or S.get("ckpt_mtime") != mt):
        S["ckpt_mtime"] = mt
        ck = load_ckpt()
        if ck is None:
            S["model"] = None
            return None
        m = build(ck["cfg"])
        m.load_state_dict(ck["model"])
        m.eval()
        S.update(model=m, cfg={**DEFAULTS, **ck["cfg"]}, params=m.get_num_params(), iter=ck["iter"],
                 history=ck.get("history", []), ckpt_corpus=ck.get("corpus"), ckpt_saved=ck.get("saved_at"))
    return S["model"]


def status():
    try:
        ensure_model()
    except Exception as e:
        log(f"ERROR loading checkpoint: {e!r}")
    docs = web_learn.knowledge(HOME)
    cfg = {**DEFAULTS, **(S["cfg"] or {})}
    return dict(model_id=MODEL_ID, name="MaxCoder", running=S["running"], phase=S["phase"], busy=S["busy"], iter=S["iter"],
                cfg=cfg, defaults=DEFAULTS, params=S["params"], history=S["history"], log=S["log"][-80:],
                tok_per_s=S["tok_per_s"] if S["running"] else 0, last_loss=S["last_loss"], device=DEVICE, cores=CORES,
                light_threads=LIGHT_THREADS, has_ckpt=os.path.exists(CKPT), ready=S["model"] is not None,
                elapsed=(time.time() - S["started"]) if S["started"] and S["running"] else 0, vocab=VOCAB,
                tokenizer=TOKENIZER, block_size=cfg["block_size"], ckpt_corpus=S.get("ckpt_corpus"),
                ckpt_saved=S.get("ckpt_saved"), repo=REPO,
                knowledge=dict(docs=len(docs), ar=sum(d["lang"] == "ar" for d in docs),
                               en=sum(d["lang"] == "en" for d in docs), bytes=sum(d["bytes"] for d in docs),
                               items=docs[-200:]))


def start(body):
    if S["running"]:
        return 409, dict(error="ALREADY_RUNNING", message="Training is already running")
    cfg = dict(DEFAULTS)
    for k, v in (body.get("cfg") or {}).items():
        if k in cfg:
            try:
                v = type(DEFAULTS[k])(float(v))
            except (TypeError, ValueError):
                return 400, dict(error="BAD_CONFIG", message=f"Invalid value for {k}")
            lo, hi = LIMITS[k]
            if not lo <= v <= hi:
                return 400, dict(error="BAD_CONFIG", message=f"{k} must be between {lo} and {hi}")
            cfg[k] = v
    if cfg["n_embd"] % cfg["n_head"]:
        return 400, dict(error="BAD_CONFIG", message="n_embd must be divisible by n_head")
    S.update(running=True, stop=False, log=[], phase="starting")
    threading.Thread(target=train_loop, args=(cfg, bool(body.get("resume"))), daemon=True).start()
    return 200, dict(ok=True)


def generate(body):
    model = ensure_model()
    if model is None:
        return 409, dict(error="NOT_TRAINED", message="MaxCoder has no compatible checkpoint yet - train it or pull it from GitHub")
    prompt = str(body.get("prompt") or "\n")[-4000:].replace("\t", "    ")
    ids = prepare_data.encode(prompt) or [10]
    n = max(1, min(int(body.get("max_new_tokens", 400)), 3000))
    temp = max(0.05, min(float(body.get("temperature", 0.7)), 2.0))
    top_k = int(body.get("top_k", 20)) or None
    x = torch.tensor([ids], dtype=torch.long, device=DEVICE)
    with lock, torch.no_grad():
        was = model.training
        model.eval()
        y = model.generate(x, n, temperature=temp, top_k=top_k)
        if was:
            model.train()
    text = prepare_data.decode(y[0].tolist())
    p = prepare_data.decode(ids)
    return 200, dict(text=text, prompt=p, completion=text[len(p):], prompt_tokens=len(ids), completion_tokens=n)


def learn(body):
    if S["busy"]:
        return 409, dict(error="BUSY", message=f"Already {S['busy']}")
    S["busy"] = "learning"
    try:
        if body.get("url"):
            saved = web_learn.learn_url(str(body["url"])[:2000], HOME)
        elif body.get("query"):
            saved = web_learn.learn_search(str(body["query"])[:200], str(body.get("lang") or "ar"), int(body.get("limit") or 3), HOME)
        elif body.get("sources"):
            saved = web_learn.learn_sources(HOME, int(body.get("limit") or 2), log)
        else:
            return 400, dict(error="BAD_REQUEST", message="query, url or sources required")
        log(f"Learned {len(saved)} document(s) from the web - they are used in the next training run")
        return 200, dict(saved=saved)
    except ValueError as e:
        return 400, dict(error="BAD_REQUEST", message=str(e))
    except Exception as e:
        return 502, dict(error="FETCH_FAILED", message=f"Could not fetch from the web: {e}")
    finally:
        S["busy"] = None


def chat(body):
    """Chat mode: small talk, answers from memory, or web search (Wikipedia) with sources."""
    try:
        r = chat_mode.answer(str(body.get("message") or "")[:2000], HOME, learn=body.get("learn", True) is not False,
                             session=str(body.get("session") or "default")[:40])
        if r["mode"] in ("web", "url"):
            log(f"Chat: learned a new article from the web ({r['sources'][0]})")
        return 200, r
    except ValueError as e:
        return 400, dict(error="BAD_REQUEST", message=str(e))
    except Exception as e:
        return 502, dict(error="WEB_FAILED", message=f"Could not reach the web: {e}")


def forget(body):
    f = str(body.get("file") or "")
    if not re.fullmatch(r"(ar|en)-[0-9a-f]{12}\.txt", f):
        return 400, dict(error="BAD_REQUEST", message="Invalid document")
    p = os.path.join(web_learn.web_dir(HOME), f)
    if os.path.exists(p):
        os.remove(p)
    return 200, dict(ok=True)


def pull(body):
    """Download the model trained on GitHub Actions (release asset) into out/ckpt.pt."""
    if S["running"] or S["busy"]:
        return 409, dict(error="BUSY", message="Stop training first")
    repo = str(body.get("repo") or REPO)
    if not re.fullmatch(r"[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+", repo):
        return 400, dict(error="BAD_REQUEST", message="repo must look like owner/name")
    url = f"https://github.com/{repo}/releases/download/{RELEASE_TAG}/ckpt.pt"
    S["busy"] = "downloading"
    tmp = CKPT + ".download"
    try:
        os.makedirs(os.path.dirname(CKPT), exist_ok=True)
        req = urllib.request.Request(url, headers={"User-Agent": web_learn.UA})
        with urllib.request.urlopen(req, timeout=60) as r, open(tmp, "wb") as f:
            total = 0
            while chunk := r.read(1 << 20):
                total += len(chunk)
                if total > 1_500_000_000:
                    raise ValueError("file too large")
                f.write(chunk)
        ck = torch.load(tmp, map_location="cpu", weights_only=False)
        if ck.get("tokenizer") != TOKENIZER:
            raise ValueError("downloaded file is not a MaxCoder checkpoint")
        os.replace(tmp, CKPT)
        S["model"] = None
        log(f"Pulled the cloud-trained model from {repo} (step {ck['iter']})")
        return 200, dict(ok=True, iter=ck["iter"], bytes=total)
    except urllib.error.HTTPError as e:
        return 404 if e.code == 404 else 502, dict(error="PULL_FAILED", message=(
            "No cloud-trained model yet - run the 'MaxCoder training' workflow on GitHub first" if e.code == 404 else f"GitHub returned {e.code}"))
    except Exception as e:
        return 502, dict(error="PULL_FAILED", message=str(e))
    finally:
        S["busy"] = None
        if os.path.exists(tmp):
            os.remove(tmp)


class H(BaseHTTPRequestHandler):
    def _send(self, code, obj):
        b = json.dumps(obj).encode()
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(b)))
        self.end_headers()
        self.wfile.write(b)

    def _auth(self):
        if not TOKEN or self.headers.get("X-MaxCoder-Token") != TOKEN:
            self._send(401, dict(error="UNAUTHORIZED"))
            return False
        return True

    def do_GET(self):
        if not self._auth():
            return
        if self.path == "/status":
            return self._send(200, status())
        self._send(404, dict(error="NOT_FOUND"))

    def do_POST(self):
        if not self._auth():
            return
        try:
            n = min(int(self.headers.get("Content-Length") or 0), 1_000_000)
            body = json.loads(self.rfile.read(n) or b"{}")
        except Exception:
            return self._send(400, dict(error="BAD_JSON"))
        routes = {"/train/start": start, "/generate": generate, "/chat": chat, "/learn": learn, "/knowledge/forget": forget, "/pull": pull}
        if self.path == "/train/stop":
            S["stop"] = True
            return self._send(200, dict(ok=True))
        if self.path in routes:
            try:
                return self._send(*routes[self.path](body))
            except Exception as e:
                return self._send(500, dict(error="FAILED", message=repr(e)))
        self._send(404, dict(error="NOT_FOUND"))

    def log_message(self, *a):
        pass


def cli_train(argv):
    """Headless training from a terminal / CI: python trainer/service.py --train [--resume] [key=value ...]"""
    body = dict(resume="--resume" in argv, cfg=dict(a.split("=", 1) for a in argv if "=" in a))
    code, res = start(body)
    if code != 200:
        sys.exit(res.get("message"))
    shown = 0
    try:
        while S["running"]:
            time.sleep(1)
            for line in S["log"][shown:]:
                print(line, flush=True)
            shown = len(S["log"])
    except KeyboardInterrupt:
        S["stop"] = True
        while S["running"]:
            time.sleep(0.5)
    for line in S["log"][shown:]:
        print(line, flush=True)
    if any("ERROR" in line for line in S["log"]):
        sys.exit(1)


if __name__ == "__main__":
    if "--train" in sys.argv:
        if "--no-nice" not in sys.argv:
            be_nice()
        cli_train(sys.argv[1:])
        sys.exit(0)
    if not TOKEN:
        sys.exit("MAXCODER_TOKEN is required (MAXMIND sets it when it starts this service)")
    be_nice()
    print(f"MaxCoder service on 127.0.0.1:{PORT} ({DEVICE}, {LIGHT_THREADS} thread(s), low priority)", flush=True)
    ThreadingHTTPServer(("127.0.0.1", PORT), H).serve_forever()
