import Ionicons from '@expo/vector-icons/Ionicons';
import { createContext, useContext, useEffect, useRef, useState, type ComponentProps, type ReactNode } from 'react';
import {
  ActivityIndicator,
  Dimensions,
  Keyboard,
  Platform,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
  type ScrollViewInstance,
  type StyleProp,
  type TextInputProps,
  type TextStyle,
  type ViewStyle,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { colors, onAccent, radius, shadow, text, themed } from '@/constants/theme';
import { phDigits, phLocal, phStored } from '@/lib/phone';
import { CONTENT_MAX, centered, useLayout } from '@/lib/responsive';

export type IconName = ComponentProps<typeof Ionicons>['name'];

/**
 * How much of the bottom of the screen the keyboard covers. On many Android phones the reported
 * keyboard height leaves out the navigation buttons under it (◁ ○ □), so a chat box raised by that
 * height stayed half hidden. The keyboard's top edge (screenY) is the same on every phone, so the
 * covered part is measured from it; the larger of the two is used so nothing ends up underneath.
 */
export function keyboardCover(end: { height: number; screenY: number }) {
  if (Platform.OS !== 'android' || !end.screenY) return end.height;
  const fromTop = Dimensions.get('screen').height - end.screenY;
  return Math.max(end.height, fromTop > 0 ? fromTop : 0);
}

/**
 * Height of the on-screen keyboard (0 when hidden). Android draws the app edge-to-edge, so the window
 * no longer shrinks for the keyboard: screens add this much space themselves.
 */
export function useKeyboardHeight() {
  const [h, setH] = useState(0);
  useEffect(() => {
    const show = Keyboard.addListener(Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow', (e) => setH(keyboardCover(e.endCoordinates)));
    const hide = Keyboard.addListener(Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide', () => setH(0));
    return () => {
      show.remove();
      hide.remove();
    };
  }, []);
  return h;
}

/** Lets a field inside a Screen (e.g. a chat box) ask to be moved up above the keyboard when tapped. */
const RevealContext = createContext<() => void>(() => {});
export const useRevealInput = () => useContext(RevealContext);

/** The page padding of the Screen around a component (smaller on small phones, bigger on tablets). */
const GutterContext = createContext(20);
/**
 * Style for a block that reaches the edges of its Screen (e.g. the green header on the home screen):
 * cancels the page padding on the sides and top, and pads its own content by the same amount.
 */
export function useBleed(): ViewStyle {
  const g = useContext(GutterContext);
  return { marginHorizontal: -g, marginTop: -g, paddingHorizontal: g };
}

/** A block that reaches the edges of its Screen (see useBleed). */
export function Bleed({ style, children }: { style?: StyleProp<ViewStyle>; children: ReactNode }) {
  return <View style={[style, useBleed()]}>{children}</View>;
}

export function Screen({
  children,
  onRefresh,
  refreshing = false,
  footer,
}: {
  children: ReactNode;
  onRefresh?: () => void;
  refreshing?: boolean;
  footer?: ReactNode;
}) {
  // iOS moves the content above the keyboard by itself (automaticallyAdjustKeyboardInsets);
  // on Android we add the keyboard's height as space, so every field can be scrolled into view.
  const kb = useKeyboardHeight();
  const androidKb = Platform.OS === 'android' ? kb : 0;
  // The phone's own bottom bar (home indicator, or Android's ◁ ○ □ buttons) is drawn over the app:
  // keep the bottom bar and the end of the page above it.
  const { bottom: safeBottom } = useSafeAreaInsets();
  // Narrower padding on small phones; on tablets / the web the content stays a centred column.
  const { gutter } = useLayout();

  // When the keyboard opens (or a field is tapped while it is open), scroll so the field being typed
  // in, e.g. a chat box, moves up to sit just above the keyboard and the bottom bar, with the
  // messages right above it.
  const scrollRef = useRef<ScrollViewInstance>(null);
  const offset = useRef(0);
  const footerH = useRef(0);
  const kbTop = useRef<number | null>(null); // top edge of the keyboard on screen
  const timers = useRef<ReturnType<typeof setTimeout>[]>([]);
  const hasFooter = !!footer;

  const revealOnce = () => {
    const input = TextInput.State.currentlyFocusedInput?.();
    if (!input || !scrollRef.current || kbTop.current === null) return;
    input.measureInWindow((_x, y, _w, h) => {
      if (kbTop.current === null) return;
      // With a bottom bar (Save, Submit…) the field must also clear the bar, which sits on the keyboard.
      const visibleBottom = hasFooter ? Math.min(kbTop.current, Dimensions.get('window').height - footerH.current) : kbTop.current;
      const over = y + h + 16 - visibleBottom;
      if (over > 1) scrollRef.current?.scrollTo({ y: offset.current + over, animated: true });
    });
  };
  const reveal = () => {
    timers.current.forEach(clearTimeout);
    // Try again while the keyboard slides up and the extra space is laid out.
    timers.current = [60, 250, 500].map((ms) => setTimeout(revealOnce, ms));
  };

  useEffect(() => {
    const show = Keyboard.addListener(Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow', (e) => {
      kbTop.current = e.endCoordinates.screenY || Dimensions.get('window').height - e.endCoordinates.height;
      reveal();
    });
    const hide = Keyboard.addListener(Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide', () => {
      kbTop.current = null;
    });
    return () => {
      show.remove();
      hide.remove();
      timers.current.forEach(clearTimeout);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <View style={{ flex: 1, backgroundColor: colors.background }}>
      <ScrollView
        ref={scrollRef}
        onScroll={(e) => {
          offset.current = e.nativeEvent.contentOffset.y;
        }}
        scrollEventThrottle={16}
        style={{ flex: 1 }}
        contentContainerStyle={[styles.screenContent, { paddingHorizontal: gutter, paddingTop: gutter }, centered(CONTENT_MAX + gutter * 2), !footer ? { paddingBottom: androidKb ? 56 + androidKb : Math.max(56, 40 + safeBottom) } : null]}
        keyboardShouldPersistTaps="handled"
        automaticallyAdjustKeyboardInsets
        contentInsetAdjustmentBehavior="automatic"
        refreshControl={onRefresh ? <RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={colors.primary} /> : undefined}>
        <GutterContext.Provider value={gutter}>
          <RevealContext.Provider value={reveal}>{children}</RevealContext.Provider>
        </GutterContext.Provider>
      </ScrollView>
      {/* The bottom bar (Save, Submit…) sits just above the keyboard while it is open. */}
      {footer ? (
        <View style={[styles.footer, { paddingBottom: kb ? kb + 12 : Math.max(16, safeBottom + 12) }]} onLayout={(e) => (footerH.current = e.nativeEvent.layout.height)}>
          <View style={centered(CONTENT_MAX)}>{footer}</View>
        </View>
      ) : null}
    </View>
  );
}

/** "CvSU / INSTRUCTOR" breadcrumb + title, as on every CMS screen. */
export function AppHeader({ crumb, title, subtitle, right }: { crumb: string; title: string; subtitle?: string; right?: ReactNode }) {
  const { compact } = useLayout();
  return (
    <View style={{ gap: 10 }}>
      <View style={styles.crumbChip}>
        <View style={styles.crumbDot} />
        <Text style={styles.crumb}>CvSU  ·  {crumb.toUpperCase()}</Text>
      </View>
      <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 12 }}>
        <View style={{ flex: 1, gap: 4 }}>
          <Text style={[text.display, compact && { fontSize: text.display.fontSize * 0.86, lineHeight: text.display.lineHeight * 0.86 }]}>{title}</Text>
          {subtitle ? <Text style={text.caption}>{subtitle}</Text> : null}
        </View>
        {right}
      </View>
    </View>
  );
}

export function Card({
  children,
  style,
  tone = 'plain',
}: {
  children: ReactNode;
  style?: StyleProp<ViewStyle>;
  tone?: 'plain' | 'primary' | 'soft' | 'gold';
}) {
  return <View style={[styles.card, tone !== 'plain' && toneStyles[tone], style]}>{children}</View>;
}

const toneStyles = themed(() => StyleSheet.create({
  primary: { backgroundColor: colors.primary, borderColor: colors.primary, ...shadow.primary },
  soft: { backgroundColor: colors.primarySoft, borderColor: colors.primarySoft, boxShadow: 'none' },
  gold: { backgroundColor: colors.goldSoft, borderColor: colors.goldLine },
}));

type TextProps = { children: ReactNode; style?: StyleProp<TextStyle>; numberOfLines?: number };
export const H1 = (p: TextProps) => <Text {...p} style={[text.h1, p.style]} />;
export const H2 = (p: TextProps) => <Text {...p} style={[text.h2, p.style]} />;
export const Body = (p: TextProps) => <Text {...p} style={[text.body, p.style]} />;
export const Caption = (p: TextProps) => <Text {...p} style={[text.caption, p.style]} />;
export const Label = (p: TextProps) => <Text {...p} style={[text.label, p.style]} />;
export const OnPrimary = (p: TextProps & { size?: 'lg' | 'sm' }) => (
  <Text {...p} style={[p.size === 'lg' ? styles.onPrimaryLg : styles.onPrimarySm, p.style]} />
);

const buttonVariants = themed(() => ({
  primary: { bg: colors.primary, fg: colors.onPrimary, border: colors.primary, lift: shadow.primary },
  gold: { bg: colors.gold, fg: colors.text, border: colors.gold, lift: shadow.sm },
  secondary: { bg: colors.card, fg: colors.text, border: colors.line, lift: shadow.sm },
  ghost: { bg: 'transparent', fg: colors.primary, border: 'transparent', lift: undefined },
  danger: { bg: colors.card, fg: colors.danger, border: colors.dangerLine, lift: undefined },
}) as const);

export function Button({
  title,
  onPress,
  variant = 'primary',
  icon,
  iconRight,
  disabled,
  loading,
  style,
  small,
}: {
  title: string;
  onPress?: () => void;
  variant?: keyof typeof buttonVariants;
  icon?: IconName;
  iconRight?: IconName;
  disabled?: boolean;
  loading?: boolean;
  style?: StyleProp<ViewStyle>;
  small?: boolean;
}) {
  const v = buttonVariants[variant];
  return (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      disabled={disabled || loading}
      style={({ pressed }) => [
        styles.button,
        small && styles.buttonSmall,
        { backgroundColor: v.bg, borderColor: v.border },
        !small && !(disabled || loading) && v.lift,
        pressed && { opacity: 0.9, transform: [{ scale: 0.985 }] },
        (disabled || loading) && { opacity: 0.5 },
        style,
      ]}>
      {loading ? (
        <ActivityIndicator color={v.fg} />
      ) : (
        <>
          {icon ? <Ionicons name={icon} size={small ? 16 : 18} color={v.fg} /> : null}
          <Text style={[styles.buttonText, small && { fontSize: 14 }, { color: v.fg }]}>{title}</Text>
          {iconRight ? <Ionicons name={iconRight} size={small ? 16 : 18} color={v.fg} /> : null}
        </>
      )}
    </Pressable>
  );
}

export function Field({ label, hint, ...props }: TextInputProps & { label: string; hint?: string }) {
  const [focused, setFocused] = useState(false);
  return (
    <View style={{ gap: 6 }}>
      <Text style={styles.fieldLabel}>{label}</Text>
      {/* The border and side padding sit on a box around the input (like the password field): some
          Android phones ignore a TextInput's own side padding, which put the text against the border. */}
      <View style={[styles.input, styles.inputBox, focused && styles.inputFocused, props.multiline && { minHeight: 96 }]}>
        <TextInput
          placeholderTextColor={colors.muted}
          {...props}
          onFocus={(e) => {
            setFocused(true);
            props.onFocus?.(e);
          }}
          onBlur={(e) => {
            setFocused(false);
            props.onBlur?.(e);
          }}
          style={[styles.inputText, props.multiline && { minHeight: 96, textAlignVertical: 'top' }, props.style]}
        />
      </View>
      {hint ? <Caption>{hint}</Caption> : null}
    </View>
  );
}

/** A password box with its own eye button to show or hide what was typed. */
export function PasswordField({ label, hint, ...props }: Omit<TextInputProps, 'secureTextEntry'> & { label: string; hint?: string }) {
  const [focused, setFocused] = useState(false);
  const [show, setShow] = useState(false);
  return (
    <View style={{ gap: 6 }}>
      <Text style={styles.fieldLabel}>{label}</Text>
      <View style={[styles.input, styles.pwBox, focused && styles.inputFocused]}>
        <TextInput
          placeholderTextColor={colors.muted}
          autoCapitalize="none"
          autoCorrect={false}
          {...props}
          secureTextEntry={!show}
          onFocus={(e) => {
            setFocused(true);
            props.onFocus?.(e);
          }}
          onBlur={(e) => {
            setFocused(false);
            props.onBlur?.(e);
          }}
          style={[styles.pwInput, props.style]}
        />
        <Pressable onPress={() => setShow((v) => !v)} hitSlop={10} accessibilityRole="button" accessibilityLabel={show ? `Hide ${label.toLowerCase()}` : `Show ${label.toLowerCase()}`}>
          <Ionicons name={show ? 'eye-off-outline' : 'eye-outline'} size={20} color={colors.textSoft} />
        </Pressable>
      </View>
      {hint ? <Caption>{hint}</Caption> : null}
    </View>
  );
}

/**
 * Philippine mobile number: a fixed "+63", then up to 10 digits starting with 9, spaced as typed
 * (917 123 4567). `value` / `onChange` use the saved form "+63 917 123 4567".
 */
export function PhoneField({ label, value, onChange, hint }: { label: string; value: string; onChange: (stored: string) => void; hint?: string }) {
  const [focused, setFocused] = useState(false);
  const digits = phDigits(value);
  return (
    <View style={{ gap: 6 }}>
      <Text style={styles.fieldLabel}>{label}</Text>
      <View style={[styles.input, styles.phoneRow, focused && styles.inputFocused]}>
        <View style={styles.phonePrefix}>
          <Text style={styles.phonePrefixText}>🇵🇭 +63</Text>
        </View>
        <TextInput
          value={phLocal(digits)}
          onChangeText={(t) => onChange(phStored(t))}
          placeholder="917 123 4567"
          placeholderTextColor={colors.muted}
          keyboardType="number-pad"
          autoComplete="tel"
          textContentType="telephoneNumber"
          maxLength={12}
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
          style={styles.phoneInput}
          accessibilityLabel={`${label}, plus 63`}
        />
      </View>
      {hint ? <Caption>{hint}</Caption> : null}
    </View>
  );
}

/** Icon that goes with each status colour, so a status never depends on colour alone. */
const PILL_ICON: Record<'muted' | 'green' | 'gold' | 'red', IconName | null> = {
  muted: null,
  green: 'checkmark-circle',
  gold: 'time',
  red: 'close-circle',
};

export function Pill({ label, tone = 'muted', icon }: { label: string; tone?: 'muted' | 'green' | 'gold' | 'red'; /** override, or null for none */ icon?: IconName | null }) {
  const t = {
    muted: { bg: colors.background, fg: colors.textSoft, border: colors.line },
    green: { bg: colors.primarySoft, fg: colors.primary, border: colors.primarySoft },
    gold: { bg: colors.goldSoft, fg: colors.goldInk, border: colors.goldSoft },
    red: { bg: colors.dangerSoft, fg: colors.danger, border: colors.dangerSoft },
  }[tone];
  return (
    <View style={[styles.pill, { backgroundColor: t.bg, borderColor: t.border, flexDirection: 'row', alignItems: 'center', gap: 4 }]} accessibilityLabel={label}>
      {(icon === undefined ? PILL_ICON[tone] : icon) ? <Ionicons name={(icon === undefined ? PILL_ICON[tone] : icon)!} size={13} color={t.fg} /> : null}
      <Text style={[styles.pillText, { color: t.fg }]}>{label}</Text>
    </View>
  );
}

/** Draft or live for students; exams are labelled. */
export function QuizStatusPill({ status, kind }: { status: 'draft' | 'published'; kind?: string }) {
  const what = kind === 'exam' ? 'Exam · ' : '';
  return status === 'draft' ? <Pill label={`${what}Draft`} tone="muted" /> : <Pill label={`${what}Published`} tone="green" />;
}

export function Stat({ label, value, style }: { label: string; value: string; style?: StyleProp<ViewStyle> }) {
  return (
    <Card style={[{ flex: 1, gap: 2, paddingVertical: 14, paddingHorizontal: 14 }, style]}>
      <Text style={styles.statValue} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.6}>
        {value}
      </Text>
      <Caption numberOfLines={1}>{label}</Caption>
    </Card>
  );
}

export function Row({ children, style }: { children: ReactNode; style?: StyleProp<ViewStyle> }) {
  return <View style={[{ flexDirection: 'row', alignItems: 'center', gap: 12 }, style]}>{children}</View>;
}

export function ListCard({ children }: { children: ReactNode }) {
  return <View style={styles.listCard}>{children}</View>;
}

export function ListItem({
  title,
  subtitle,
  right,
  icon,
  onPress,
  last,
  accent,
}: {
  title: string;
  subtitle?: string;
  right?: ReactNode;
  icon?: IconName;
  onPress?: () => void;
  last?: boolean;
  /** Colours the icon square (e.g. in the class's colour). */
  accent?: string;
}) {
  return (
    <Pressable
      onPress={onPress}
      disabled={!onPress}
      style={({ pressed }) => [styles.listItem, last && { borderBottomWidth: 0 }, pressed && { backgroundColor: colors.primarySoft }]}>
      {icon ? (
        <View style={[styles.listIcon, accent ? { backgroundColor: accent } : null]}>
          <Ionicons name={icon} size={18} color={accent ? onAccent() : colors.primary} />
        </View>
      ) : null}
      <View style={{ flex: 1, gap: 2 }}>
        <H2 numberOfLines={1}>{title}</H2>
        {subtitle ? <Caption numberOfLines={2}>{subtitle}</Caption> : null}
      </View>
      {right}
      {onPress ? <Ionicons name="chevron-forward" size={18} color={colors.muted} /> : null}
    </Pressable>
  );
}

export function Empty({ icon, title, body, children }: { icon: IconName; title: string; body: string; children?: ReactNode }) {
  return (
    <Card style={{ alignItems: 'center', paddingVertical: 28, gap: 8 }}>
      <View style={styles.emptyIcon}>
        <Ionicons name={icon} size={26} color={colors.primary} />
      </View>
      <H2 style={{ textAlign: 'center' }}>{title}</H2>
      <Caption style={{ textAlign: 'center', maxWidth: 280 }}>{body}</Caption>
      {children ? <View style={{ alignSelf: 'stretch', gap: 10, marginTop: 8 }}>{children}</View> : null}
    </Card>
  );
}

export function Segmented<T extends string | number>({
  options,
  value,
  onChange,
  small,
}: {
  options: { label: string; value: T }[];
  value: T;
  onChange: (v: T) => void;
  /** Compact version (e.g. Settings). */
  small?: boolean;
}) {
  return (
    <View style={[styles.segmented, small && styles.segmentedSmall]}>
      {options.map((o) => {
        const active = o.value === value;
        return (
          <Pressable key={String(o.value)} onPress={() => onChange(o.value)} style={[styles.segment, small && styles.segmentSmall, active && styles.segmentActive]}>
            <Text numberOfLines={1} style={[styles.segmentText, small && styles.segmentTextSmall, active && { color: colors.primary }]}>
              {o.label}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

export function ProgressBar({ value, tone = 'gold' }: { value: number; tone?: 'gold' | 'green' }) {
  const w = `${Math.max(0, Math.min(1, value)) * 100}%` as const;
  return (
    <View style={styles.track}>
      <View style={[styles.bar, { width: w, backgroundColor: tone === 'gold' ? colors.gold : colors.primary }]} />
    </View>
  );
}

/** Shown when a screen is using the copy saved on the phone. */
export function OfflineNote({ show, savedAt }: { show: boolean; savedAt: string | null }) {
  if (!show) return null;
  return (
    <View style={styles.offline}>
      <Ionicons name="cloud-offline-outline" size={16} color={colors.textSoft} />
      <Caption style={{ flex: 1 }}>
        You’re offline — showing what’s saved on this phone{savedAt ? ` (${new Date(savedAt).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })})` : ''}.
      </Caption>
    </View>
  );
}

export function Loading() {
  return (
    <View style={{ paddingVertical: 40, alignItems: 'center' }}>
      <ActivityIndicator color={colors.primary} />
    </View>
  );
}

const styles = themed(() => StyleSheet.create({
  screenContent: { padding: 20, gap: 16, paddingBottom: 56 },
  footer: { padding: 16, paddingBottom: 28, backgroundColor: colors.card, ...shadow.lg },
  crumbChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    alignSelf: 'flex-start',
    backgroundColor: colors.primarySoft,
    borderRadius: radius.pill,
    paddingHorizontal: 10,
    paddingVertical: 5,
  },
  crumbDot: { width: 6, height: 6, borderRadius: 3, backgroundColor: colors.gold },
  crumb: { fontSize: 10.5, fontWeight: '800', letterSpacing: 1.1, color: colors.primary },
  card: { backgroundColor: colors.card, borderRadius: radius.lg, padding: 16, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.line, ...shadow.sm },
  onPrimaryLg: { color: colors.onPrimary, fontSize: 26, fontWeight: '800', letterSpacing: -0.6, lineHeight: 32 },
  onPrimarySm: { color: colors.onPrimarySoft, fontSize: 14, lineHeight: 20 },
  button: {
    minHeight: 52,
    borderRadius: radius.md,
    paddingHorizontal: 20,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    borderWidth: 1,
  },
  buttonSmall: { minHeight: 40, paddingHorizontal: 14, borderRadius: radius.sm },
  buttonText: { fontSize: 16, fontWeight: '700', letterSpacing: 0.1 },
  fieldLabel: { fontSize: 13, fontWeight: '700', color: colors.text },
  input: {
    backgroundColor: colors.card,
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: radius.md,
    paddingHorizontal: 14,
    paddingVertical: 14,
    fontSize: 16,
    color: colors.text,
  },
  phoneRow: { flexDirection: 'row', alignItems: 'center', paddingVertical: 0, paddingLeft: 0, gap: 10, overflow: 'hidden' },
  phonePrefix: { alignSelf: 'stretch', justifyContent: 'center', paddingHorizontal: 12, backgroundColor: colors.primarySoft, borderRightWidth: 1, borderRightColor: colors.line },
  phonePrefixText: { color: colors.primary, fontSize: 15, fontWeight: '800' },
  phoneInput: { flex: 1, paddingVertical: 13, paddingRight: 12, fontSize: 16, color: colors.text, letterSpacing: 0.5 },
  inputFocused: { borderColor: colors.primary, boxShadow: '0px 0px 0px 3px rgba(7, 91, 57, 0.12)' },
  inputBox: { paddingVertical: 0 },
  inputText: { paddingVertical: 14, paddingHorizontal: 0, fontSize: 16, color: colors.text },
  pwBox: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 0 },
  pwInput: { flex: 1, paddingVertical: 14, fontSize: 16, color: colors.text },
  pill: { borderRadius: radius.pill, paddingHorizontal: 10, paddingVertical: 4, alignSelf: 'flex-start', borderWidth: 1 },
  pillText: { fontSize: 12, fontWeight: '700' },
  statValue: { fontSize: 26, fontWeight: '800', color: colors.primary, letterSpacing: -0.6 },
  listCard: { borderRadius: radius.lg, overflow: 'hidden', borderWidth: StyleSheet.hairlineWidth, borderColor: colors.line, backgroundColor: colors.card, ...shadow.sm },
  listItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingVertical: 14,
    paddingHorizontal: 16,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.line,
    backgroundColor: colors.card,
  },
  listIcon: { width: 40, height: 40, borderRadius: radius.md, backgroundColor: colors.primarySoft, alignItems: 'center', justifyContent: 'center' },
  emptyIcon: { width: 60, height: 60, borderRadius: radius.pill, backgroundColor: colors.primarySoft, alignItems: 'center', justifyContent: 'center', marginBottom: 4 },
  segmented: { flexDirection: 'row', backgroundColor: colors.track, borderRadius: radius.md, padding: 4, gap: 4 },
  segment: { flex: 1, paddingVertical: 10, paddingHorizontal: 4, borderRadius: radius.sm, alignItems: 'center' },
  segmentActive: { backgroundColor: colors.card, ...shadow.sm },
  segmentText: { fontSize: 14, fontWeight: '700', color: colors.textSoft },
  segmentedSmall: { padding: 3, gap: 3, borderRadius: radius.sm },
  segmentSmall: { paddingVertical: 6, borderRadius: 8 },
  segmentTextSmall: { fontSize: 12.5 },
  track: { height: 8, borderRadius: radius.pill, backgroundColor: colors.mint, overflow: 'hidden' },
  bar: { height: 8, borderRadius: radius.pill },
  offline: { flexDirection: 'row', gap: 8, alignItems: 'center', padding: 12, borderRadius: radius.md, backgroundColor: colors.goldSoft },
}));
