import { useCallback, useRef, useState } from 'react';
import { ExpoSpeechRecognitionModule, useSpeechRecognitionEvent } from 'expo-speech-recognition';
import * as Haptics from 'expo-haptics';
import { useSharedValue, withTiming } from 'react-native-reanimated';

const QUIET_ERRORS = new Set(['no-speech', 'client', 'aborted', 'speech-timeout']);

const buzz = () => {
  try {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
  } catch {
    // haptics are a nicety, never an error
  }
};

/** On-device dictation only. Audio never goes to a server. */
export function useDictation(lang = 'en-IN') {
  const [listening, setListening] = useState(false);
  const [text, setText] = useState('');
  const [error, setError] = useState<string | null>(null);
  const finalRef = useRef('');
  const level = useSharedValue(0);
  const setLevel = (v: number) => {
    level.value = withTiming(v, { duration: 80 });
  };

  useSpeechRecognitionEvent('start', () => {
    setListening(true);
    buzz();
  });
  useSpeechRecognitionEvent('end', () => {
    setListening(false);
    setLevel(0);
    buzz();
  });
  useSpeechRecognitionEvent('volumechange', (e) => {
    const v = Number(e?.value);
    if (Number.isFinite(v)) setLevel(Math.min(1, Math.max(0, (v + 2) / 12)));
  });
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
    // 'client' is what Android's on-device recognizer reports when a continuous
    // session ends (after delivering the text), and 'aborted' follows our own stop():
    // neither is a real failure, so don't show them.
    if (!QUIET_ERRORS.has(e.error)) setError(e.message || e.error);
    setListening(false);
    setLevel(0);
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
      volumeChangeEventOptions: { enabled: true, intervalMillis: 80 },
    });
  }, [lang]);

  const stop = useCallback(() => ExpoSpeechRecognitionModule.stop(), []);

  const reset = useCallback((value = '') => {
    finalRef.current = value;
    setText(value);
  }, []);

  return { listening, text, error, level, start, stop, reset, setText: reset };
}
