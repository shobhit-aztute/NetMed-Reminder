import type { PropsWithChildren } from 'react';
import {
  ActivityIndicator, Pressable, StyleSheet, Text, TextInput, View, type StyleProp, type TextInputProps, type TextStyle, type ViewStyle,
} from 'react-native';
import { useTheme } from './theme';

const SIZES = {
  title: { fontSize: 28, lineHeight: 34, fontWeight: '700' },
  heading: { fontSize: 19, lineHeight: 25, fontWeight: '700' },
  strong: { fontSize: 16, lineHeight: 22, fontWeight: '600' },
  body: { fontSize: 16, lineHeight: 22 },
  small: { fontSize: 14, lineHeight: 19 },
} satisfies Record<string, TextStyle>;

interface TxtProps extends PropsWithChildren {
  kind?: keyof typeof SIZES;
  color?: keyof ReturnType<typeof useTheme>;
  style?: StyleProp<TextStyle>;
}

export function Txt({ kind = 'body', color = 'text', style, children }: TxtProps) {
  const theme = useTheme();
  const header = kind === 'title' || kind === 'heading';
  return (
    <Text accessibilityRole={header ? 'header' : undefined} style={[SIZES[kind], { color: theme[color] }, style]}>
      {children}
    </Text>
  );
}

export function Card({ children, style }: PropsWithChildren<{ style?: StyleProp<ViewStyle> }>) {
  const theme = useTheme();
  return <View style={[styles.card, { backgroundColor: theme.card, borderColor: theme.border }, style]}>{children}</View>;
}

export function Notice({ children, action }: PropsWithChildren<{ action?: { label: string; onPress(): void } }>) {
  const theme = useTheme();
  return (
    <View style={[styles.notice, { backgroundColor: theme.warningBg }]}>
      <Txt kind="small" color="warningText">
        {children}
      </Txt>
      {action && (
        <Pressable accessibilityRole="button" onPress={action.onPress} hitSlop={8} style={styles.noticeAction}>
          <Txt kind="strong" color="warningText" style={styles.underline}>
            {action.label}
          </Txt>
        </Pressable>
      )}
    </View>
  );
}

interface ButtonProps {
  label: string;
  onPress(): void;
  kind?: 'primary' | 'secondary' | 'danger' | 'plain';
  busy?: boolean;
  disabled?: boolean;
  small?: boolean;
  /** For screen readers, when the label alone doesn't say what it acts on. */
  hint?: string;
}

export function Button({ label, onPress, kind = 'primary', busy, disabled, small, hint }: ButtonProps) {
  const theme = useTheme();
  const off = busy || disabled;
  const background = { primary: theme.primary, secondary: theme.soft, danger: 'transparent', plain: 'transparent' }[kind];
  const color = ({ primary: 'onPrimary', secondary: 'text', danger: 'danger', plain: 'primary' } as const)[kind];
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={hint ?? label}
      accessibilityState={{ disabled: off, busy }}
      disabled={off}
      onPress={onPress}
      style={({ pressed }) => [
        styles.button,
        small && styles.smallButton,
        { backgroundColor: background, opacity: off ? 0.5 : pressed ? 0.75 : 1 },
        kind === 'danger' && { borderWidth: 1, borderColor: theme.danger },
      ]}>
      {busy ? <ActivityIndicator color={theme[color]} /> : <Txt kind="strong" color={color}>{label}</Txt>}
    </Pressable>
  );
}

export function Field({ label, style, ...input }: { label: string } & TextInputProps) {
  const theme = useTheme();
  return (
    <View style={styles.field}>
      <Txt kind="small" color="muted">
        {label}
      </Txt>
      <TextInput
        accessibilityLabel={label}
        placeholderTextColor={theme.muted}
        style={[
          styles.input,
          { color: theme.text, borderColor: theme.border, backgroundColor: theme.background },
          input.multiline && styles.multiline,
          style,
        ]}
        {...input}
      />
    </View>
  );
}

export function Chip({ label, selected, onPress, hint }: { label: string; selected?: boolean; onPress(): void; hint?: string }) {
  const theme = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={hint ?? label}
      accessibilityState={{ selected }}
      onPress={onPress}
      style={[styles.chip, { backgroundColor: selected ? theme.primary : theme.soft }]}>
      <Txt kind="small" color={selected ? 'onPrimary' : 'text'} style={styles.semibold}>
        {label}
      </Txt>
    </Pressable>
  );
}

export function Row({ children, style }: PropsWithChildren<{ style?: StyleProp<ViewStyle> }>) {
  return <View style={[styles.row, style]}>{children}</View>;
}

const styles = StyleSheet.create({
  card: { borderRadius: 14, borderWidth: StyleSheet.hairlineWidth, padding: 16, gap: 10 },
  notice: { borderRadius: 12, padding: 14, gap: 8 },
  noticeAction: { alignSelf: 'flex-start' },
  underline: { textDecorationLine: 'underline' },
  button: { minHeight: 50, borderRadius: 12, paddingHorizontal: 18, alignItems: 'center', justifyContent: 'center' },
  smallButton: { minHeight: 44, paddingHorizontal: 14 },
  field: { gap: 4 },
  input: { borderWidth: 1, borderRadius: 10, minHeight: 46, paddingHorizontal: 12, paddingVertical: 10, fontSize: 16 },
  multiline: { minHeight: 74, textAlignVertical: 'top' },
  chip: { minHeight: 40, borderRadius: 20, paddingHorizontal: 14, justifyContent: 'center' },
  semibold: { fontWeight: '600' },
  row: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8 },
});
