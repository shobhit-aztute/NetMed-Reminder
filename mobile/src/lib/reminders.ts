import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Notifications from 'expo-notifications';
import { Platform } from 'react-native';
import { api } from './api';
import { today } from './dates';
import { planNotifications } from './reminder-plan';
import type { Schedule } from './types';

const CACHE_KEY = 'schedule';
const CHANNEL = 'reminders';
const DAYS = 60;
// iOS keeps at most 64 waiting notifications and silently drops the rest.
const LIMIT = Platform.OS === 'ios' ? 60 : 200;

Notifications.setNotificationHandler({
  handleNotification: async () => ({ shouldShowBanner: true, shouldShowList: true, shouldPlaySound: true, shouldSetBadge: false }),
});

export interface ReminderPermission {
  notifications: boolean;
  /** Android only: without this, reminders can arrive late. */
  exactTime: boolean;
}

const isAllowed = (p: Notifications.NotificationPermissionsStatus) =>
  p.granted ||
  p.ios?.status === Notifications.IosAuthorizationStatus.AUTHORIZED ||
  p.ios?.status === Notifications.IosAuthorizationStatus.PROVISIONAL;

export async function getPermission(): Promise<ReminderPermission> {
  return {
    notifications: isAllowed(await Notifications.getPermissionsAsync()),
    exactTime: Platform.OS !== 'android' || (await Notifications.getExactAlarmPermissionsAsync()).granted,
  };
}

async function createChannel(): Promise<void> {
  if (Platform.OS !== 'android') return;
  await Notifications.setNotificationChannelAsync(CHANNEL, {
    name: 'Medicine and appointment reminders',
    importance: Notifications.AndroidImportance.HIGH,
    sound: 'default',
    vibrationPattern: [0, 300, 200, 300],
    // Medicine names stay hidden on a locked phone.
    lockscreenVisibility: Notifications.AndroidNotificationVisibility.PRIVATE,
  });
}

export async function askForNotifications(): Promise<boolean> {
  await createChannel(); // Android 13 and later ask only once a channel exists.
  return isAllowed(await Notifications.requestPermissionsAsync());
}

export const askForExactTime = () => Notifications.requestExactAlarmPermissionsAsync();

export async function getCachedSchedule(): Promise<Schedule | null> {
  const saved = await AsyncStorage.getItem(CACHE_KEY);
  return saved ? (JSON.parse(saved) as Schedule) : null;
}

let queue: Promise<unknown> = Promise.resolve();
let generation = 0;

/** Replaces every waiting notification. Runs one at a time, so two updates cannot mix. */
function apply(schedule: Schedule): Promise<void> {
  const mine = generation;
  const run = queue.then(async () => {
    if (mine !== generation) return; // The user logged out meanwhile.
    await AsyncStorage.setItem(CACHE_KEY, JSON.stringify(schedule));
    await createChannel();
    await Notifications.cancelAllScheduledNotificationsAsync();
    for (const n of planNotifications(schedule, new Date(), LIMIT)) {
      await Notifications.scheduleNotificationAsync({
        content: { title: n.title, body: n.body, sound: 'default' },
        trigger: { type: Notifications.SchedulableTriggerInputTypes.DATE, date: n.at, channelId: CHANNEL, delivery: 'alarmClock' },
      });
    }
  });
  queue = run.catch(() => {});
  return run;
}

/** Gets the latest schedule and sets the phone's reminders from it. Reminders then work offline. */
export async function syncReminders(): Promise<Schedule> {
  const mine = generation;
  const schedule = await api<Schedule>('GET', `/schedule?from=${today()}&days=${DAYS}`);
  if (mine === generation) await apply(schedule);
  return schedule;
}

export async function clearReminders(): Promise<void> {
  generation++;
  const run = queue.then(async () => {
    await Notifications.cancelAllScheduledNotificationsAsync();
    await Notifications.dismissAllNotificationsAsync();
    await AsyncStorage.removeItem(CACHE_KEY);
  });
  queue = run.catch(() => {});
  await run;
}
