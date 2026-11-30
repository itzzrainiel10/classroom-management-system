/**
 * The app's own "react-native": everything from react-native, except that Text and TextInput limit
 * how much the PHONE's font-size setting (Settings → Display → Font size) can enlarge text.
 *
 * Without a limit, a phone set to a large font made every label 1.3–2× bigger, so buttons, cards
 * and the tab bar overflowed and the app looked different on every phone. Now text grows at most
 * MAX_FONT_SCALE times; people who need bigger text use the app's own Accessibility text size
 * (Settings in the app), which the layouts are designed for.
 *
 * metro.config.js points every `import … from 'react-native'` inside src/ here, so no screen has
 * to change. A screen can still pass its own maxFontSizeMultiplier / allowFontScaling.
 */
import { forwardRef, type ComponentRef } from 'react';
import { StyleSheet, Text as RNText, TextInput as RNTextInput, type TextInputProps, type TextProps, type TextStyle } from 'react-native';

export * from 'react-native';

/** Most the phone's font setting may enlarge text (1 = not at all). */
export const MAX_FONT_SCALE = 1.15;

export const Text = forwardRef<ComponentRef<typeof RNText>, TextProps>(function Text(props, ref) {
  return <RNText maxFontSizeMultiplier={MAX_FONT_SCALE} {...props} ref={ref} />;
}) as unknown as typeof RNText;

/**
 * Some Android phones ignore a TextInput's `paddingHorizontal` / `padding` on the sides, so the text
 * sat right against the border. Spelling it out as paddingLeft / paddingRight is honoured everywhere.
 */
function sidePadding(style: TextInputProps['style']): TextInputProps['style'] {
  const s = StyleSheet.flatten(style) as TextStyle | undefined;
  if (!s) return style;
  const side = s.paddingHorizontal ?? s.padding;
  if (side == null) return style;
  return [style, { paddingLeft: s.paddingLeft ?? s.paddingStart ?? side, paddingRight: s.paddingRight ?? s.paddingEnd ?? side }];
}

const CappedTextInput = forwardRef<ComponentRef<typeof RNTextInput>, TextInputProps>(function TextInput(props, ref) {
  return <RNTextInput maxFontSizeMultiplier={MAX_FONT_SCALE} {...props} style={sidePadding(props.style)} ref={ref} />;
});
// Keep TextInput's static helpers (e.g. TextInput.State.currentlyFocusedInput, used by Screen).
export const TextInput = Object.assign(CappedTextInput, { State: RNTextInput.State }) as unknown as typeof RNTextInput;
