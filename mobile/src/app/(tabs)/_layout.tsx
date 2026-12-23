import { NativeTabs } from 'expo-router/native-tabs';
import { useTheme } from '@/components/theme';

export default function TabLayout() {
  const theme = useTheme();
  return (
    <NativeTabs
      backgroundColor={theme.card}
      indicatorColor={theme.soft}
      tintColor={theme.primary}
      iconColor={{ default: theme.muted, selected: theme.primary }}
      labelStyle={{ default: { color: theme.muted }, selected: { color: theme.primary } }}>
      <NativeTabs.Trigger name="index">
        <NativeTabs.Trigger.Label>Reminders</NativeTabs.Trigger.Label>
        <NativeTabs.Trigger.Icon src={require('@/assets/images/tabs/reminders.png')} renderingMode="template" />
      </NativeTabs.Trigger>
      <NativeTabs.Trigger name="prescriptions">
        <NativeTabs.Trigger.Label>Prescriptions</NativeTabs.Trigger.Label>
        <NativeTabs.Trigger.Icon src={require('@/assets/images/tabs/prescriptions.png')} renderingMode="template" />
      </NativeTabs.Trigger>
      <NativeTabs.Trigger name="settings">
        <NativeTabs.Trigger.Label>Settings</NativeTabs.Trigger.Label>
        <NativeTabs.Trigger.Icon src={require('@/assets/images/tabs/settings.png')} renderingMode="template" />
      </NativeTabs.Trigger>
    </NativeTabs>
  );
}
