// The announcer's voice: eSpeak (via meSpeak, GPL-3.0), run in a worker so making a sentence never
// stalls the race. It returns each sentence as a WAV file, for the game to play over the venue's
// loudspeakers (see announcer.ts).
const meSpeak = require('mespeak');
meSpeak.loadConfig(require('mespeak/src/mespeak_config.json'));
meSpeak.loadVoice(require('mespeak/voices/en/en-rp.json'));
meSpeak.loadVoice(require('mespeak/voices/en/en-us.json'));
meSpeak.loadVoice(require('mespeak/voices/nl.json'));
self.onmessage = e => {
  const { id, text, voice, pitch, speed } = e.data;
  try {
    const buf = meSpeak.speak(text, { rawdata: 'arraybuffer', voice, pitch, speed, wordgap: 1 });
    self.postMessage({ id, buf }, buf ? [buf] : []);
  } catch (err) {
    self.postMessage({ id, error: String(err) });
  }
};
self.postMessage({ ready: true });
