import { feedbackKeys, type DeviceFeedback } from '../../../../packages/contracts/index.ts';
import { account, auth, localStorage } from '../account.ts';
import cardTick from './card-tick.wav?inline';
// Preferences belong to the device playing the cues, independent of the terminal host.
type Preference = keyof DeviceFeedback;
const preferences = new Map<Preference, boolean>();
export function feedbackEnabled(name: Preference) {
  if (!preferences.has(name)) {
    if (account?.feedback) return account.feedback[name];
    try {
      const value = localStorage.getItem('viffr.' + name);
      preferences.set(name, name === 'cardMedia' ? value === 'on' : value !== 'off');
    } catch { return name !== 'cardMedia'; }
  }
  return preferences.get(name)!;
}
export function setFeedback(name: Preference, enabled: boolean) {
  preferences.set(name, enabled);
  if (name === 'cardMedia' || name === 'cardSounds') releaseCardAudio();
}

// Save in gesture order even if the settings panel closes before the host replies.
let pending = Promise.resolve();
export function saveFeedback() {
  const values = Object.fromEntries(feedbackKeys.map(key => [key, feedbackEnabled(key)])) as DeviceFeedback;
  const save = pending.then(async () => {
    if (account) {
      if (feedbackKeys.every(key => account?.feedback?.[key] === values[key])) return;
      const result = await auth('feedback', values);
      if (!result.saved) throw new Error('Device feedback was not saved.');
      account.feedback = values;
    } else {
      for (const key of feedbackKeys) localStorage.setItem('viffr.' + key, values[key] ? 'on' : 'off');
    }
  });
  pending = save.catch(() => {});
  return save;
}
export function pulse(ms = 8) {
  if (document.hidden || !feedbackEnabled('haptics')) return;
  try { navigator.vibrate?.(ms); } catch { /* Optional device capability. */ }
}

let context: AudioContext | undefined;
let media: HTMLAudioElement | undefined;
let click: AudioBuffer | undefined;
let decoding: Promise<void> | undefined;
let cueId = 0;
type AudioSession = { type: string };
let playback: AudioSession | undefined;
let idle: number | undefined;

// The audio session applies to the whole page. Return it to automatic routing
// between gestures and before starting the microphone.
export function releaseCardAudio() {
  cueId++;
  clearTimeout(idle);
  media?.pause();
  try {
    if (playback?.type === 'playback') playback.type = 'auto';
  } catch { /* The browser owns the route. */ }
  playback = undefined;
}

function useMediaElement() {
  if (!feedbackEnabled('cardMedia')) return false;
  // WebKit can route Web Audio as media, avoiding a player seek on every card.
  try {
    const session = (navigator as Navigator & { audioSession?: AudioSession }).audioSession;
    if (!session || !window.AudioContext) return true;
    if (session.type === 'auto') {
      session.type = 'playback';
      playback = session;
    }
    if (session.type !== 'playback') return true;
    if (playback) {
      clearTimeout(idle);
      idle = window.setTimeout(releaseCardAudio, 1200);
    }
    return false;
  } catch { return true; }
}

function loadClick(audio: AudioContext) {
  if (click) return;
  decoding ??= fetch(cardTick).then(response => response.arrayBuffer())
    .then(bytes => audio.decodeAudioData(bytes))
    .then(buffer => { click = buffer; })
    .finally(() => { decoding = undefined; });
  return decoding;
}

// Unlock playback during the gesture, before a hold timer, animation or terminal round trip.
export async function prepareSound(preference: 'sounds' | 'cardSounds' = 'sounds') {
  if (!feedbackEnabled(preference)) return;
  try {
    if (preference === 'cardSounds' && useMediaElement()) {
      media ??= new Audio(cardTick);
      return;
    }
    if (!window.AudioContext) return;
    if (!context || context.state === 'closed') context = new AudioContext({ latencyHint: 'interactive' });
    const resume = context.state !== 'running' ? context.resume() : undefined;
    if (preference === 'cardSounds') await Promise.all([resume, loadClick(context)]);
    else await resume;
  } catch { /* Playback must never interfere with terminal delivery. */ }
}

export function cardCue(source: 'step' | 'reel') {
  pulse();
  return playCardSound(source);
}

export async function playCardSound(source: 'step' | 'reel' | 'test' = 'test') {
  if (document.hidden) return false;
  if (!feedbackEnabled('cardSounds')) return false;
  const id = ++cueId;
  try {
    if (useMediaElement()) {
      media ??= new Audio(cardTick);
      // A completed clip restarts from zero on play without an explicit seek.
      if (!media.ended && media.currentTime > 0) media.currentTime = 0;
      await media.play();
      return true;
    }
    if (context?.state !== 'running' || !click) {
      if (source === 'reel') return false;
      // A preview can wait for a cold start. A late tick would sound like a second swipe.
      const deadline = source === 'test' ? 1500 : 320;
      await Promise.race([prepareSound('cardSounds'), new Promise(resolve => setTimeout(resolve, deadline))]);
      if (id !== cueId || document.hidden) return false;
    }
    const audio = context;
    if (audio?.state !== 'running' || !click) return false;
    const node = audio.createBufferSource();
    node.buffer = click;
    node.connect(audio.destination);
    node.start();
    return true;
  } catch { return false; }
}

export function dictationCue(action: 'recorded' | 'insert' | 'enter') {
  if (document.hidden) return;
  if (action !== 'recorded') pulse(action === 'enter' ? 48 : 32);
  const audio = context;
  if (!audio || audio.state !== 'running' || !feedbackEnabled('sounds')) return;
  try {
    const now = audio.currentTime, gain = audio.createGain();
    gain.connect(audio.destination);
    gain.gain.setValueAtTime(0, now);
    if (action !== 'enter') {
      const inserted = action === 'insert';
      const tone = audio.createOscillator();
      tone.frequency.setValueAtTime(inserted ? 680 : 740, now);
      tone.frequency.exponentialRampToValueAtTime(inserted ? 1080 : 490, now + .09);
      const peak = inserted ? .16 : .11;
      gain.gain.linearRampToValueAtTime(peak, now + .012);
      gain.gain.setValueAtTime(peak, now + .06);
      gain.gain.exponentialRampToValueAtTime(.0001, now + .23);
      tone.connect(gain);
      tone.start(now); tone.stop(now + .24);
    } else {
      // A short sweep of filtered noise gives Enter a distinct whoosh.
      const source = audio.createBufferSource(), filter = audio.createBiquadFilter();
      const noise = audio.createBuffer(1, Math.floor(audio.sampleRate * .32), audio.sampleRate);
      const samples = noise.getChannelData(0);
      for (let i = 0; i < samples.length; i++) samples[i] = Math.random() * 2 - 1;
      source.buffer = noise;
      filter.type = 'bandpass';
      filter.frequency.setValueAtTime(620, now);
      filter.frequency.exponentialRampToValueAtTime(2900, now + .25);
      gain.gain.linearRampToValueAtTime(.58, now + .09);
      gain.gain.linearRampToValueAtTime(.38, now + .16);
      gain.gain.exponentialRampToValueAtTime(.0001, now + .31);
      source.connect(filter).connect(gain);
      source.start(now);
    }
  } catch { /* A suspended or unavailable output is not a failed write. */ }
}
