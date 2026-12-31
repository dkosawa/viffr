import { useRef, useState } from 'react';
import { feedbackEnabled, playCardSound, saveFeedback, setFeedback } from '../sessions/terminal-feedback.ts';
import './sound-settings.css';

/** Sounds and vibration for this device. Each change applies and saves immediately. */
export function SoundSettings() {
  const [sounds, setSounds] = useState(() => feedbackEnabled('sounds')), [haptics, setHaptics] = useState(() => feedbackEnabled('haptics'));
  const [ticks, setTicks] = useState(() => feedbackEnabled('cardSounds')), [media, setMedia] = useState(() => feedbackEnabled('cardMedia'));
  const [hint, setHint] = useState(''), [status, setStatus] = useState<'saving' | 'saved' | 'failed'>();
  const latest = useRef(0);
  async function persist() {
    const write = ++latest.current;
    setStatus('saving');
    const result = await saveFeedback().then(() => 'saved' as const, () => 'failed' as const);
    if (write === latest.current) setStatus(result);
  }
  function choose(name: Parameters<typeof setFeedback>[0], update: (on: boolean) => void, on: boolean) {
    setFeedback(name, on); update(on); setHint(''); void persist();
  }
  async function testSound() {
    setHint('');
    if (!await playCardSound()) setHint('Playback didn’t start. Try the other playback option and test again.');
    else setHint(media ? 'If you hear nothing, check media volume and Bluetooth output.' : 'If you hear nothing, turn off Silent Mode or try playing ticks as media.');
  }
  return <div className="sound-settings">
    <h3>Sounds & vibration</h3>
    <p>Only for this device.</p>
    <label><input type="checkbox" checked={sounds} onChange={event => choose('sounds', setSounds, event.target.checked)}/>Sounds for dictation and Enter</label>
    <div className="card-sound-settings">
      <label><input type="checkbox" checked={ticks} onChange={event => choose('cardSounds', setTicks, event.target.checked)}/>Soft tick when switching cards</label>
      {ticks && <>
        <button type="button" onClick={() => void testSound()}>Test sound</button>
        <label><input type="checkbox" checked={media} onChange={event => choose('cardMedia', setMedia, event.target.checked)}/>Play ticks as media</label>
        <p>Media playback can sound in Silent Mode and may pause other audio.</p>
        {hint && <p role="status">{hint}</p>}
      </>}
    </div>
    {typeof navigator.vibrate === 'function'
      ? <label><input type="checkbox" checked={haptics} onChange={event => choose('haptics', setHaptics, event.target.checked)}/>Vibrate for dictation and card switching</label>
      : <small>This browser doesn’t support vibration.</small>}
    {status === 'failed'
      ? <p role="alert" className="form-error">Your change wasn’t saved. <button type="button" onClick={() => void persist()}>Retry</button></p>
      : status && <p role="status">{status === 'saving' ? 'Saving…' : 'Saved for this device.'}</p>}
  </div>;
}
