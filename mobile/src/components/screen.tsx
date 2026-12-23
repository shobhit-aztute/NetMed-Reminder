import type { PropsWithChildren, ReactElement } from 'react';
import { KeyboardAvoidingView, Platform, ScrollView, StyleSheet, type RefreshControlProps } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTheme } from './theme';
import { Txt } from './ui';

interface Props extends PropsWithChildren {
  /** For screens without a navigation header. */
  title?: string;
  /** Leaves room for the tab bar. */
  tabs?: boolean;
  refreshControl?: ReactElement<RefreshControlProps>;
}

export function Screen({ title, tabs, refreshControl, children }: Props) {
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  return (
    <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={[styles.fill, { backgroundColor: theme.background }]}>
      <ScrollView
        contentInsetAdjustmentBehavior={title ? 'never' : 'automatic'}
        keyboardShouldPersistTaps="handled"
        refreshControl={refreshControl}
        contentContainerStyle={[
          styles.content,
          { paddingTop: title ? insets.top + 16 : 16, paddingBottom: insets.bottom + (tabs ? 90 : 24) },
        ]}>
        {title && <Txt kind="title">{title}</Txt>}
        {children}
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({ fill: { flex: 1 }, content: { paddingHorizontal: 16, gap: 14, flexGrow: 1 } });
