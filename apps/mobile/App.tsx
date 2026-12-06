import { useEffect, useRef, useState } from 'react';
import { AppState, Text, View } from 'react-native';
import { StatusBar } from 'expo-status-bar';
import * as ScreenCapture from 'expo-screen-capture';
import * as Notifications from 'expo-notifications';
import { Lock } from './src/screens/Lock';
import { Setup } from './src/screens/Setup';
import { Restore } from './src/screens/Restore';
import { Settings } from './src/screens/Settings';
import { Home } from './src/screens/Home';
import { CheckIn } from './src/screens/CheckIn';
import { EntryView } from './src/screens/EntryView';
import { pendingEntries, unscoredEntries } from './src/services/db';
import { fileEntry, modelInstalled, releaseModel, scoreMood } from './src/services/llm';
import { commitEntry, endSession, startSession } from './src/services/session';
import { hasJournalKey } from './src/services/vault';
import { flushQuietly, registerBackgroundSync } from './src/services/sync';
import { downloadSearchModelOnWifi, indexPending } from './src/services/embed';
import { c } from './src/ui/theme';
import type { Entry } from '@memory-journal/core';

type Gate = 'loading' | 'setup' | 'restore' | 'locked' | 'open';
type View_ = { name: 'home' } | { name: 'checkin' } | { name: 'entry'; entry: Entry } | { name: 'settings' };

/** Re-lock after this long in the background. */
const LOCK_AFTER_MS = 60_000;

export default function App() {
  const [gate, setGate] = useState<Gate>('loading');
  const [view, setView] = useState<View_>({ name: 'home' });
  const [homeKey, setHomeKey] = useState(0);
  const wantCheckIn = useRef(false);
  const leftAt = useRef<number | null>(null);
  const restoreFrom = useRef<Gate>('locked');

  useEffect(() => {
    hasJournalKey().then((has) => setGate(has ? 'locked' : 'setup'));
  }, []);

  // Block screenshots, screen recording and the recent-apps preview.
  useEffect(() => {
    ScreenCapture.preventScreenCaptureAsync().catch(() => {});
  }, []);

  const lock = async () => {
    await endSession();
    await releaseModel();
    setView({ name: 'home' });
    setGate('locked');
  };

  // Lock after a minute in the background; wipe the key and DB handle.
  useEffect(() => {
    const sub = AppState.addEventListener('change', (st) => {
      if (st === 'background') leftAt.current = Date.now();
      if (st === 'active' && leftAt.current && Date.now() - leftAt.current > LOCK_AFTER_MS && gate === 'open') void lock();
      if (st === 'active') leftAt.current = null;
    });
    return () => sub.remove();
  }, [gate]);

  // A nudge tap goes to the unlock prompt, then straight to the check-in.
  const last = Notifications.useLastNotificationResponse();
  useEffect(() => {
    if (last?.notification.request.content.data?.open === 'checkin') {
      wantCheckIn.current = true;
      if (gate === 'open') setView({ name: 'checkin' });
    }
  }, [last, gate]);

  const [fatal, setFatal] = useState<string | null>(null);

  const onUnlocked = async (dk: Uint8Array) => {
    try {
      await startSession(dk);
    } catch (e) {
      // Never leave a spinner hanging: show what failed.
      setFatal(`Could not open the journal: ${e instanceof Error ? e.message : String(e)}`);
      throw e;
    }
    setGate('open');
    setView(wantCheckIn.current ? { name: 'checkin' } : { name: 'home' });
    wantCheckIn.current = false;

    // Housekeeping, none of it blocking the UI.
    void (async () => {
      // File any day that was saved raw because the model failed or the app closed mid-filing.
      for (const e of await pendingEntries()) {
        await commitEntry(await fileEntry(e, [{ field: 'events', question: 'Transcript', text: e.raw_transcript }]));
      }
      // Score each day's mood on-device, newest first; older entries backfill 20 at a time.
      if (modelInstalled()) {
        try {
          for (;;) {
            let scored = 0;
            for (const e of await unscoredEntries(20)) {
              const mood_score = await scoreMood(e);
              if (mood_score === null) continue;
              await commitEntry({ ...e, mood_score });
              scored++;
            }
            if (scored === 0) break;
          }
        } catch {
          // Scoring is best effort; stop cleanly.
        }
      }
      await releaseModel();
      await flushQuietly();
      await registerBackgroundSync().catch(() => {});
      if (await downloadSearchModelOnWifi()) await indexPending();
    })().catch(() => {});
  };

  const openRestore = (from: Gate) => {
    restoreFrom.current = from;
    setGate('restore');
  };

  let screen;
  if (fatal)
    screen = (
      <View style={{ flex: 1, backgroundColor: c.bg, padding: 24, justifyContent: 'center' }}>
        <Text style={{ color: c.red, fontSize: 16, lineHeight: 23 }}>{fatal}</Text>
      </View>
    );
  else if (gate === 'loading') screen = <View style={{ flex: 1, backgroundColor: c.bg }} />;
  else if (gate === 'setup') screen = <Setup onDone={onUnlocked} onRestore={() => openRestore('setup')} />;
  else if (gate === 'restore') screen = <Restore onDone={onUnlocked} onBack={() => setGate(restoreFrom.current)} />;
  else if (gate === 'locked') screen = <Lock onUnlocked={onUnlocked} onRestore={() => openRestore('locked')} />;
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
  else if (view.name === 'settings') screen = <Settings onBack={() => setView({ name: 'home' })} onLock={lock} />;
  else
    screen = (
      <Home
        key={homeKey}
        onCheckIn={() => setView({ name: 'checkin' })}
        onOpen={(entry) => setView({ name: 'entry', entry })}
        onSettings={() => setView({ name: 'settings' })}
      />
    );

  return (
    <>
      <StatusBar style="light" />
      {screen}
    </>
  );
}
