import Ionicons from '@expo/vector-icons/Ionicons';
import { useState } from 'react';
import { Platform, Pressable, StyleSheet, Text, View } from 'react-native';

import { AnnouncementChat } from '@/components/announcement-chat';
import { Card } from '@/components/ui';
import { accentFor, colors, onAccent, radius, themed } from '@/constants/theme';
import type { Announcement } from '@/lib/data';

/** "November 29, 2026 · 3:15 PM" */
function formalDate(iso: string) {
  const d = new Date(iso);
  return `${d.toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' })} · ${d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })}`;
}

/** "Just now", "5 minutes ago", "3 hours ago", "Yesterday", "4 days ago", or the date. */
export function timeAgo(iso: string) {
  const mins = Math.floor((Date.now() - new Date(iso).getTime()) / 60000);
  if (mins < 1) return 'Just now';
  if (mins < 60) return `${mins} minute${mins === 1 ? '' : 's'} ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs} hour${hrs === 1 ? '' : 's'} ago`;
  const days = Math.floor(hrs / 24);
  if (days === 1) return 'Yesterday';
  if (days < 7) return `${days} days ago`;
  return new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
}

function Line({ label, value }: { label: string; value: string }) {
  return (
    <View style={styles.line}>
      <Text style={styles.lineLabel}>{label}</Text>
      <Text style={styles.lineValue}>{value}</Text>
    </View>
  );
}

/**
 * An instructor's announcement, laid out like an official notice:
 * heading, title, To / From / Date, the message, and the instructor's signature.
 */
export function AnnouncementCard({
  a,
  classLabel,
  fallbackName = 'Your instructor',
  discussionInitiallyOpen = false,
  highlight,
  unread = false,
  colored = false,
}: {
  a: Announcement;
  classLabel?: string;
  fallbackName?: string;
  discussionInitiallyOpen?: boolean;
  /** "latest": the newest one (green band); "new": not seen yet (gold NEW tag). */
  highlight?: 'latest' | 'new';
  /** The latest one not read yet: also gets the NEW tag. */
  unread?: boolean;
  /** Colour stripe and class tag in the class's own colour (students' feed). */
  colored?: boolean;
}) {
  const [discussionOpen, setDiscussionOpen] = useState(discussionInitiallyOpen);
  const name = a.author_name?.trim() || fallbackName;
  const cls = classLabel ?? (a.class ? [a.class.code, a.class.section].filter(Boolean).join(' · ') : '');
  const accent = colored && a.class?.code ? accentFor(a.class.code) : null;
  const latest = highlight === 'latest';
  const isNew = highlight === 'new' || (latest && unread);
  return (
    <Card style={[styles.card, latest && styles.cardLatest, accent ? { borderLeftWidth: 5, borderLeftColor: accent } : null]}>
      <View style={[styles.band, latest && styles.bandLatest]}>
        <Ionicons name={latest ? 'megaphone' : 'megaphone-outline'} size={15} color={latest ? colors.onPrimary : colors.goldInk} />
        <Text style={[styles.bandText, latest && { color: colors.onPrimary }]}>{latest ? 'LATEST ANNOUNCEMENT' : 'OFFICIAL ANNOUNCEMENT'}</Text>
        {a._pending ? (
          <Text style={styles.pending}>Sending…</Text>
        ) : isNew ? (
          <View style={[styles.newTag, latest && { backgroundColor: colors.gold }]} accessibilityLabel="New">
            <Text style={styles.newTagText}>NEW</Text>
          </View>
        ) : null}
      </View>

      <View style={styles.body}>
        {accent || !a._pending ? (
          <View style={styles.metaRow}>
            {accent && a.class?.code ? (
              <View style={[styles.classTag, { backgroundColor: accent }]}>
                <Text style={[styles.classTagText, { color: onAccent() }]}>{[a.class.code, a.class.section].filter(Boolean).join(' · ')}</Text>
              </View>
            ) : null}
            {!a._pending ? (
              <View style={styles.ago}>
                <Ionicons name="time-outline" size={13} color={latest ? colors.primary : colors.textSoft} />
                <Text style={[styles.agoText, latest && { color: colors.primary, fontWeight: '800' }]}>{timeAgo(a.created_at)}</Text>
              </View>
            ) : null}
          </View>
        ) : null}
        <Text style={styles.title} accessibilityRole="header">
          {a.title}
        </Text>

        <View style={styles.memo}>
          <Line label="To" value={cls ? `Students of ${cls}` : 'All students of this class'} />
          <Line label="From" value={`${name}, Instructor`} />
          <Line label="Date" value={a._pending ? 'Not sent yet' : formalDate(a.created_at)} />
        </View>

        {a.message ? <Text style={styles.message}>{a.message}</Text> : null}

        <View style={styles.signature}>
          <View style={styles.signLine} />
          <Text style={styles.signName}>{name}</Text>
          <Text style={styles.signRole}>Instructor{a.class?.code ? `, ${a.class.code}` : ''}</Text>
        </View>

        {!a._pending ? (
          <>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={discussionOpen ? 'Hide Messages' : 'Open Messages'}
              onPress={() => setDiscussionOpen((open) => !open)}
              style={styles.discussionToggle}>
              <Ionicons name="chatbubbles-outline" size={17} color={colors.primary} />
              <Text style={styles.discussionText}>{discussionOpen ? 'Hide Messages' : 'Messages'}</Text>
              <Ionicons name={discussionOpen ? 'chevron-up' : 'chevron-down'} size={16} color={colors.primary} />
            </Pressable>
            {discussionOpen ? <AnnouncementChat announcementId={a.id} /> : null}
          </>
        ) : null}
      </View>
    </Card>
  );
}

const serif = Platform.select({ ios: 'Georgia', android: 'serif', default: 'Georgia, "Times New Roman", serif' });

const styles = themed(() =>
  StyleSheet.create({
    card: { padding: 0, gap: 0, overflow: 'hidden' },
    cardLatest: { borderWidth: 1.5, borderColor: colors.primary },
    bandLatest: { backgroundColor: colors.primary, borderBottomColor: colors.gold },
    newTag: { paddingHorizontal: 8, paddingVertical: 2, borderRadius: radius.pill, backgroundColor: colors.gold },
    newTagText: { color: '#1D2A23', fontSize: 10.5, fontWeight: '800', letterSpacing: 1 },
    metaRow: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 8, marginBottom: -4 },
    classTag: { paddingHorizontal: 9, paddingVertical: 3, borderRadius: radius.pill },
    classTagText: { fontSize: 11.5, fontWeight: '800', letterSpacing: 0.3 },
    ago: { flexDirection: 'row', alignItems: 'center', gap: 4 },
    agoText: { fontSize: 12.5, color: colors.textSoft, fontWeight: '600' },
    band: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 7,
      paddingHorizontal: 16,
      paddingVertical: 9,
      backgroundColor: colors.goldSoft,
      borderBottomWidth: 2,
      borderBottomColor: colors.gold,
    },
    bandText: { flex: 1, color: colors.goldInk, fontSize: 11.5, fontWeight: '800', letterSpacing: 1.4 },
    pending: { color: colors.goldInk, fontSize: 11.5, fontWeight: '700' },
    body: { padding: 16, gap: 12 },
    title: { fontFamily: serif, color: colors.text, fontSize: 19, fontWeight: '700', lineHeight: 25 },
    memo: {
      gap: 4,
      paddingVertical: 10,
      borderTopWidth: StyleSheet.hairlineWidth,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderColor: colors.line,
    },
    line: { flexDirection: 'row', gap: 10 },
    lineLabel: { width: 44, color: colors.textSoft, fontSize: 12.5, fontWeight: '800', textTransform: 'uppercase', letterSpacing: 0.6 },
    lineValue: { flex: 1, color: colors.text, fontSize: 13.5 },
    message: { fontFamily: serif, color: colors.text, fontSize: 15.5, lineHeight: 24 },
    signature: { alignSelf: 'flex-end', alignItems: 'flex-end', minWidth: 150, gap: 1, marginTop: 4 },
    signLine: { alignSelf: 'stretch', height: 1, backgroundColor: colors.textSoft, marginBottom: 4, borderRadius: radius.pill },
    signName: { fontFamily: serif, color: colors.text, fontSize: 14, fontWeight: '700' },
    signRole: { color: colors.textSoft, fontSize: 12 },
    discussionToggle: { flexDirection: 'row', alignItems: 'center', gap: 7, paddingTop: 10, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.line },
    discussionText: { flex: 1, color: colors.primary, fontSize: 13, fontWeight: '700' },
  }),
);
