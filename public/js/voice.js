import { state, PUT, POST, GET, toast, errMsg } from './core.js';
import { t, getLang } from './i18n.js';

/**
 * Speech to text in Arabic or English. Uses the browser's recognizer when it has a working one (Chrome, Edge, Safari).
 * Otherwise (the desktop window, Firefox, or when it fails) it records, turns the sound into 16 kHz WAV here,
 * and the server uses a connected speech model or free offline whisper.cpp (downloaded once, ~70 MB).
 */
export const VOICE_LANGS = ['auto', 'ar-EG', 'en-US'];
export const voiceLang = () => { const v = (state.settings && state.settings.voice.lang) || 'auto'; return v === 'auto' ? (getLang() === 'ar' ? 'ar-EG' : 'en-US') : v; };
export const voiceLabel = () => ({ auto: getLang() === 'ar' ? 'ع' : 'EN', 'ar-EG': 'ع', 'en-US': 'EN' })[(state.settings && state.settings.voice.lang) || 'auto'] || 'ع';
export async function cycleVoiceLang() { const cur = state.settings.voice.lang || 'auto'; const nxt = cur === 'ar-EG' ? 'en-US' : 'ar-EG'; state.settings = await PUT('/settings', { voice: { lang: nxt } }); toast(t('voice.now', { l: nxt === 'ar-EG' ? 'العربية' : 'English' }), 'ok'); return nxt; }

let cur = null;
export const listening = () => !!cur;
export function stopListening() { if (cur) cur.stop(); }
/** onText(text) gets the final transcript; onState(bool) tells when the mic is on. */
export function dictate(onText, onState) {
  if (cur) { cur.stop(); return; }
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition; const done = () => { cur = null; onState(false); };
  if (SR && !(window.chrome && window.chrome.webview) && !dictate.noSR) {
    const r = new SR(); r.lang = voiceLang(); r.interimResults = false; r.continuous = false; let got = false, broken = false;
    r.onresult = (e) => { got = true; onText([...e.results].map((x) => x[0].transcript).join(' ')); };
    r.onerror = (e) => { if (['network', 'not-allowed', 'service-not-allowed', 'language-not-supported'].includes(e.error)) broken = true; else if (e.error !== 'no-speech' && e.error !== 'aborted') toast(t('voice.error') + ': ' + e.error, 'err'); };
    r.onend = () => { done(); if (broken && !got) { dictate.noSR = true; dictate(onText, onState); return; } if (!got) onText(''); }; cur = { stop: () => r.stop() }; onState(true);
    try { r.start(); } catch { cur = null; dictate.noSR = true; dictate(onText, onState); } return;
  }
  if (!navigator.mediaDevices || !window.MediaRecorder) return toast(t('voice.unavailable'), 'err');
  navigator.mediaDevices.getUserMedia({ audio: true }).then((stream) => {
    const chunks = []; const mr = new MediaRecorder(stream); mr.ondataavailable = (e) => chunks.push(e.data); cur = { stop: () => mr.state !== 'inactive' && mr.stop() }; onState(true);
    // stops by itself after 1.6 s of silence
    const ac = new AudioContext(); const an = ac.createAnalyser(); ac.createMediaStreamSource(stream).connect(an); const buf = new Uint8Array(an.fftSize); let quiet = 0, spoke = false, total = 0;
    const tick = setInterval(() => { an.getByteTimeDomainData(buf); const lvl = Math.max(...buf.map((v) => Math.abs(v - 128))); if (lvl > 6) { spoke = true; quiet = 0; } else if (spoke && (quiet += 100) > 1600) cur && cur.stop(); if ((total += 100) >= 60000) cur && cur.stop(); }, 100); // one minute at most per recording
    mr.onstop = async () => { clearInterval(tick); ac.close(); stream.getTracks().forEach((x) => x.stop()); done(); const blob = new Blob(chunks, { type: mr.mimeType });
      if (!spoke) { toast(t('voice.noSpeech'), 'info'); return onText(''); }
      try { const wav = await toWav(blob); const b64 = await new Promise((res) => { const r = new FileReader(); r.onload = () => res(String(r.result).split(',')[1]); r.readAsDataURL(wav); }); onText(await transcribe(b64)); } catch (e) { toast(errMsg(e), 'err'); onText(''); } };
    mr.start(250);
  }).catch(() => toast(t('voice.denied'), 'err'));
}
/** Reads text aloud in the language it is written in. Resolves when it finishes. */
export function say(text) {
  return new Promise((res) => {
    if (!('speechSynthesis' in window)) return res(); speechSynthesis.cancel(); const clean = text.replace(/```[\s\S]*?```/g, ' ').replace(/[#*_`>|]/g, ' ').slice(0, 4000);
    const u = new SpeechSynthesisUtterance(clean); const ar = /[\u0600-\u06FF]/.test(clean); u.lang = ar ? 'ar-EG' : 'en-US'; const v = speechSynthesis.getVoices().find((x) => x.lang.startsWith(ar ? 'ar' : 'en')); if (v) u.voice = v; else if (ar && speechSynthesis.getVoices().length && !say.warned) { say.warned = true; toast(t('voice.noArVoice'), 'info'); }
    u.onend = u.onerror = () => res(); speechSynthesis.speak(u);
  });
}

/** Any recording → 16 kHz mono 16-bit WAV, done in the page (no converter needed on the server). */
export async function toWav(blob) {
  const ac = new (window.AudioContext || window.webkitAudioContext)(); const dec = await ac.decodeAudioData(await blob.arrayBuffer()); ac.close();
  const oc = new OfflineAudioContext(1, Math.max(1, Math.ceil(dec.duration * 16000)), 16000); const src = oc.createBufferSource(); src.buffer = dec; src.connect(oc.destination); src.start();
  const d = (await oc.startRendering()).getChannelData(0); const b = new ArrayBuffer(44 + d.length * 2); const v = new DataView(b); const w = (o, x) => [...x].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)));
  w(0, 'RIFF'); v.setUint32(4, 36 + d.length * 2, true); w(8, 'WAVE'); w(12, 'fmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true); v.setUint32(24, 16000, true); v.setUint32(28, 32000, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true); w(36, 'data'); v.setUint32(40, d.length * 2, true);
  for (let i = 0; i < d.length; i++) v.setInt16(44 + i * 2, Math.max(-1, Math.min(1, d[i])) * 0x7fff, true);
  return new Blob([b], { type: 'audio/wav' });
}
/** Sends the audio; the first time on a computer with no speech model it fetches the free offline engine, then tries again. */
async function transcribe(b64) {
  const body = { audioBase64: b64, mime: 'audio/wav', lang: (state.settings && state.settings.voice.lang) === 'auto' ? 'auto' : voiceLang().slice(0, 2) };
  try { return (await POST('/voice/transcribe', body)).text || ''; }
  catch (e) {
    if (!e.body || !e.body.error || e.body.error.code !== 'STT_INSTALL') throw e;
    toast(t('voice.getting'), 'info'); await POST('/voice/local/install', {});
    for (let i = 0; i < 900; i++) { await new Promise((r) => setTimeout(r, 1000)); const s = await GET('/voice/local'); if (s.ready) break; if (s.installing && s.installing.error) throw new Error(s.installing.error); if (i % 15 === 14 && s.installing && s.installing.total) toast(t('voice.gettingPct', { p: Math.round(s.installing.done / s.installing.total * 100), w: t(s.installing.phase === 'engine' ? 'voice.engine' : 'voice.model') }), 'info'); }
    toast(t('voice.gotIt'), 'ok'); return (await POST('/voice/transcribe', body)).text || '';
  }
}
