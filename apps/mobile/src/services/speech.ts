import { useCallback, useRef, useState } from 'react';
import { ExpoSpeechRecognitionModule, useSpeechRecognitionEvent } from 'expo-speech-recognition';

/** On-device dictation only. Audio never goes to a server. */
export function useDictation(lang = 'en-IN') {
  const [listening, setListening] = useState(false);
  const [text, setText] = useState('');
  const [error, setError] = useState<string | null>(null);
  const finalRef = useRef('');

  useSpeechRecognitionEvent('start', () => setListening(true));
  useSpeechRecognitionEvent('end', () => setListening(false));
  useSpeechRecognitionEvent('result', (e) => {
    const t = e.results[0]?.transcript ?? '';
    if (e.isFinal) {
      finalRef.current = `${finalRef.current} ${t}`.trim();
      setText(finalRef.current);
    } else {
      setText(`${finalRef.current} ${t}`.trim());
    }
  });
  useSpeechRecognitionEvent('error', (e) => {
    if (e.error !== 'no-speech') setError(e.message || e.error);
    setListening(false);
  });

  const start = useCallback(async () => {
    setError(null);
    const perm = await ExpoSpeechRecognitionModule.requestPermissionsAsync();
    if (!perm.granted) {
      setError('Microphone permission is off. You can type instead.');
      return;
    }
    if (!ExpoSpeechRecognitionModule.supportsOnDeviceRecognition()) {
      setError('Offline speech is not set up on this phone. Install the offline English pack in Google settings, or type for now.');
      return;
    }
    ExpoSpeechRecognitionModule.start({
      lang,
      interimResults: true,
      continuous: true,
      requiresOnDeviceRecognition: true,
      addsPunctuation: true,
    });
  }, [lang]);

  const stop = useCallback(() => ExpoSpeechRecognitionModule.stop(), []);

  const reset = useCallback((value = '') => {
    finalRef.current = value;
    setText(value);
  }, []);

  return { listening, text, error, start, stop, reset, setText: reset };
}
