import { useRef } from 'react';
import { BackHandler, type NativeEventSubscription } from 'react-native';
import { useRouter } from 'expo-router';
import { useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import type { BottomSheetModal } from '@gorhom/bottom-sheet';
import { analytics, AnalyticsEvent } from '@/lib/analytics';
import { showSuccessToast } from '@/lib/error-handler';
import { getFirstNoteReminderEventDate, type FirstNoteReminderDays } from '@/lib/first-note-reminder';
import { queryKeys } from '@/lib/query-keys';
import { hotTopicService } from '@/services/hot-topic.service';
import { notificationService } from '@/services/notification.service';
import { formatLocalizedDate } from '@/utils/dateLocale';

type FirstNoteReminderOffer = {
  contactId: string;
  contactName: string;
  noteId: string;
};

export function useFirstNoteReminder() {
  const { t } = useTranslation();
  const router = useRouter();
  const queryClient = useQueryClient();
  const sheetRef = useRef<BottomSheetModal>(null);
  const offerRef = useRef<FirstNoteReminderOffer | null>(null);
  const isSchedulingRef = useRef(false);
  const backSubscriptionRef = useRef<NativeEventSubscription | null>(null);

  const offerReminder = (offer: FirstNoteReminderOffer) => {
    offerRef.current = offer;
    backSubscriptionRef.current = BackHandler.addEventListener('hardwareBackPress', () => {
      sheetRef.current?.dismiss();
      return true;
    });
    analytics.capture(AnalyticsEvent.FIRST_NOTE_REMINDER_OFFERED);
    sheetRef.current?.present();
  };

  const scheduleReminder = async (days: FirstNoteReminderDays) => {
    const offer = offerRef.current;
    if (!offer || isSchedulingRef.current) return;
    isSchedulingRef.current = true;

    try {
      const eventDate = getFirstNoteReminderEventDate(days);
      const title = t('firstNoteReminder.topicTitle');
      const hotTopic = await hotTopicService.create({
        contactId: offer.contactId,
        title,
        eventDate,
        sourceNoteId: offer.noteId,
        skipPostEventFollowUp: true,
      });
      const notificationId = await notificationService.scheduleEventReminder(
        hotTopic.id,
        eventDate,
        title,
        offer.contactName
      );
      analytics.capture(AnalyticsEvent.REMINDER_SET, { source: 'first_note', days_ahead: days });
      queryClient.invalidateQueries({ queryKey: queryKeys.contacts.detail(offer.contactId) });
      queryClient.invalidateQueries({ queryKey: queryKeys.hotTopics.byContact(offer.contactId) });

      const date = formatLocalizedDate(eventDate, { day: 'numeric', month: 'long' });
      showSuccessToast(
        t(notificationId ? 'firstNoteReminder.scheduled' : 'firstNoteReminder.notificationsOff', { date })
      );
    } catch (error) {
      console.error('First note reminder failed:', error);
    } finally {
      sheetRef.current?.dismiss();
    }
  };

  const openContact = () => {
    backSubscriptionRef.current?.remove();
    backSubscriptionRef.current = null;
    if (offerRef.current) router.dismissTo(`/contact/${offerRef.current.contactId}`);
  };

  return { sheetRef, offerReminder, scheduleReminder, openContact };
}
