import { useEffect, useRef, useState } from 'react';
import { AppState, StyleSheet, Text, View } from 'react-native';
import Animated, { FadeIn, FadeOut } from 'react-native-reanimated';
import { StatusBar } from 'expo-status-bar';
import * as ScreenCapture from 'expo-screen-capture';
import * as Notifications from 'expo-notifications';
import { useFonts } from 'expo-font';
import { Lock } from './src/screens/Lock';
import { Setup } from './src/screens/Setup';
import { Restore } from './src/screens/Restore';
import { Settings } from './src/screens/Settings';
import { Home } from './src/screens/Home';
import { CheckIn } from './src/screens/CheckIn';
import { QuickNote } from './src/screens/QuickNote';
import { EntryView } from './src/screens/EntryView';
import { isOpen, pendingEntries, setMoodScore, unscoredEntries } from './src/services/db';
import { fileEntry, isCheckInActive, modelInstalled, releaseModel, scoreMood } from './src/services/llm';
import { commitEntry, endSession, sessionKey, startSession } from './src/services/session';
import { hasJournalKey } from './src/services/vault';
import { flushQuietly, queueEntry, registerBackgroundSync } from './src/services/sync';
import { downloadSearchModelOnWifi, indexPending } from './src/services/embed';
import { c, font } from './src/ui/theme';
import { VaultOpen } from './src/ui/VaultOpen';
import { useReducedMotion } from './src/ui/motion';
import type { Entry } from '@memory-journal/core';

type Gate = 'loading' | 'setup' | 'restore' | 'locked' | 'open';
type View_ = { name: 'home' } | { name: 'checkin' } | { name: 'note' } | { name: 'entry'; entry: Entry } | { name: 'settings' };

/** Re-lock after this long in the background. */
const LOCK_AFTER_MS = 60_000;

export default function App() {
  const [fontsReady, fontError] = useFonts({
    [font.regular]: require('./assets/fonts/JetBrainsMono-Regular.ttf'),
    [font.bold]: require('./assets/fonts/JetBrainsMono-Bold.ttf'),
  });
  const reduced = useReducedMotion();
  const [vault, setVault] = useState(false);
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
    setVault(true); // purely visual; unlock never waits for it
    setGate('open');
    setView(wantCheckIn.current ? { name: 'checkin' } : { name: 'home' });
    wantCheckIn.current = false;

    // Housekeeping, none of it blocking the UI.
    void (async () => {
      // File any day that was saved raw because the model failed or the app closed mid-filing.
      for (const e of await pendingEntries()) {
        if (!isOpen()) return;
        await commitEntry(await fileEntry(e, [{ field: 'events', question: 'Transcript', text: e.raw_transcript }]));
      }
      // Score each day's mood on-device, newest first; older entries backfill 20 at a time.
      if (modelInstalled() && isOpen()) {
        const tried = new Set<string>(); // each entry is tried at most once per unlock
        try {
          scoring: for (;;) {
            const batch = (await unscoredEntries(20 + tried.size)).filter((e) => !tried.has(e.id)).slice(0, 20);
            if (batch.length === 0) break;
            let scored = 0;
            for (const e of batch) {
              if (isCheckInActive() || !isOpen()) break scoring;
              tried.add(e.id);
              const mood_score = await scoreMood(e);
              if (!isOpen()) break scoring;
              if (mood_score === null) continue;
              scored++;
              const rev = await setMoodScore(e.id, mood_score);
              await queueEntry(sessionKey(), { ...e, mood_score }, rev).catch(() => {});
            }
            if (scored === 0) break; // a whole batch scored nothing: stop wasting LLM calls
          }
        } catch {
          // Scoring is best effort; stop cleanly.
        }
      }
      // Search indexing runs once below, after the model is released.
      if (!isCheckInActive()) await releaseModel();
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
        <Text style={{ color: c.red, fontSize: 15, lineHeight: 22, fontFamily: font.regular }}>{fatal}</Text>
      </View>
    );
  else if (gate === 'loading' || !(fontsReady || fontError)) screen = <View style={{ flex: 1, backgroundColor: c.bg }} />;
  else if (gate === 'setup') screen = <Setup onDone={onUnlocked} onRestore={() => openRestore('setup')} />;
  else if (gate === 'restore') screen = <Restore onDone={onUnlocked} onBack={() => setGate(restoreFrom.current)} />;
  else if (gate === 'locked') screen = <Lock onUnlocked={onUnlocked} onRestore={() => openRestore('locked')} />;
  else if (view.name === 'checkin')
    screen = (
      <CheckIn
        onCancel={() => setView({ name: 'home' })}
        onNote={() => setView({ name: 'note' })}
        onDone={(entry) => {
          setHomeKey((k) => k + 1);
          setView({ name: 'entry', entry });
        }}
      />
    );
  else if (view.name === 'note')
    screen = (
      <QuickNote
        onCancel={() => setView({ name: 'home' })}
        onDone={(entry) => {
          setHomeKey((k) => k + 1);
          setView({ name: 'entry', entry });
        }}
      />
    );
  else if (view.name === 'entry') screen = <EntryView entry={view.entry} onBack={() => setView({ name: 'home' })} onOpen={(entry) => setView({ name: 'entry', entry })} />;
  else if (view.name === 'settings') screen = <Settings onBack={() => setView({ name: 'home' })} onLock={lock} />;
  else
    screen = (
      <Home
        key={homeKey}
        onCheckIn={() => setView({ name: 'checkin' })}
        onNote={() => setView({ name: 'note' })}
        onOpen={(entry) => setView({ name: 'entry', entry })}
        onSettings={() => setView({ name: 'settings' })}
      />
    );

  // Cross-fade between views; absolute so the leaving and entering views overlap instead of stacking.
  const screenKey = fatal ? 'fatal' : gate === 'open' ? `open-${view.name}` : gate;
  return (
    <View style={{ flex: 1, backgroundColor: c.bg }}>
      <StatusBar style="light" />
      <Animated.View
        key={screenKey}
        style={StyleSheet.absoluteFill}
        entering={reduced ? undefined : FadeIn.duration(180)}
        exiting={reduced ? undefined : FadeOut.duration(120)}
      >
        {screen}
      </Animated.View>
      {vault && gate === 'open' ? <VaultOpen onDone={() => setVault(false)} /> : null}
    </View>
  );
}
