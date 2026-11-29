import Ionicons from '@expo/vector-icons/Ionicons';
import { useEffect, useState } from 'react';
import { Alert, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import { Button, Caption, Card, H2 } from '@/components/ui';
import { colors, radius, themed } from '@/constants/theme';
import { chooseMySection, fetchSections, type SectionOption } from '@/lib/data';

/** Loads the section list (works before sign-in). */
export function useSections() {
  const [sections, setSections] = useState<SectionOption[] | null>(null);
  const [error, setError] = useState(false);
  useEffect(() => {
    fetchSections()
      .then(setSections)
      .catch(() => setError(true));
  }, []);
  return { sections, error };
}

/** A section's program in capitals ("bsit " → "BSIT"); '' when the section has none. */
const programOf = (s: SectionOption) => (s.program ?? '').trim().toUpperCase();

/** A compact, scrollable program → year → section dropdown for sign-up. */
export function SectionDropdown({ sections, value, onChange }: { sections: SectionOption[]; value: string | null; onChange: (id: string | null) => void }) {
  const selected = sections.find((s) => s.id === value);
  // Program / course first (from the sections' programs, e.g. BSIT), then year level, then section.
  const programs = [...new Set(sections.map((s) => programOf(s)).filter(Boolean))].sort();
  const needsProgram = programs.length > 0;
  const [program, setProgram] = useState<string | null>(selected ? programOf(selected) || null : null);
  const [programOpen, setProgramOpen] = useState(false);
  const inProgram = needsProgram ? (program === null ? [] : sections.filter((s) => !programOf(s) || programOf(s) === program)) : sections;
  const years = [...new Set(inProgram.map((s) => s.year_level))].sort((a, b) => a - b);
  const [year, setYear] = useState<number | null>(selected?.year_level ?? null);
  const [yearOpen, setYearOpen] = useState(false);
  const [sectionOpen, setSectionOpen] = useState(false);
  const yearSections = year === null ? [] : inProgram.filter((s) => s.year_level === year);
  const yearDisabled = needsProgram && program === null;

  useEffect(() => {
    if (!selected) return;
    setYear(selected.year_level);
    if (programOf(selected)) setProgram(programOf(selected));
  }, [selected?.id]);

  return (
    <View style={{ gap: 8 }}>
      {needsProgram ? (
        <>
          <Text style={styles.dropdownLabel}>Program / course</Text>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={program ?? 'Select your program or course'}
            accessibilityState={{ expanded: programOpen }}
            onPress={() => {
              setProgramOpen((v) => !v);
              setYearOpen(false);
              setSectionOpen(false);
            }}
            style={styles.dropdownTrigger}>
            <Text style={[styles.dropdownValue, program === null && styles.dropdownPlaceholder]}>{program ?? 'Select your program'}</Text>
            <Ionicons name={programOpen ? 'chevron-up' : 'chevron-down'} size={18} color={colors.textSoft} />
          </Pressable>
          {programOpen ? (
            <ScrollView style={styles.dropdownList} nestedScrollEnabled keyboardShouldPersistTaps="handled">
              {programs.map((option) => (
                <Pressable
                  key={option}
                  accessibilityRole="radio"
                  accessibilityState={{ selected: option === program }}
                  onPress={() => {
                    setProgram(option);
                    if (option !== program) {
                      setYear(null);
                      onChange(null);
                    }
                    setProgramOpen(false);
                  }}
                  style={[styles.dropdownOption, option === program && styles.dropdownOptionActive]}>
                  <Text style={styles.dropdownName}>{option}</Text>
                  {option === program ? <Ionicons name="checkmark" size={18} color={colors.primary} /> : null}
                </Pressable>
              ))}
            </ScrollView>
          ) : null}
        </>
      ) : null}

      <Text style={styles.dropdownLabel}>Year level</Text>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={yearDisabled ? 'Choose a program first' : year === null ? 'Select a year level' : `Year ${year}`}
        accessibilityState={{ disabled: yearDisabled, expanded: yearOpen }}
        disabled={yearDisabled}
        onPress={() => {
          setYearOpen((v) => !v);
          setProgramOpen(false);
          setSectionOpen(false);
        }}
        style={[styles.dropdownTrigger, yearDisabled && styles.dropdownDisabled]}>
        <Text style={[styles.dropdownValue, year === null && styles.dropdownPlaceholder]}>{yearDisabled ? 'Choose a program first' : year === null ? 'Select a year' : `Year ${year}`}</Text>
        <Ionicons name={yearOpen ? 'chevron-up' : 'chevron-down'} size={18} color={colors.textSoft} />
      </Pressable>
      {yearOpen ? (
        <ScrollView style={styles.dropdownList} nestedScrollEnabled keyboardShouldPersistTaps="handled">
          {years.map((option) => (
            <Pressable
              key={option}
              accessibilityRole="radio"
              accessibilityState={{ selected: option === year }}
              onPress={() => {
                setYear(option);
                if (selected?.year_level !== option) onChange(null);
                setYearOpen(false);
              }}
              style={[styles.dropdownOption, option === year && styles.dropdownOptionActive]}>
              <Text style={styles.dropdownName}>Year {option}</Text>
              {option === year ? <Ionicons name="checkmark" size={18} color={colors.primary} /> : null}
            </Pressable>
          ))}
        </ScrollView>
      ) : null}

      <Text style={styles.dropdownLabel}>Section</Text>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={selected ? `Section: ${selected.name}` : year === null ? 'Choose a year first' : 'Select a section'}
        accessibilityState={{ disabled: year === null, expanded: sectionOpen }}
        disabled={year === null}
        onPress={() => {
          setSectionOpen((v) => !v);
          setYearOpen(false);
          setProgramOpen(false);
        }}
        style={[styles.dropdownTrigger, year === null && styles.dropdownDisabled]}>
        <Text style={[styles.dropdownValue, !selected && styles.dropdownPlaceholder]}>{selected?.name ?? (year === null ? 'Choose a year first' : 'Select a section')}</Text>
        <Ionicons name={sectionOpen ? 'chevron-up' : 'chevron-down'} size={18} color={colors.textSoft} />
      </Pressable>
      {sectionOpen ? (
        <ScrollView style={styles.dropdownList} nestedScrollEnabled keyboardShouldPersistTaps="handled">
          {yearSections.map((s) => {
            const active = s.id === value;
            return (
              <Pressable
                key={s.id}
                accessibilityRole="radio"
                accessibilityState={{ selected: active }}
                onPress={() => {
                  onChange(s.id);
                  setSectionOpen(false);
                }}
                style={[styles.dropdownOption, active && styles.dropdownOptionActive]}>
                <View style={{ flex: 1 }}>
                  <Text style={styles.dropdownName}>{s.name}</Text>
                  {s.program ? <Text style={styles.dropdownDetail}>{s.program}</Text> : null}
                </View>
                {active ? <Ionicons name="checkmark" size={18} color={colors.primary} /> : null}
              </Pressable>
            );
          })}
        </ScrollView>
      ) : null}
    </View>
  );
}

/** A section-only dropdown for forms that already collect year level separately. */
export function SectionSelect({ sections, value, onChange }: { sections: SectionOption[]; value: string | null; onChange: (id: string) => void }) {
  const selected = sections.find((s) => s.id === value);
  const [open, setOpen] = useState(false);

  return (
    <View>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={selected ? `Section: ${selected.name}` : 'Select a section'}
        accessibilityState={{ expanded: open }}
        onPress={() => setOpen((v) => !v)}
        style={styles.dropdownTrigger}>
        <Text style={[styles.dropdownValue, !selected && styles.dropdownPlaceholder]}>{selected?.name ?? 'Select a section'}</Text>
        <Ionicons name={open ? 'chevron-up' : 'chevron-down'} size={18} color={colors.textSoft} />
      </Pressable>
      {open ? (
        <ScrollView style={styles.dropdownList} nestedScrollEnabled keyboardShouldPersistTaps="handled">
          {sections.map((s) => {
            const active = s.id === value;
            return (
              <Pressable
                key={s.id}
                accessibilityRole="radio"
                accessibilityState={{ selected: active }}
                onPress={() => {
                  onChange(s.id);
                  setOpen(false);
                }}
                style={[styles.dropdownOption, active && styles.dropdownOptionActive]}>
                <View style={{ flex: 1 }}>
                  <Text style={styles.dropdownName}>{s.name}</Text>
                  {s.program ? <Text style={styles.dropdownDetail}>{s.program}</Text> : null}
                </View>
                {active ? <Ionicons name="checkmark" size={18} color={colors.primary} /> : null}
              </Pressable>
            );
          })}
        </ScrollView>
      ) : null}
    </View>
  );
}

/** Sections grouped by year level, as tappable chips. */
export function SectionPicker({ sections, value, onChange }: { sections: SectionOption[]; value: string | null; onChange: (id: string) => void }) {
  const programs = [...new Set(sections.map((s) => programOf(s)).filter(Boolean))].sort();
  const picked = sections.find((s) => s.id === value);
  const [program, setProgram] = useState<string | null>(picked ? programOf(picked) || null : programs.length === 1 ? programs[0] : null);
  const shown = programs.length ? (program === null ? [] : sections.filter((s) => !programOf(s) || programOf(s) === program)) : sections;
  const years = [...new Set(shown.map((s) => s.year_level))].sort();
  return (
    <View style={{ gap: 10 }}>
      {programs.length ? (
        <View style={{ gap: 6 }}>
          <Text style={styles.year}>PROGRAM / COURSE</Text>
          <View style={styles.wrap}>
            {programs.map((p) => {
              const on = program === p;
              return (
                <Pressable key={p} onPress={() => setProgram(p)} accessibilityRole="radio" accessibilityState={{ selected: on }} style={[styles.chip, on && styles.chipOn]}>
                  <Text style={[styles.chipText, on && { color: colors.onPrimary }]}>{p}</Text>
                </Pressable>
              );
            })}
          </View>
          {program === null ? <Caption>Choose your program to see its sections.</Caption> : null}
        </View>
      ) : null}
      {years.map((y) => (
        <View key={y} style={{ gap: 6 }}>
          <Text style={styles.year}>YEAR {y}</Text>
          <View style={styles.wrap}>
            {shown
              .filter((s) => s.year_level === y)
              .map((s) => {
                const on = value === s.id;
                return (
                  <Pressable key={s.id} onPress={() => onChange(s.id)} accessibilityRole="radio" accessibilityState={{ selected: on }} style={[styles.chip, on && styles.chipOn]}>
                    <Text style={[styles.chipText, on && { color: colors.onPrimary }]}>{s.name}</Text>
                  </Pressable>
                );
              })}
          </View>
        </View>
      ))}
    </View>
  );
}

/** Shown to a signed-in student who has no section yet: pick it once. */
export function ChooseSectionCard({ onChosen }: { onChosen: () => void }) {
  const { sections, error } = useSections();
  const [value, setValue] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const picked = sections?.find((s) => s.id === value);

  const save = () => {
    if (!picked) return;
    Alert.alert(`Join ${picked.name}?`, 'You can choose only once. After this, only your administrator can change your section.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Join section',
        onPress: async () => {
          setBusy(true);
          try {
            await chooseMySection(picked.id);
            onChosen();
          } catch (e) {
            Alert.alert('Could not save', e instanceof Error ? e.message : 'Check your connection and try again.');
          } finally {
            setBusy(false);
          }
        },
      },
    ]);
  };

  return (
    <Card tone="gold" style={{ gap: 10 }}>
      <H2>Choose your section</H2>
      <Caption style={{ color: colors.text }}>Pick the section you belong to so you can see its class schedule and instructors.</Caption>
      {error ? <Caption style={{ color: colors.danger }}>Couldn’t load sections. Pull down to try again.</Caption> : null}
      {sections && !sections.length ? <Caption>No sections have been set up yet. Ask your administrator.</Caption> : null}
      {sections?.length ? <SectionPicker sections={sections} value={value} onChange={setValue} /> : null}
      {sections?.length ? <Button title={picked ? `Join ${picked.name}` : 'Select a section'} icon="checkmark" onPress={save} disabled={!picked} loading={busy} /> : null}
    </Card>
  );
}


const styles = themed(() => StyleSheet.create({
  year: { fontSize: 11, fontWeight: '800', letterSpacing: 1, color: colors.muted },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: { paddingHorizontal: 14, paddingVertical: 9, borderRadius: radius.pill, borderWidth: 1.5, borderColor: colors.line, backgroundColor: colors.card },
  chipOn: { backgroundColor: colors.primary, borderColor: colors.primary },
  chipText: { fontWeight: '700', color: colors.text },
  dropdownLabel: { color: colors.text, fontSize: 13, fontWeight: '700' },
  dropdownTrigger: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', minHeight: 50, paddingHorizontal: 14, borderRadius: radius.md, borderWidth: 1.5, borderColor: colors.line, backgroundColor: colors.card },
  dropdownValue: { color: colors.text, fontSize: 15, fontWeight: '600' },
  dropdownPlaceholder: { color: colors.muted, fontWeight: '500' },
  dropdownDisabled: { opacity: 0.6 },
  dropdownList: { maxHeight: 240, marginTop: 6, borderRadius: radius.md, borderWidth: 1, borderColor: colors.line, backgroundColor: colors.card },
  dropdownOption: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12, paddingHorizontal: 14, paddingVertical: 11, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.line },
  dropdownOptionActive: { backgroundColor: colors.primarySoft },
  dropdownName: { color: colors.text, fontSize: 14, fontWeight: '700' },
  dropdownDetail: { marginTop: 2, color: colors.textSoft, fontSize: 12 },
}));
