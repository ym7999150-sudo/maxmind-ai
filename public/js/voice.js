import { state, PUT, POST, toast, errMsg } from './core.js';
import { t, getLang } from './i18n.js';

/** Speech to text in Arabic or English. Uses the browser's recognizer; where there is none (desktop window), records and sends the audio to the user's speech model. */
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
  if (SR && !(window.chrome && window.chrome.webview)) {
    const r = new SR(); r.lang = voiceLang(); r.interimResults = false; r.continuous = false; let got = false;
    r.onresult = (e) => { got = true; onText([...e.results].map((x) => x[0].transcript).join(' ')); }; r.onerror = (e) => { if (e.error !== 'no-speech' && e.error !== 'aborted') toast(t('voice.error') + ': ' + e.error, 'err'); };
    r.onend = () => { done(); if (!got) onText(''); }; cur = { stop: () => r.stop() }; onState(true); r.start(); return;
  }
  if (!navigator.mediaDevices || !window.MediaRecorder) return toast(t('voice.unavailable'), 'err');
  navigator.mediaDevices.getUserMedia({ audio: true }).then((stream) => {
    const chunks = []; const mr = new MediaRecorder(stream); mr.ondataavailable = (e) => chunks.push(e.data); cur = { stop: () => mr.state !== 'inactive' && mr.stop() }; onState(true);
    // stops by itself after 1.6 s of silence
    const ac = new AudioContext(); const an = ac.createAnalyser(); ac.createMediaStreamSource(stream).connect(an); const buf = new Uint8Array(an.fftSize); let quiet = 0, spoke = false;
    const tick = setInterval(() => { an.getByteTimeDomainData(buf); const lvl = Math.max(...buf.map((v) => Math.abs(v - 128))); if (lvl > 10) { spoke = true; quiet = 0; } else if (spoke && (quiet += 100) > 1600) cur && cur.stop(); }, 100);
    mr.onstop = async () => { clearInterval(tick); ac.close(); stream.getTracks().forEach((x) => x.stop()); done(); const blob = new Blob(chunks, { type: mr.mimeType });
      if (!spoke) return onText('');
      try { const b64 = await new Promise((res) => { const r = new FileReader(); r.onload = () => res(String(r.result).split(',')[1]); r.readAsDataURL(blob); }); const r = await POST('/voice/transcribe', { audioBase64: b64, mime: blob.type, lang: voiceLang().slice(0, 2) }); onText(r.text || ''); } catch (e) { toast(errMsg(e), 'err'); onText(''); } };
    mr.start(250);
  }).catch(() => toast(t('voice.denied'), 'err'));
}
/** Reads text aloud in the language it is written in. Resolves when it finishes. */
export function say(text) {
  return new Promise((res) => {
    if (!('speechSynthesis' in window)) return res(); speechSynthesis.cancel(); const clean = text.replace(/```[\s\S]*?```/g, ' ').replace(/[#*_`>|]/g, ' ').slice(0, 4000);
    const u = new SpeechSynthesisUtterance(clean); const ar = /[\u0600-\u06FF]/.test(clean); u.lang = ar ? 'ar-EG' : 'en-US'; const v = speechSynthesis.getVoices().find((x) => x.lang.startsWith(ar ? 'ar' : 'en')); if (v) u.voice = v;
    u.onend = u.onerror = () => res(); speechSynthesis.speak(u);
  });
}
