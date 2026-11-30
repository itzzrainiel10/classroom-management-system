/**
 * The app's own "react-native": everything from react-native, except that Text and TextInput limit
 * how much the PHONE's font-size setting (Settings → Display → Font size) can enlarge text.
 *
 * Without a limit, a phone set to a large font made every label 1.3–2× bigger, so buttons, cards
 * and the tab bar overflowed and the app looked different on every phone. Now text grows at most
 * MAX_FONT_SCALE times; people who need bigger text use the app's own Accessibility text size.
 *
 * metro.config.js points every `import … from 'react-native'` inside src/ here, so no screen has
 * to change. A screen can still pass its own maxFontSizeMultiplier / allowFontScaling.
 *
 * Plain CommonJS on purpose: every other export is a LAZY getter onto react-native. An
 * `export * from 'react-native'` read every export at start-up, including deprecated ones such as
 * PushNotificationIOS whose native module doesn't exist in Expo Go on iPhone, and crashed the app.
 */
const React = require('react');
const RN = require('react-native');

/** Most the phone's font setting may enlarge text (1 = not at all). */
const MAX_FONT_SCALE = 1.15;

/**
 * Some Android phones ignore a TextInput's `paddingHorizontal` / `padding` on the sides, so the text
 * sat right against the border. Spelling it out as paddingLeft / paddingRight is honoured everywhere.
 */
function sidePadding(style) {
  const s = RN.StyleSheet.flatten(style);
  if (!s) return style;
  const side = s.paddingHorizontal ?? s.padding;
  if (side == null) return style;
  return [style, { paddingLeft: s.paddingLeft ?? s.paddingStart ?? side, paddingRight: s.paddingRight ?? s.paddingEnd ?? side }];
}

const Text = React.forwardRef(function Text(props, ref) {
  return React.createElement(RN.Text, { maxFontSizeMultiplier: MAX_FONT_SCALE, ...props, ref });
});

const CappedTextInput = React.forwardRef(function TextInput(props, ref) {
  return React.createElement(RN.TextInput, { maxFontSizeMultiplier: MAX_FONT_SCALE, ...props, style: sidePadding(props.style), ref });
});
// Keep TextInput's static helpers (e.g. TextInput.State.currentlyFocusedInput, used by Screen).
const TextInput = Object.assign(CappedTextInput, { State: RN.TextInput.State });

const shim = {};
for (const key of Object.keys(RN)) {
  // A getter reads react-native's export only when a screen actually uses it.
  Object.defineProperty(shim, key, { enumerable: true, configurable: true, get: () => RN[key] });
}
Object.defineProperty(shim, 'Text', { enumerable: true, value: Text });
Object.defineProperty(shim, 'TextInput', { enumerable: true, value: TextInput });
Object.defineProperty(shim, 'MAX_FONT_SCALE', { enumerable: true, value: MAX_FONT_SCALE });

module.exports = shim;
