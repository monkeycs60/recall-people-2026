import { forwardRef } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { BottomSheetBackdrop, BottomSheetModal, BottomSheetView } from '@gorhom/bottom-sheet';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTranslation } from 'react-i18next';
import { Bell, ChevronRight } from 'lucide-react-native';
import { useSheetMaxHeight } from '@/components/ui/sheetConfig';
import { BorderRadius, Colors, Fonts, Spacing } from '@/constants/theme';
import {
  FIRST_NOTE_REMINDER_DAYS,
  getFirstNoteReminderLabel,
  type FirstNoteReminderDays,
} from '@/lib/first-note-reminder';

type FirstNoteReminderSheetProps = {
  firstName: string;
  onChoose: (days: FirstNoteReminderDays) => void;
  onDismiss: () => void;
};

const renderBackdrop = (props: React.ComponentProps<typeof BottomSheetBackdrop>) => (
  <BottomSheetBackdrop {...props} disappearsOnIndex={-1} appearsOnIndex={0} />
);

export const FirstNoteReminderSheet = forwardRef<BottomSheetModal, FirstNoteReminderSheetProps>(
  ({ firstName, onChoose, onDismiss }, ref) => {
    const { t } = useTranslation();
    const insets = useSafeAreaInsets();
    const maxHeight = useSheetMaxHeight();

    const handleNotNow = () => {
      if (ref && 'current' in ref) ref.current?.dismiss();
    };

    return (
      <BottomSheetModal
        ref={ref}
        enableDynamicSizing
        maxDynamicContentSize={maxHeight}
        backdropComponent={renderBackdrop}
        backgroundStyle={{ backgroundColor: Colors.surface }}
        handleIndicatorStyle={{ backgroundColor: Colors.hairline }}
        onDismiss={onDismiss}
      >
        <BottomSheetView style={[styles.container, { paddingBottom: insets.bottom + Spacing.lg }]}>
          <View style={styles.iconWrap}>
            <Bell size={22} color={Colors.primary} strokeWidth={2.2} />
          </View>
          <Text style={styles.title}>{t('firstNoteReminder.title', { firstName })}</Text>
          <Text style={styles.description}>{t('firstNoteReminder.description')}</Text>

          <View style={styles.options}>
            {FIRST_NOTE_REMINDER_DAYS.map((days) => {
              const label = getFirstNoteReminderLabel(days);
              return (
                <Pressable
                  key={days}
                  accessibilityRole="button"
                  style={({ pressed }) => [styles.option, pressed && styles.optionPressed]}
                  onPress={() => onChoose(days)}
                >
                  <Text style={styles.optionLabel}>{t(label.key, { count: label.count })}</Text>
                  <ChevronRight size={18} color={Colors.textMuted} />
                </Pressable>
              );
            })}
          </View>

          <Pressable accessibilityRole="button" style={styles.notNow} onPress={handleNotNow}>
            <Text style={styles.notNowText}>{t('firstNoteReminder.notNow')}</Text>
          </Pressable>
        </BottomSheetView>
      </BottomSheetModal>
    );
  }
);

FirstNoteReminderSheet.displayName = 'FirstNoteReminderSheet';

const styles = StyleSheet.create({
  container: {
    backgroundColor: Colors.surface,
    paddingHorizontal: Spacing.lg,
    paddingTop: Spacing.sm,
  },
  iconWrap: {
    width: 44,
    height: 44,
    borderRadius: 22,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: Colors.primaryLight,
    marginBottom: Spacing.md,
  },
  title: {
    fontFamily: Fonts.sans.bold,
    color: Colors.textPrimary,
    fontSize: 21,
    lineHeight: 27,
  },
  description: {
    fontFamily: Fonts.sans.regular,
    color: Colors.textSecondary,
    fontSize: 15,
    lineHeight: 21,
    marginTop: Spacing.xs,
  },
  options: {
    gap: Spacing.sm,
    marginTop: Spacing.lg,
  },
  option: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    minHeight: 52,
    paddingHorizontal: Spacing.md,
    borderRadius: BorderRadius.lg,
    backgroundColor: Colors.surfaceAlt,
  },
  optionPressed: {
    opacity: 0.7,
  },
  optionLabel: {
    color: Colors.textPrimary,
    fontFamily: Fonts.sans.semibold,
    fontSize: 16,
  },
  notNow: {
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: 48,
    marginTop: Spacing.sm,
  },
  notNowText: {
    color: Colors.textSecondary,
    fontFamily: Fonts.sans.semibold,
    fontSize: 15,
  },
});
