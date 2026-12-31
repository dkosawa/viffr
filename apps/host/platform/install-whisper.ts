import { createRequire } from 'node:module';
import { installWhisperModel, whisperAssets } from './whisper.ts';

const optional = process.argv.includes('--optional');
if (!optional || process.env.VIFFR_SKIP_WHISPER !== '1') {
  try {
    const assets = whisperAssets();
    if (!assets) throw new Error('This computer has no matching native Whisper package.');
    const engine = createRequire(import.meta.url)(assets.engine);
    if (!engine.WhisperContext) throw new Error('Whisper engine is unavailable.');
    await installWhisperModel(assets.model, process.env.VIFFR_WHISPER_MODEL);
    console.log('Built-in Whisper is installed (English, local CPU).');
  } catch (error) {
    if (!optional) throw error;
    console.warn('Built-in dictation unavailable. Retry with npm run whisper:install.', error instanceof Error ? error.message : error);
  }
}
