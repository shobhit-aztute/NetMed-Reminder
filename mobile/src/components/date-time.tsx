import DateTimePicker, { DateTimePickerAndroid } from '@react-native-community/datetimepicker';
import { useState } from 'react';
import { Modal, Platform, Pressable, StyleSheet, View } from 'react-native';
import { formatDate, formatTime, parseLocal, today, toDateString, toTimeString } from '@/lib/dates';
import { useTheme } from './theme';
import { Button, Txt } from './ui';

interface PickerProps {
  mode: 'date' | 'time';
  value: string;
  onPick(value: string): void;
  children(open: () => void): React.ReactNode;
}

/** Android shows its own dialog. iOS has no dialog, so the picker sits in a sheet with a Done button. */
export function Picker({ mode, value, onPick, children }: PickerProps) {
  const theme = useTheme();
  const [draft, setDraft] = useState<Date | null>(null);
  const initial = mode === 'date' ? parseLocal(value || today()) : parseLocal(today(), value || '09:00');
  const save = (d: Date) => onPick(mode === 'date' ? toDateString(d) : toTimeString(d));

  const open = () => {
    if (Platform.OS === 'android') DateTimePickerAndroid.open({ mode, value: initial, onValueChange: (_event, date) => save(date) });
    else setDraft(initial);
  };

  return (
    <>
      {children(open)}
      {draft && (
        <Modal transparent animationType="fade" onRequestClose={() => setDraft(null)}>
          <Pressable accessibilityLabel="Close" style={styles.shade} onPress={() => setDraft(null)} />
          <View style={[styles.sheet, { backgroundColor: theme.card }]}>
            <DateTimePicker
              mode={mode}
              display={mode === 'date' ? 'inline' : 'spinner'}
              value={draft}
              accentColor={theme.primary}
              onValueChange={(_event, date) => setDraft(date)}
            />
            <Button
              label="Done"
              onPress={() => {
                save(draft);
                setDraft(null);
              }}
            />
          </View>
        </Modal>
      )}
    </>
  );
}

interface FieldProps {
  label: string;
  mode: 'date' | 'time';
  value: string | null;
  empty: string;
  onChange(value: string | null): void;
  required?: boolean;
}

export function DateTimeField({ label, mode, value, empty, onChange, required }: FieldProps) {
  const theme = useTheme();
  const shown = value ? (mode === 'date' ? formatDate(value) : formatTime(value)) : empty;
  return (
    <View style={styles.field}>
      <Txt kind="small" color="muted">
        {label}
      </Txt>
      <View style={styles.line}>
        <Picker mode={mode} value={value ?? ''} onPick={onChange}>
          {(open) => (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`${label}: ${shown}. Change`}
              onPress={open}
              style={[styles.input, { borderColor: theme.border, backgroundColor: theme.background }]}>
              <Txt color={value ? 'text' : 'muted'}>{shown}</Txt>
            </Pressable>
          )}
        </Picker>
        {value && !required && <Button small kind="plain" label="Clear" hint={`Clear ${label}`} onPress={() => onChange(null)} />}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  shade: { flex: 1, backgroundColor: 'rgba(0,0,0,0.4)' },
  sheet: { padding: 16, paddingBottom: 36, gap: 12 },
  field: { gap: 4 },
  line: { flexDirection: 'row', alignItems: 'center' },
  input: { flex: 1, borderWidth: 1, borderRadius: 10, minHeight: 46, paddingHorizontal: 12, justifyContent: 'center' },
});
