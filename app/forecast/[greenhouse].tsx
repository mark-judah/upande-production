import React, { useEffect, useMemo, useState } from 'react';
import {
  RefreshControl,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { KeyboardAwareScrollView } from 'react-native-keyboard-controller';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { getISOWeek } from 'date-fns';
import { Alert } from '@/src/components/Card';
import { Pill } from '@/src/components/Pill';
import { Spinner } from '@/src/components/Spinner';
import { useToast } from '@/src/components/Toast';
import { borderRadius, colors, fontFamily, fontSize, spacing } from '@/src/theme';
import { useHarvestingStore } from '@/src/stores/harvestingStore';
import { useProductionProjectionStore } from '@/src/stores/productionProjectionStore';
import type { ProjectionUpdateRow } from '@/src/services/production-projection';
import { ForecastDaysSheet } from '@/src/components/ForecastDaysSheet';
import { Segmented } from '@/src/components/Segmented';

const COLOUR_BG: Record<string, string> = {
  RED: '#FEE2E2', PINK: '#FCE7F3', WHITE: '#F4F4F5',
  YELLOW: '#FEF3C7', ORANGE: '#FFEDD5', PEACH: '#FFE4D6',
};
const COLOUR_FG: Record<string, string> = {
  RED: '#991B1B', PINK: '#9D174D', WHITE: '#3F3F46',
  YELLOW: '#92400E', ORANGE: '#9A3412', PEACH: '#9A3412',
};

type ViewMode = 'edit' | 'compare';

export default function ForecastGreenhouseScreen() {
  const params = useLocalSearchParams<{ greenhouse: string }>();
  const greenhouse = decodeURIComponent(String(params.greenhouse ?? ''));
  const router = useRouter();
  const { showSuccess, showError } = useToast();

  const varieties = useHarvestingStore((s) => s.varieties);
  const ghDataLoading = useHarvestingStore((s) => s.ghDataLoading);
  const loadGreenhouseData = useHarvestingStore((s) => s.loadGreenhouseData);

  const projection = useProductionProjectionStore((s) => s.projection);
  const loading = useProductionProjectionStore((s) => s.loading);
  const error = useProductionProjectionStore((s) => s.error);
  const acting = useProductionProjectionStore((s) => s.acting);
  const fetchProjection = useProductionProjectionStore((s) => s.fetch);
  const saveProjection = useProductionProjectionStore((s) => s.save);
  const clearProjection = useProductionProjectionStore((s) => s.clear);

  // the current year; in its last 2 months (from 1 November) the next year too, to forecast ahead
  const today = new Date();
  const thisYear = today.getFullYear();
  const nextYearOpen = today.getMonth() >= 10;
  const [year, setYear] = useState(String(thisYear));
  const yearOptions = useMemo(
    () => [thisYear, ...(nextYearOpen ? [thisYear + 1] : [])].map((y) => ({ value: String(y), label: String(y) })),
    [thisYear, nextYearOpen],
  );
  // the week whose per-day breakdown is open
  const [daysWeek, setDaysWeek] = useState<{ weekNo: number; name: string; total: number } | null>(null);
  const currentWeek = useMemo(() => getISOWeek(new Date()), []);

  const [refreshing, setRefreshing] = useState(false);
  const [variety, setVariety] = useState('');
  const [viewMode, setViewMode] = useState<ViewMode>('edit');
  const [editedForecasts, setEditedForecasts] = useState<Record<string, string>>({});
  const [editedComments, setEditedComments] = useState<Record<string, string>>({});

  useEffect(() => {
    loadGreenhouseData(greenhouse);
    setVariety('');
    clearProjection();
  }, [greenhouse, loadGreenhouseData, clearProjection]);

  useEffect(() => {
    if (variety) {
      setEditedForecasts({});
      setEditedComments({});
      fetchProjection(greenhouse, variety, year);
    }
  }, [greenhouse, variety, year, fetchProjection]);

  const onRefresh = async () => {
    setRefreshing(true);
    await loadGreenhouseData(greenhouse);
    if (variety) await fetchProjection(greenhouse, variety, year);
    setRefreshing(false);
  };

  const lastWeek = useMemo(() => {
    if (!projection) return null;
    return projection.weeks.find((w) => w.weekNo === currentWeek - 1) ?? null;
  }, [projection, currentWeek]);

  const variance = useMemo(() => {
    if (!lastWeek || lastWeek.projectedQty === 0) return null;
    return ((lastWeek.actualHarvest - lastWeek.projectedQty) / lastWeek.projectedQty) * 100;
  }, [lastWeek]);

  const needsComment = viewMode === 'edit' && variance !== null && Math.abs(variance) >= 10;
  const lastWeekCommentDraft =
    lastWeek && editedComments[lastWeek.name] !== undefined
      ? editedComments[lastWeek.name]
      : lastWeek?.customComment ?? '';

  const totals = useMemo(() => {
    if (!projection) return { budget: 0, actual: 0, revised: 0 };
    return projection.weeks.reduce(
      (acc, w) => ({
        budget: acc.budget + w.projectedQty,
        actual: acc.actual + w.actualHarvest,
        revised: acc.revised + (editedForecasts[w.name] !== undefined ? Number(editedForecasts[w.name]) || 0 : w.revisedForecast),
      }),
      { budget: 0, actual: 0, revised: 0 },
    );
  }, [projection, editedForecasts]);

  const editCount = Object.keys(editedForecasts).length + Object.keys(editedComments).length;

  const onSave = async () => {
    if (!projection) return;
    // The variance comment belongs to last week's row: it only blocks a save
    // that changes last week, not revisions to the weeks ahead.
    const touchesLastWeek =
      !!lastWeek && (editedForecasts[lastWeek.name] !== undefined || editedComments[lastWeek.name] !== undefined);
    if (needsComment && touchesLastWeek && !lastWeekCommentDraft.trim()) {
      showError('A comment is required for last week (variance ≥ 10%).');
      return;
    }
    const rows: ProjectionUpdateRow[] = [];
    for (const [name, value] of Object.entries(editedForecasts)) {
      // A box cleared and left empty is not a change.
      if (value === '') continue;
      rows.push({ name, revised_forecast: Number(value) });
    }
    for (const [name, comment] of Object.entries(editedComments)) {
      const existing = rows.find((r) => r.name === name);
      if (existing) existing.custom_comment = comment;
      else rows.push({ name, custom_comment: comment });
    }
    if (rows.length === 0) {
      showError('No changes to save.');
      return;
    }
    const outcome = await saveProjection(rows);
    if (outcome.ok) {
      showSuccess(outcome.message);
      setEditedForecasts({});
      setEditedComments({});
    } else {
      showError(outcome.error);
    }
  };

  const colourBg = projection ? (COLOUR_BG[projection.colour] ?? colors.surfaceAlt) : colors.surfaceAlt;
  const colourFg = projection ? (COLOUR_FG[projection.colour] ?? colors.text) : colors.text;

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: colors.background }} edges={['top']}>
      <View style={s.header}>
        <TouchableOpacity onPress={() => router.back()} hitSlop={8} style={s.headerBtn}>
          <Ionicons name="arrow-back" size={22} color={colors.text} />
        </TouchableOpacity>
        <Text style={s.headerTitle} numberOfLines={1}>{greenhouse}</Text>
        <View style={s.headerBtn} />
      </View>

      <KeyboardAwareScrollView
        contentContainerStyle={s.scroll}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
        bottomOffset={20}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} />}
      >
        {yearOptions.length > 1 ? (
          <View style={{ marginBottom: spacing.md }}>
            <Segmented value={year} options={yearOptions} onChange={setYear} />
          </View>
        ) : null}
        {ghDataLoading ? (
          <Spinner label="Loading varieties…" />
        ) : varieties.length === 0 ? (
          <Text style={s.emptyText}>No varieties on this greenhouse</Text>
        ) : (
          <View style={s.varietyChips}>
            {varieties.map((v) => (
              <TouchableOpacity
                key={v.name}
                style={[s.varietyChip, variety === v.name && s.varietyChipActive]}
                onPress={() => setVariety(v.name)}
                activeOpacity={0.7}
              >
                <Text style={[s.varietyChipText, variety === v.name && s.varietyChipTextActive]}>{v.label}</Text>
              </TouchableOpacity>
            ))}
          </View>
        )}

        {error ? <Alert tone="danger">{error}</Alert> : null}
        {loading ? <Spinner label="Loading projection…" /> : null}
        {!loading && variety && !projection && !error ? (
          <Alert tone="info">No projection yet for this variety.</Alert>
        ) : null}

        {projection ? (
          <View style={{ marginTop: spacing.md }}>
            <View style={s.summaryRow}>
              <View style={{ flex: 1 }}>
                <Text style={s.summaryVariety}>{projection.cropVariety}</Text>
                <Text style={s.summarySub}>
                  {projection.cropType}{projection.area ? ` · ${Math.round(projection.area)} m²` : ''}
                </Text>
              </View>
              {projection.colour ? (
                <View style={[s.colourBadge, { backgroundColor: colourBg }]}>
                  <Text style={[s.colourText, { color: colourFg }]}>{projection.colour}</Text>
                </View>
              ) : null}
            </View>

            <View style={s.totals}>
              <TotalChip label="Budget" value={totals.budget} />
              <TotalChip label="Actual" value={totals.actual} />
              <TotalChip label="Revised" value={totals.revised} />
            </View>

            <View style={s.segmented}>
              {(['edit', 'compare'] as ViewMode[]).map((m) => (
                <TouchableOpacity key={m} style={[s.segItem, viewMode === m && s.segItemActive]} onPress={() => setViewMode(m)}>
                  <Text style={[s.segText, viewMode === m && s.segTextActive]}>{m === 'edit' ? 'Edit' : 'Compare'}</Text>
                </TouchableOpacity>
              ))}
            </View>

            {lastWeek && needsComment ? (
              <View style={s.varianceCard}>
                <View style={s.varianceHeader}>
                  <Ionicons
                    name={(variance ?? 0) >= 0 ? 'trending-up' : 'trending-down'}
                    size={18}
                    color={(variance ?? 0) >= 0 ? colors.success : colors.error}
                  />
                  <Text style={s.varianceTitle}>
                    Last week (W{lastWeek.weekNo}) variance {(variance ?? 0).toFixed(1)}%
                  </Text>
                </View>
                <Text style={[s.muted, { marginTop: 4 }]}>
                  A comment is required when the actual harvest deviates from the projected qty by 10% or more.
                </Text>
                <View style={{ height: spacing.md }} />
                <Text style={s.fieldLabel}>Comment (required)</Text>
                <TextInput
                  value={lastWeekCommentDraft}
                  onChangeText={(t) => setEditedComments((p) => ({ ...p, [lastWeek.name]: t }))}
                  multiline
                  numberOfLines={3}
                  placeholder="Explain the variance"
                  placeholderTextColor={colors.textMuted}
                  style={s.textarea}
                />
              </View>
            ) : null}

            <Text style={s.weeksTitle}>Weekly {viewMode === 'edit' ? 'projections' : 'comparison'}</Text>
            {projection.weeks.map((w) => {
              const isCurrent = year === String(thisYear) && w.weekNo === currentWeek;
              const edited = editedForecasts[w.name];
              // Kept as typed text, so clearing the box to type a new number
              // shows it empty instead of snapping back to the saved value.
              const revisedText = edited ?? (w.revisedForecast ? String(w.revisedForecast) : '');
              const pctOfBudget = w.projectedQty > 0 ? Math.round((w.actualHarvest / w.projectedQty) * 100) : 0;
              const weekVariance = w.actualHarvest - w.projectedQty;
              const varianceColor = weekVariance > 0 ? colors.success : weekVariance < 0 ? colors.error : colors.textMuted;

              return (
                <View key={w.name} style={[s.weekRow, isCurrent && s.weekRowCurrent]}>
                  <View style={s.weekHeader}>
                    <Text style={s.weekNo}>W{w.weekNo}</Text>
                    {isCurrent ? <Pill value="NOW" tone="success" /> : null}
                    {viewMode === 'edit' && !w.editable ? (
                      <Ionicons name="lock-closed-outline" size={14} color={colors.textMuted} />
                    ) : null}
                  </View>

                  {viewMode === 'edit' ? (
                    <View style={s.weekMetrics}>
                      <Metric icon="flag-outline" label="Budget" value={w.projectedQty} />
                      <Metric
                        icon="checkmark-circle-outline"
                        label="Actual"
                        value={w.actualHarvest}
                        hint={w.projectedQty > 0 ? `${pctOfBudget}%` : undefined}
                      />
                      <View style={{ flex: 1 }}>
                        <Text style={s.metricLabel}>Revised</Text>
                        <TextInput
                          value={revisedText}
                          editable={w.editable}
                          onChangeText={(t) =>
                            setEditedForecasts((p) => ({ ...p, [w.name]: t.replace(/[^0-9]/g, '') }))
                          }
                          keyboardType="number-pad"
                          placeholder="—"
                          placeholderTextColor={colors.textMuted}
                          style={[
                            s.revisedInput,
                            edited !== undefined && s.revisedInputEdited,
                            !w.editable && s.revisedInputLocked,
                          ]}
                        />
                        <TouchableOpacity
                          onPress={() => setDaysWeek({ weekNo: w.weekNo, name: w.name, total: Number(revisedText) || 0 })}
                          hitSlop={6}
                          style={s.perDayBtn}
                        >
                          <Ionicons name="calendar-outline" size={13} color={colors.primary} />
                          <Text style={s.perDayText}>Per day</Text>
                        </TouchableOpacity>
                      </View>
                    </View>
                  ) : (
                    <View style={s.compareRow}>
                      <View style={s.compareCell}>
                        <Text style={s.metricLabel}>Budget</Text>
                        <Text style={s.compareValue}>{Math.round(w.projectedQty).toLocaleString()}</Text>
                      </View>
                      <View style={s.compareCell}>
                        <Text style={s.metricLabel}>Actual</Text>
                        <Text style={s.compareValue}>{Math.round(w.actualHarvest).toLocaleString()}</Text>
                      </View>
                      <View style={s.compareCell}>
                        <Text style={s.metricLabel}>Variance</Text>
                        <Text style={[s.compareValue, { color: varianceColor }]}>
                          {weekVariance > 0 ? '+' : ''}{Math.round(weekVariance).toLocaleString()}
                        </Text>
                      </View>
                    </View>
                  )}
                </View>
              );
            })}

            {viewMode === 'edit' && editCount > 0 ? (
              <TouchableOpacity onPress={onSave} disabled={acting} activeOpacity={0.85} style={[s.saveBtn, acting && { opacity: 0.6 }]}>
                <Ionicons name="save-outline" size={18} color={colors.textOnPrimary} />
                <Text style={s.saveBtnText}>{acting ? 'Saving…' : `Save ${editCount} change${editCount === 1 ? '' : 's'}`}</Text>
              </TouchableOpacity>
            ) : null}
          </View>
        ) : null}
      </KeyboardAwareScrollView>
      <ForecastDaysSheet
        visible={!!daysWeek}
        onClose={() => setDaysWeek(null)}
        projectionName={projection?.name ?? ''}
        weekNo={daysWeek?.weekNo ?? null}
        weekTotal={daysWeek?.total ?? 0}
        onSaved={() => {
          // the week's revised total is now the days' sum: drop the typed value and reload
          if (daysWeek) setEditedForecasts((p) => { const n = { ...p }; delete n[daysWeek.name]; return n; });
          if (variety) fetchProjection(greenhouse, variety, year);
        }}
      />
    </SafeAreaView>
  );
}

function TotalChip({ label, value }: { label: string; value: number }) {
  return (
    <View style={s.totalChip}>
      <Text style={s.totalLabel}>{label}</Text>
      <Text style={s.totalValue}>{Math.round(value).toLocaleString()}</Text>
    </View>
  );
}

function Metric({
  icon,
  label,
  value,
  hint,
}: {
  icon: keyof typeof Ionicons.glyphMap;
  label: string;
  value: number;
  hint?: string;
}) {
  return (
    <View style={{ flex: 1 }}>
      <Text style={s.metricLabel}>{label}</Text>
      <View style={s.metricInline}>
        <Ionicons name={icon} size={14} color={colors.textMuted} />
        <Text style={s.metricValue}>{Math.round(value).toLocaleString()}</Text>
      </View>
      {hint ? <Text style={s.metricHint}>{hint}</Text> : null}
    </View>
  );
}

const s = StyleSheet.create({
  perDayBtn: { flexDirection: 'row', alignItems: 'center', gap: 4, marginTop: 6, alignSelf: 'flex-end' },
  perDayText: { fontFamily: fontFamily.semiBold, fontSize: fontSize.xs, color: colors.primary },
  header: {
    flexDirection: 'row', alignItems: 'center',
    paddingHorizontal: spacing.md, paddingVertical: spacing.sm,
    borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.border,
    backgroundColor: colors.surface,
  },
  headerBtn: { width: 36, height: 36, alignItems: 'center', justifyContent: 'center' },
  headerTitle: { flex: 1, textAlign: 'center', fontFamily: fontFamily.semiBold, fontSize: fontSize.lg, color: colors.text },
  scroll: { padding: spacing.lg, paddingBottom: spacing.xxl },

  emptyText: { fontFamily: fontFamily.regular, fontSize: fontSize.sm, color: colors.textMuted, paddingVertical: spacing.lg, textAlign: 'center' },

  varietyChips: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  varietyChip: {
    paddingHorizontal: spacing.md, paddingVertical: spacing.sm,
    borderRadius: borderRadius.full, backgroundColor: colors.surfaceAlt,
    borderWidth: 1, borderColor: colors.border,
  },
  varietyChipActive: { backgroundColor: colors.primary, borderColor: colors.primary },
  varietyChipText: { fontFamily: fontFamily.medium, fontSize: fontSize.xs, color: colors.text },
  varietyChipTextActive: { color: colors.textOnPrimary },

  summaryRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, marginTop: spacing.md },
  summaryVariety: { fontFamily: fontFamily.bold, fontSize: fontSize.lg, color: colors.text },
  summarySub: { fontFamily: fontFamily.regular, fontSize: fontSize.sm, color: colors.textSecondary, marginTop: 2 },
  colourBadge: { paddingHorizontal: spacing.sm, paddingVertical: 4, borderRadius: borderRadius.full },
  colourText: { fontFamily: fontFamily.semiBold, fontSize: fontSize.xs, letterSpacing: 0.4 },

  totals: { flexDirection: 'row', gap: spacing.sm, marginTop: spacing.md },
  totalChip: {
    flex: 1, backgroundColor: colors.surfaceAlt, borderRadius: borderRadius.md,
    paddingVertical: spacing.sm, paddingHorizontal: spacing.md,
  },
  totalLabel: { fontFamily: fontFamily.medium, fontSize: 10, color: colors.textMuted, textTransform: 'uppercase', letterSpacing: 0.3 },
  totalValue: { fontFamily: fontFamily.bold, fontSize: fontSize.lg, color: colors.text, marginTop: 2 },

  segmented: { flexDirection: 'row', backgroundColor: colors.surfaceAlt, borderRadius: borderRadius.full, padding: 2, marginTop: spacing.md },
  segItem: { flex: 1, alignItems: 'center', paddingVertical: spacing.sm, borderRadius: borderRadius.full },
  segItemActive: { backgroundColor: colors.primary },
  segText: { fontFamily: fontFamily.medium, fontSize: fontSize.sm, color: colors.textSecondary },
  segTextActive: { color: colors.textOnPrimary },

  varianceCard: { marginTop: spacing.md, padding: spacing.md, borderRadius: borderRadius.md, backgroundColor: colors.surfaceAlt },
  varianceHeader: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  varianceTitle: { fontFamily: fontFamily.semiBold, fontSize: fontSize.sm, color: colors.text },
  muted: { fontFamily: fontFamily.regular, fontSize: fontSize.sm, color: colors.textMuted },
  fieldLabel: { fontFamily: fontFamily.semiBold, fontSize: fontSize.sm, color: colors.text, marginBottom: spacing.sm },
  textarea: {
    fontFamily: fontFamily.regular, fontSize: fontSize.md, color: colors.text,
    backgroundColor: colors.background, borderRadius: borderRadius.sm,
    borderWidth: 1, borderColor: colors.border, padding: spacing.md, minHeight: 80, textAlignVertical: 'top',
  },

  weeksTitle: { fontFamily: fontFamily.semiBold, fontSize: fontSize.sm, color: colors.text, marginTop: spacing.lg, marginBottom: spacing.xs },
  weekRow: { paddingVertical: spacing.md, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border },
  weekRowCurrent: { backgroundColor: '#F0F9FF' },
  weekHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  weekNo: { fontFamily: fontFamily.semiBold, fontSize: fontSize.md, color: colors.text },
  weekMetrics: { flexDirection: 'row', gap: spacing.md, marginTop: spacing.sm },

  compareRow: { flexDirection: 'row', gap: spacing.md, marginTop: spacing.sm },
  compareCell: { flex: 1 },
  compareValue: { fontFamily: fontFamily.semiBold, fontSize: fontSize.sm, color: colors.text, marginTop: 2 },

  metricLabel: { fontFamily: fontFamily.medium, fontSize: 10, color: colors.textMuted, textTransform: 'uppercase', letterSpacing: 0.3 },
  metricInline: { flexDirection: 'row', alignItems: 'center', gap: 4, marginTop: 2 },
  metricValue: { fontFamily: fontFamily.semiBold, fontSize: fontSize.sm, color: colors.text },
  metricHint: { fontFamily: fontFamily.regular, fontSize: fontSize.xs, color: colors.textMuted, marginTop: 2 },

  revisedInput: {
    marginTop: 2, fontFamily: fontFamily.semiBold, fontSize: fontSize.sm, color: colors.text,
    backgroundColor: colors.background, borderRadius: borderRadius.sm,
    borderWidth: 1, borderColor: colors.border, paddingHorizontal: spacing.sm, paddingVertical: 6,
  },
  revisedInputLocked: { backgroundColor: colors.surfaceAlt, color: colors.textMuted },

  revisedInputEdited: { borderColor: colors.primary, backgroundColor: '#F0F9FF' },

  saveBtn: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: spacing.sm,
    backgroundColor: colors.primary, borderRadius: borderRadius.full,
    paddingVertical: spacing.md, paddingHorizontal: spacing.xl, marginTop: spacing.lg,
  },
  saveBtnText: { fontFamily: fontFamily.bold, fontSize: fontSize.md, color: colors.textOnPrimary },
});
