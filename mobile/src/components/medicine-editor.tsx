import { StyleSheet, Switch, View } from 'react-native';
import { formatTime } from '@/lib/dates';
import type { Medicine, Repeat } from '@/lib/types';
import { DateTimeField, Picker } from './date-time';
import { useTheme } from './theme';
import { Button, Card, Chip, Field, Notice, Row, Txt } from './ui';

const REPEATS: [Repeat, string][] = [
  ['daily', 'Every day'],
  ['every_n_days', 'Every few days'],
  ['weekly', 'Weekly'],
  ['as_needed', 'When needed'],
];
const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

interface Props {
  value: Medicine;
  checked: boolean;
  onChecked(): void;
  onChange(change: Partial<Medicine>): void;
  onRemove(): void;
}

export function MedicineEditor({ value: m, checked, onChecked, onChange, onRemove }: Props) {
  const setTimes = (times: string[]) => onChange({ times: [...new Set(times)].sort() });
  return (
    <Card>
      {m.checkNote !== '' && !checked && <Notice action={{ label: 'I have checked this', onPress: onChecked }}>{m.checkNote}</Notice>}
      {m.writtenAs !== '' && (
        <Txt kind="small" color="muted">
          Written as: {m.writtenAs}
        </Txt>
      )}
      <Field label="Medicine" value={m.name} onChangeText={(name) => onChange({ name })} />
      <View style={styles.pair}>
        <View style={styles.half}>
          <Field label="Strength" value={m.strength} onChangeText={(strength) => onChange({ strength })} />
        </View>
        <View style={styles.half}>
          <Field label="How much each time" value={m.dose} onChangeText={(dose) => onChange({ dose })} />
        </View>
      </View>
      <Field label="Instructions" value={m.instructions} onChangeText={(instructions) => onChange({ instructions })} />

      <Txt kind="small" color="muted">
        How often
      </Txt>
      <Row>
        {REPEATS.map(([schedule, label]) => (
          <Chip key={schedule} label={label} selected={m.schedule === schedule} onPress={() => onChange({ schedule })} />
        ))}
      </Row>
      {m.schedule === 'every_n_days' && (
        <Row>
          <Button small kind="secondary" label="−" hint="Fewer days apart" disabled={m.everyNDays <= 1} onPress={() => onChange({ everyNDays: m.everyNDays - 1 })} />
          <Txt>{m.everyNDays === 1 ? 'Every day' : m.everyNDays === 2 ? 'Every other day' : `Every ${m.everyNDays} days`}</Txt>
          <Button small kind="secondary" label="+" hint="More days apart" disabled={m.everyNDays >= 365} onPress={() => onChange({ everyNDays: m.everyNDays + 1 })} />
        </Row>
      )}
      {m.schedule === 'weekly' && (
        <Row>
          {WEEKDAYS.map((name, day) => {
            const selected = m.weekdays.includes(day);
            return (
              <Chip
                key={name}
                label={name.slice(0, 3)}
                hint={name}
                selected={selected}
                onPress={() => onChange({ weekdays: selected ? m.weekdays.filter((d) => d !== day) : [...m.weekdays, day].sort() })}
              />
            );
          })}
        </Row>
      )}
      {m.schedule !== 'as_needed' && (
        <>
          <Txt kind="small" color="muted">
            Times to take it
          </Txt>
          {m.times.map((time) => (
            <Row key={time}>
              <Picker mode="time" value={time} onPick={(next) => setTimes(m.times.map((t) => (t === time ? next : t)))}>
                {(open) => <Chip label={formatTime(time)} hint={`Change ${formatTime(time)}`} onPress={open} />}
              </Picker>
              <Button small kind="plain" label="Remove" hint={`Remove ${formatTime(time)}`} onPress={() => setTimes(m.times.filter((t) => t !== time))} />
            </Row>
          ))}
          <Picker mode="time" value="" onPick={(time) => setTimes([...m.times, time])}>
            {(open) => <Button small kind="secondary" label="Add a time" onPress={open} />}
          </Picker>
          <DateTimeField label="First day" mode="date" value={m.startDate} empty="" required onChange={(d) => d && onChange({ startDate: d })} />
          <DateTimeField label="Last day" mode="date" value={m.endDate} empty="No end date" onChange={(endDate) => onChange({ endDate })} />
          <ReminderSwitch value={m.remindersOn} onChange={(remindersOn) => onChange({ remindersOn })} />
        </>
      )}
      <Button small kind="plain" label="Remove this medicine" onPress={onRemove} />
    </Card>
  );
}

export function ReminderSwitch({ value, onChange }: { value: boolean; onChange(value: boolean): void }) {
  const theme = useTheme();
  return (
    <View style={styles.switch}>
      <Txt>Remind me</Txt>
      <Switch accessibilityLabel="Remind me" value={value} onValueChange={onChange} trackColor={{ true: theme.primary }} />
    </View>
  );
}

const styles = StyleSheet.create({
  pair: { flexDirection: 'row', gap: 10 },
  half: { flex: 1 },
  switch: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', minHeight: 44 },
});
