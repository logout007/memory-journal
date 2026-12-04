import * as Notifications from 'expo-notifications';
import { NUDGE_HOURS, nudgeFor } from '../core/nudges';

Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowBanner: true,
    shouldShowList: true,
    shouldPlaySound: false,
    shouldSetBadge: false,
  }),
});

/** Schedules daily nudges at 9, 12, 15, 18 and 21. Text is generic: nothing from the journal. */
export async function scheduleNudges(): Promise<boolean> {
  const perm = await Notifications.requestPermissionsAsync();
  if (!perm.granted) return false;
  await Notifications.setNotificationChannelAsync('nudges', {
    name: 'Check-in nudges',
    importance: Notifications.AndroidImportance.DEFAULT,
    lockscreenVisibility: Notifications.AndroidNotificationVisibility.PUBLIC,
  });
  await Notifications.cancelAllScheduledNotificationsAsync();
  const day = new Date().getDay();
  for (const hour of NUDGE_HOURS) {
    await Notifications.scheduleNotificationAsync({
      content: { title: 'Journal', body: nudgeFor(hour, day), data: { open: 'checkin' } },
      trigger: { type: Notifications.SchedulableTriggerInputTypes.DAILY, hour, minute: 0, channelId: 'nudges' },
    });
  }
  return true;
}
