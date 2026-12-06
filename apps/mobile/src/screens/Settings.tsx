import { useCallback, useEffect, useState } from 'react';
import { Pressable, ScrollView, Text, View } from 'react-native';
import { BlurMask, Canvas, Circle } from '@shopify/react-native-skia';
import { backupConfigured } from '../config';
import { signIn, signOut, signedInEmail } from '../services/google';
import { backupKeyBundle } from '../services/api';
import { backupOn, flush, lastSync, pendingUploads, registerBackgroundSync, syncNow, turnOffBackup } from '../services/sync';
import { SEARCH_MODEL_MB, downloadSearchModel, indexPending, searchModelInstalled } from '../services/embed';
import { countChunksWithoutVectors } from '../services/db';
import { scheduleNudges } from '../services/notifications';
import { sessionBundle, sessionKey } from '../services/session';
import { setPin } from '../services/vault';
import { PinSetup } from './Setup';
import { BackupBanner } from '../ui/BackupBanner';
import { c, s } from '../ui/theme';

const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));
const ago = (t: number) => {
  if (!t) return 'never';
  const m = Math.round((Date.now() - t) / 60000);
  return m < 1 ? 'just now' : m < 60 ? `${m} min ago` : m < 1440 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} d ago`;
};

export function Settings({ onBack, onLock }: { onBack: () => void; onLock: () => void }) {
  const [on, setOn] = useState(false);
  const [email, setEmail] = useState<string | null>(null);
  const [pending, setPending] = useState(0);
  const [last, setLast] = useState(0);
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [model, setModel] = useState(searchModelInstalled());
  const [unindexed, setUnindexed] = useState(0);
  const [pinOpen, setPinOpen] = useState(false);

  const refresh = useCallback(async () => {
    setOn(await backupOn());
    setEmail(signedInEmail());
    setPending(pendingUploads());
    setLast(await lastSync());
    setModel(searchModelInstalled());
    setUnindexed(await countChunksWithoutVectors().catch(() => 0));
  }, []);
  useEffect(() => {
    refresh();
  }, [refresh]);

  const run = async (label: string, fn: () => Promise<string | void>) => {
    setBusy(label);
    setMsg(null);
    try {
      const m = await fn();
      if (m) setMsg(m);
    } catch (e) {
      setMsg(errText(e));
    } finally {
      setBusy(null);
      refresh();
    }
  };

  const turnOn = () =>
    run('backup', async () => {
      if (!(await signIn())) return 'Sign-in cancelled.';
      const r = await syncNow(sessionKey(), sessionBundle(), (d, t) => setBusy(`Downloading ${d}/${t}`));
      await registerBackgroundSync();
      await backupKeyBundle(sessionBundle()).catch(() => {}); // second copy; Drive has the first
      return `Backup on. Sent ${r.pushed}, received ${r.pulled}${r.failed ? `, ${r.failed} unreadable` : ''}.`;
    });

  const syncAgain = () =>
    run('sync', async () => {
      const r = await syncNow(sessionKey(), sessionBundle());
      return `Synced. Sent ${r.pushed}, received ${r.pulled}.`;
    });

  const off = () =>
    run('off', async () => {
      await flush().catch(() => {});
      await turnOffBackup();
      await signOut();
      return 'Backup off. Files already on Drive stay there (encrypted).';
    });

  const getModel = () =>
    run('model', async () => {
      await downloadSearchModel();
      setModel(true);
      setBusy('Indexing entries…');
      const n = await indexPending();
      return `Search model ready. Indexed ${n} pieces.`;
    });

  const Row = ({ title, detail, children }: { title: string; detail?: string; children?: React.ReactNode }) => (
    <View style={[s.card, { marginBottom: 12 }]}>
      <Text style={s.body}>{title}</Text>
      {detail ? <Text style={[s.mute, { marginTop: 4 }]}>{detail}</Text> : null}
      {children}
    </View>
  );
  const Btn = ({ label, onPress, primary }: { label: string; onPress: () => void; primary?: boolean }) => (
    <Pressable style={[primary ? s.btn : s.ghost, { marginTop: 10, opacity: busy ? 0.5 : 1 }]} onPress={onPress} disabled={!!busy}>
      <Text style={primary ? s.btnText : s.ghostText}>{label}</Text>
    </Pressable>
  );

  return (
    <ScrollView style={s.screen} contentContainerStyle={{ paddingBottom: 40 }}>
      <Pressable onPress={onBack}>
        <Text style={[s.mute, { marginBottom: 8 }]}>← Back</Text>
      </Pressable>
      {/* TEMP (Task 1): Skia build gate, removed in Task 4 */}
      <View style={{ flexDirection: 'row', alignItems: 'center', marginBottom: 8 }}>
        <Canvas style={{ width: 40, height: 40 }}>
          <Circle cx={20} cy={20} r={10} color="#ff5a4a">
            <BlurMask blur={6} style="solid" />
          </Circle>
        </Canvas>
        <Text style={s.mute}>SKIA OK</Text>
      </View>
      <Text style={[s.h1, { marginBottom: 16 }]}>Settings</Text>
      <BackupBanner onChange={refresh} />
      {busy ? <Text style={[s.mute, { marginBottom: 8 }]}>{busy === 'backup' || busy === 'sync' ? 'Syncing…' : busy === 'model' ? 'Downloading…' : busy}</Text> : null}
      {msg ? <Text style={[s.mute, { color: c.ink, marginBottom: 12 }]}>{msg}</Text> : null}

      <Row
        title="Google Drive backup"
        detail={
          !backupConfigured()
            ? 'Not available in this build (no Google client id).'
            : on
              ? `On${email ? ` · ${email}` : ''}. Last upload ${ago(last)}. Google may ask you to sign in again about once a week. ${pending ? `${pending} files waiting.` : 'Nothing waiting.'}`
              : 'Off. Entries are encrypted on this phone before upload; Google only ever sees ciphertext. When Google says it "hasn’t verified this app", tap Continue: it is your own app.'
        }
      >
        {backupConfigured() && !on ? <Btn label="Sign in and turn on" onPress={turnOn} primary /> : null}
        {on ? <Btn label="Sync now" onPress={syncAgain} /> : null}
        {on ? <Btn label="Turn off backup" onPress={off} /> : null}
      </Row>

      <Row
        title="Smart search"
        detail={
          model
            ? unindexed
              ? `Model installed. ${unindexed} pieces still to index.`
              : 'Model installed. Search understands meaning, not just words.'
            : `Downloads a ${SEARCH_MODEL_MB} MB model once (automatic on Wi-Fi). Until then, search matches words only.`
        }
      >
        {!model ? <Btn label={`Download now (${SEARCH_MODEL_MB} MB)`} onPress={getModel} /> : null}
        {model && unindexed ? <Btn label="Index now" onPress={() => run('Indexing entries…', async () => `Indexed ${await indexPending()} pieces.`)} /> : null}
      </Row>

      <Row title="Nudges" detail="Five reminders a day to journal. They never show what you wrote.">
        <Btn label="Turn on nudges" onPress={() => run('nudges', async () => ((await scheduleNudges()) ? 'Nudges on: 9, 12, 3, 6 and 9 pm.' : 'Notifications are off for this app.'))} />
      </Row>

      <Row title="Backup PIN" detail="Unlocks when the fingerprint can't. Erased after 10 wrong tries.">
        {pinOpen ? (
          <View style={{ marginTop: 10 }}>
            <PinSetup
              busy={busy === 'pin'}
              onPin={(pin) =>
                run('pin', async () => {
                  await setPin(sessionKey(), pin);
                  setPinOpen(false);
                  return 'PIN changed.';
                })
              }
            />
          </View>
        ) : (
          <Btn label="Change PIN" onPress={() => setPinOpen(true)} />
        )}
      </Row>

      <Btn label="Lock now" onPress={onLock} primary />
    </ScrollView>
  );
}
