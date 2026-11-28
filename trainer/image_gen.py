"""Local image generation for MAXMIND with Stable Diffusion (SD-Turbo).

SD-Turbo draws a 512x512 image in 1-4 steps, so it is usable even on a CPU. The model is loaded only when an image
is requested and is released when MAXMIND stops the idle service, so it costs nothing while unused.

Setup (once, ~2.6 GB):  python trainer/image_gen.py --download
Try it:                 python trainer/image_gen.py "a red fox in the snow, digital art" out.png

Model: stabilityai/sd-turbo (Stability AI Community License - free for personal / non-commercial use;
see https://huggingface.co/stabilityai/sd-turbo before commercial use). Prompts work best in English.
"""
import base64, io, os, sys, threading, time

HERE = os.path.dirname(os.path.abspath(__file__))
HOME = os.environ.get("MAXCODER_HOME", HERE)
MODEL_ID = "stabilityai/sd-turbo"
MODEL_DIR = os.environ.get("MAXCODER_SD_DIR") or os.path.join(HOME, "models", "sd-turbo")
FILES = ["model_index.json", "scheduler/*", "tokenizer/*", "text_encoder/config.json", "text_encoder/model.fp16.safetensors",
         "unet/config.json", "unet/diffusion_pytorch_model.fp16.safetensors", "vae/config.json", "vae/diffusion_pytorch_model.fp16.safetensors"]

_lock = threading.Lock()
_pipe = None
_last_used = 0.0
IDLE_UNLOAD_SECONDS = int(os.environ.get("MAXCODER_SD_IDLE_SECONDS", "180"))


def _unloader():
    """Free the model's RAM a few minutes after the last image (SD on CPU needs ~5 GB)."""
    global _pipe
    while True:
        time.sleep(30)
        if _pipe is not None and time.time() - _last_used > IDLE_UNLOAD_SECONDS and _lock.acquire(blocking=False):
            try:
                _pipe = None
                import gc
                gc.collect()
            finally:
                _lock.release()


threading.Thread(target=_unloader, daemon=True).start()


def libs_ok():
    try:
        import diffusers, transformers  # noqa: F401
        return True
    except Exception:
        return False


def downloaded():
    return os.path.exists(os.path.join(MODEL_DIR, "unet", "diffusion_pytorch_model.fp16.safetensors"))


def info():
    return dict(model="Stable Diffusion (SD-Turbo)", libs=libs_ok(), downloaded=downloaded(), loaded=_pipe is not None, dir=MODEL_DIR)


def download():
    from huggingface_hub import snapshot_download
    return snapshot_download(MODEL_ID, local_dir=MODEL_DIR, allow_patterns=FILES)


def _load():
    global _pipe
    if _pipe is None:
        import torch
        from diffusers import AutoPipelineForText2Image
        if not downloaded():
            raise RuntimeError("Stable Diffusion is not downloaded yet - run: python trainer/image_gen.py --download")
        cuda = torch.cuda.is_available()
        pipe = AutoPipelineForText2Image.from_pretrained(MODEL_DIR, variant="fp16", torch_dtype=torch.float16 if cuda else torch.float32)
        pipe = pipe.to("cuda" if cuda else "cpu")
        pipe.set_progress_bar_config(disable=True)
        pipe.enable_attention_slicing()
        _pipe = pipe
    return _pipe


def is_arabic(text):
    import re
    return len(re.findall(r"[؀-ۿ]", text)) > len(text) * 0.3


def generate(prompt, steps=None, size=512, seed=None, threads=None):
    """Return (png_bytes, seconds). steps 1-4 (SD-Turbo needs guidance_scale=0)."""
    import torch
    prompt = (prompt or "").strip()[:500]
    if not prompt:
        raise ValueError("Write what you want to draw")
    import torch as _t
    steps = max(1, min(int(steps or (2 if _t.cuda.is_available() else 1)), 4))
    size = 512 if int(size) not in (256, 384, 512) else int(size)
    with _lock:
        old = torch.get_num_threads()
        if threads:
            torch.set_num_threads(int(threads))
        try:
            pipe = _load()
            g = torch.Generator(device=pipe.device).manual_seed(int(seed)) if seed is not None else None
            t0 = time.time()
            img = pipe(prompt=prompt, num_inference_steps=steps, guidance_scale=0.0, width=size, height=size, generator=g).images[0]
            secs = time.time() - t0
        finally:
            global _last_used
            _last_used = time.time()
            torch.set_num_threads(old)
    buf = io.BytesIO()
    img.save(buf, format="PNG")
    return buf.getvalue(), secs


def generate_b64(prompt, **kw):
    png, secs = generate(prompt, **kw)
    return base64.b64encode(png).decode(), secs


if __name__ == "__main__":
    if "--download" in sys.argv:
        print("downloaded to", download())
        sys.exit(0)
    if len(sys.argv) < 2:
        print(__doc__)
        sys.exit(1)
    png, secs = generate(sys.argv[1], steps=2)
    out = sys.argv[2] if len(sys.argv) > 2 else "maxmind-image.png"
    open(out, "wb").write(png)
    print(f"saved {out} in {secs:.1f}s")
