import Ionicons from '@expo/vector-icons/Ionicons';
import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { AnnouncementChat } from '@/components/announcement-chat';
import { Avatar } from '@/components/avatar';
import { Card } from '@/components/ui';
import { accentFor, colors, onAccent, radius, themed } from '@/constants/theme';
import type { Announcement } from '@/lib/data';

/** "Nov 29 · 3:15 PM" (with the year when it isn’t this year) */
function postedDate(iso: string) {
  const d = new Date(iso);
  const sameYear = d.getFullYear() === new Date().getFullYear();
  return `${d.toLocaleDateString('en-US', sameYear ? { month: 'short', day: 'numeric' } : { month: 'short', day: 'numeric', year: 'numeric' })} · ${d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })}`;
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

/**
 * An instructor's announcement: who posted it and when, the class, the title and message, then the
 * date posted and the class's Messages. The newest one is outlined in green; unread ones get NEW.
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
  /** "latest": the newest one (green outline + LATEST); "new": not seen yet (NEW). */
  highlight?: 'latest' | 'new';
  /** The latest one not read yet: also gets the NEW tag. */
  unread?: boolean;
  /** Class tag and side stripe in the class's own colour (students' feed). */
  colored?: boolean;
}) {
  const [discussionOpen, setDiscussionOpen] = useState(discussionInitiallyOpen);
  const name = a.author_name?.trim() || fallbackName;
  const cls = classLabel ?? (a.class ? [a.class.code, a.class.section].filter(Boolean).join(' · ') : '');
  const accent = a.class?.code ? accentFor(a.class.code) : colors.primary;
  const latest = highlight === 'latest';
  const isNew = highlight === 'new' || (latest && unread);

  return (
    <Card style={[styles.card, latest && styles.cardLatest, colored ? { borderLeftWidth: 4, borderLeftColor: accent } : null]}>
      {/* Who posted it, when, and its status. */}
      <View style={styles.head}>
        <Avatar name={name} size={40} />
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text style={styles.author} numberOfLines={1}>
            {name}
          </Text>
          <Text style={styles.sub} numberOfLines={1}>
            Instructor · {a._pending ? 'Sending…' : timeAgo(a.created_at)}
          </Text>
        </View>
      </View>

      <View style={styles.body}>
        <View style={styles.tagRow}>
        {cls ? (
          <View style={[styles.classTag, { backgroundColor: colored ? accent : colors.primarySoft }]}>
            <Ionicons name="school-outline" size={12} color={colored ? onAccent() : colors.primary} />
            <Text style={[styles.classTagText, { color: colored ? onAccent() : colors.primary }]} numberOfLines={1}>
              {cls}
            </Text>
          </View>
        ) : null}
        <View style={styles.tags}>
          {latest ? (
            <View style={[styles.tag, styles.tagLatest]}>
              <Text style={[styles.tagText, { color: colors.onPrimary }]}>LATEST</Text>
            </View>
          ) : null}
          {isNew && !a._pending ? (
            <View style={[styles.tag, styles.tagNew]} accessibilityLabel="New">
              <Text style={[styles.tagText, { color: '#1D2A23' }]}>NEW</Text>
            </View>
          ) : null}
        </View>
        </View>
        <Text style={styles.title} accessibilityRole="header">
          {a.title}
        </Text>
        {a.message ? <Text style={styles.message}>{a.message}</Text> : null}
      </View>

      {/* Posted date, and the class's Messages about this announcement. */}
      <View style={styles.foot}>
        <View style={styles.date}>
          <Ionicons name="calendar-clear-outline" size={14} color={colors.textSoft} />
          <Text style={styles.dateText} numberOfLines={1}>
            {a._pending ? 'Not sent yet' : postedDate(a.created_at)}
          </Text>
        </View>
        {!a._pending ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={discussionOpen ? 'Hide Messages' : 'Open Messages'}
            accessibilityState={{ expanded: discussionOpen }}
            onPress={() => setDiscussionOpen((open) => !open)}
            hitSlop={6}
            style={({ pressed }) => [styles.msgBtn, discussionOpen && styles.msgBtnOn, pressed && { opacity: 0.75 }]}>
            <Ionicons name={discussionOpen ? 'chatbubbles' : 'chatbubbles-outline'} size={15} color={discussionOpen ? colors.onPrimary : colors.primary} />
            <Text style={[styles.msgText, discussionOpen && { color: colors.onPrimary }]}>Messages</Text>
            <Ionicons name={discussionOpen ? 'chevron-up' : 'chevron-down'} size={14} color={discussionOpen ? colors.onPrimary : colors.primary} />
          </Pressable>
        ) : null}
      </View>
      {discussionOpen && !a._pending ? (
        <View style={styles.chat}>
          <AnnouncementChat announcementId={a.id} />
        </View>
      ) : null}
    </Card>
  );
}

const styles = themed(() =>
  StyleSheet.create({
    card: { padding: 0, gap: 0, overflow: 'hidden' },
    cardLatest: { borderWidth: 1.5, borderColor: colors.primary },
    head: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 16, paddingTop: 14, paddingBottom: 4 },
    author: { color: colors.text, fontSize: 15, fontWeight: '800' },
    sub: { color: colors.textSoft, fontSize: 12.5, fontWeight: '600', marginTop: 1 },
    tags: { flexDirection: 'row', gap: 6, alignItems: 'center' },
    tagRow: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 6 },
    tag: { paddingHorizontal: 8, paddingVertical: 3, borderRadius: radius.pill },
    tagLatest: { backgroundColor: colors.primary },
    tagNew: { backgroundColor: colors.gold },
    tagText: { fontSize: 10.5, fontWeight: '800', letterSpacing: 0.8 },
    body: { paddingHorizontal: 16, paddingTop: 10, paddingBottom: 14, gap: 8 },
    classTag: { flexDirection: 'row', alignItems: 'center', gap: 5, maxWidth: '100%', paddingHorizontal: 9, paddingVertical: 4, borderRadius: radius.pill },
    classTagText: { fontSize: 11.5, fontWeight: '800', letterSpacing: 0.3, flexShrink: 1 },
    title: { color: colors.text, fontSize: 17.5, fontWeight: '800', lineHeight: 23 },
    message: { color: colors.text, fontSize: 15, lineHeight: 22, opacity: 0.92 },
    foot: {
      flexDirection: 'row',
      alignItems: 'center',
      flexWrap: 'wrap',
      gap: 10,
      paddingHorizontal: 16,
      paddingVertical: 10,
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: colors.line,
      backgroundColor: colors.background,
    },
    date: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 6, minWidth: 140 },
    dateText: { color: colors.textSoft, fontSize: 12.5, fontWeight: '600', flexShrink: 1 },
    msgBtn: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
      paddingHorizontal: 12,
      paddingVertical: 7,
      borderRadius: radius.pill,
      borderWidth: 1,
      borderColor: colors.primary,
      backgroundColor: colors.card,
    },
    msgBtnOn: { backgroundColor: colors.primary },
    msgText: { color: colors.primary, fontSize: 13, fontWeight: '800' },
    chat: { paddingHorizontal: 16, paddingBottom: 14, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.line },
  }),
);
