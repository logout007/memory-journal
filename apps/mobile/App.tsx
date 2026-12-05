import { useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';
import { StatusBar } from 'expo-status-bar';
import * as ScreenCapture from 'expo-screen-capture';
import * as Notifications from 'expo-notifications';
import { Lock } from './src/screens/Lock';
import { Home } from './src/screens/Home';
import { CheckIn } from './src/screens/CheckIn';
import { EntryView } from './src/screens/EntryView';
import { closeJournal, openJournal, pendingEntries, saveEntry } from './src/services/db';
import { fileEntry, releaseModel } from './src/services/llm';
import type { Entry } from '@memory-journal/core';

type View = { name: 'home' } | { name: 'checkin' } | { name: 'entry'; entry: Entry };

/** Re-lock after this long in the background. */
const LOCK_AFTER_MS = 60_000;

export default function App() {
  const [unlocked, setUnlocked] = useState(false);
  const [view, setView] = useState<View>({ name: 'home' });
  const [homeKey, setHomeKey] = useState(0);
  const wantCheckIn = useRef(false);
  const leftAt = useRef<number | null>(null);

  // Block screenshots, screen recording and the recent-apps preview.
  useEffect(() => {
    ScreenCapture.preventScreenCaptureAsync().catch(() => {});
  }, []);

  // Lock after a minute in the background; wipe the DB handle.
  useEffect(() => {
    const sub = AppState.addEventListener('change', (st) => {
      if (st === 'background') leftAt.current = Date.now();
      if (st === 'active' && leftAt.current && Date.now() - leftAt.current > LOCK_AFTER_MS) {
        closeJournal();
        releaseModel();
        setUnlocked(false);
      }
      if (st === 'active') leftAt.current = null;
    });
    return () => sub.remove();
  }, []);

  // A nudge tap goes to the biometric prompt, then straight to the check-in.
  const last = Notifications.useLastNotificationResponse();
  useEffect(() => {
    if (last?.notification.request.content.data?.open === 'checkin') {
      wantCheckIn.current = true;
      if (unlocked) setView({ name: 'checkin' });
    }
  }, [last, unlocked]);

  const onUnlocked = async (key: string) => {
    await openJournal(key);
    setUnlocked(true);
    setView(wantCheckIn.current ? { name: 'checkin' } : { name: 'home' });
    wantCheckIn.current = false;
    // File any day that was saved raw because the model failed or the app closed mid-filing.
    for (const e of await pendingEntries()) {
      await saveEntry(await fileEntry(e, [{ field: 'events', question: 'Transcript', text: e.raw_transcript }]));
    }
    await releaseModel();
  };

  let screen;
  if (!unlocked) screen = <Lock onUnlocked={onUnlocked} />;
  else if (view.name === 'checkin')
    screen = (
      <CheckIn
        onCancel={() => setView({ name: 'home' })}
        onDone={(entry) => {
          setHomeKey((k) => k + 1);
          setView({ name: 'entry', entry });
        }}
      />
    );
  else if (view.name === 'entry') screen = <EntryView entry={view.entry} onBack={() => setView({ name: 'home' })} />;
  else screen = <Home key={homeKey} onCheckIn={() => setView({ name: 'checkin' })} onOpen={(entry) => setView({ name: 'entry', entry })} />;

  return (
    <>
      <StatusBar style="light" />
      {screen}
    </>
  );
}
