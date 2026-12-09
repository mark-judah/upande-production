import React, { useEffect, useMemo, useState } from 'react';
import { StyleSheet, Text, TextInput, View } from 'react-native';
import { Sheet } from '@/src/components/Sheet';
import { Button } from '@/src/components/Button';
import { Spinner } from '@/src/components/Spinner';
import { Alert } from '@/src/components/Card';
import { useToast } from '@/src/components/Toast';
import { colors, fontFamily, fontSize, spacing, borderRadius } from '@/src/theme';
import { productionProjectionApi, type ForecastDay } from '@/src/services/production-projection';

type Props = {
  visible: boolean;
  onClose: () => void;
  projectionName: string;
  weekNo: number | null;
  /** The week's total as typed on the screen (saved or not): split over the days when none are saved yet. */
  weekTotal: number;
  /** After a save: the week's new total (the days' sum). */
  onSaved: (weekNo: number, total: number) => void;
};

const SOURCE: Record<string, string> = {
  saved: 'Saved breakdown',
  'last 4 weeks': 'Split by the last 4 weeks of harvest',
  even: 'Split evenly',
};

/** A forecast week broken down per day, Mon..Sun: each day editable, the week total is their sum. */
export function ForecastDaysSheet(props: Props) {
  const { visible, onClose, weekNo } = props;
  const [source, setSource] = useState('');
  return (
    <Sheet visible={visible} onClose={onClose} title={weekNo ? `W${weekNo} per day` : 'Per day'} subtitle={SOURCE[source] ?? ''}>
      {/* a fresh body per week opened: it starts loading, with nothing to reset */}
      {visible && weekNo ? <DaysBody key={`${props.projectionName}:${weekNo}:${props.weekTotal}`} {...props} weekNo={weekNo} onSource={setSource} /> : null}
    </Sheet>
  );
}

function DaysBody({
  onClose,
  projectionName,
  weekNo,
  weekTotal,
  onSaved,
  onSource,
}: Props & { weekNo: number; onSource: (s: string) => void }) {
  const { showSuccess, showError } = useToast();
  const [days, setDays] = useState<ForecastDay[]>([]);
  const [text, setText] = useState<string[]>([]);
  const [editable, setEditable] = useState(true);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    productionProjectionApi
      .getForecastDays(projectionName, weekNo, weekTotal)
      .then((r) => {
        if (!live) return;
        setDays(r.days);
        setText(r.days.map((d) => String(d.stems)));
        onSource(r.source);
        setEditable(r.editable);
      })
      .catch((e) => live && setError(e?.message ?? 'Could not load the days.'))
      .finally(() => live && setLoading(false));
    return () => {
      live = false;
    };
  }, [weekNo, projectionName, weekTotal, onSource]);

  const total = useMemo(() => text.reduce((t, v) => t + (Number(v) || 0), 0), [text]);

  const onSave = async () => {
    setSaving(true);
    try {
      const out = await productionProjectionApi.saveForecastDays(
        projectionName,
        weekNo,
        days.map((d, i) => ({ ...d, stems: Number(text[i]) || 0 })),
      );
      if (out.ok) {
        showSuccess(out.message || 'Saved.');
        onSaved(weekNo, out.weekTotal);
        onClose();
      } else {
        showError(out.message || 'Could not save the days.');
      }
    } catch (e) {
      showError((e as Error)?.message ?? 'Could not save the days.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      {loading ? <Spinner label="Loading days…" /> : null}
      {error ? <Alert tone="danger">{error}</Alert> : null}
      {!loading && !error
        ? days.map((d, i) => (
            <View key={d.date} style={s.row}>
              <Text style={s.day}>{d.weekday}</Text>
              <Text style={s.date}>{d.date.slice(8, 10)}/{d.date.slice(5, 7)}</Text>
              <TextInput
                value={text[i] ?? ''}
                editable={editable}
                onChangeText={(t) => setText((p) => p.map((v, j) => (j === i ? t.replace(/[^0-9]/g, '') : v)))}
                keyboardType="number-pad"
                placeholder="0"
                placeholderTextColor={colors.textMuted}
                style={[s.input, !editable && s.inputLocked]}
              />
            </View>
          ))
        : null}
      {!loading && !error ? (
        <>
          <View style={s.totalRow}>
            <Text style={s.totalLabel}>Week total</Text>
            <Text style={s.totalValue}>{total.toLocaleString()}</Text>
          </View>
          <Button
            label={editable ? (saving ? 'Saving…' : 'Save days') : 'Week is locked'}
            onPress={onSave}
            loading={saving}
            disabled={!editable || saving}
            iconLeft="save-outline"
          />
        </>
      ) : null}
    </>
  );
}

const s = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, paddingVertical: 6 },
  day: { width: 40, fontFamily: fontFamily.semiBold, fontSize: fontSize.md, color: colors.text },
  date: { width: 56, fontFamily: fontFamily.regular, fontSize: fontSize.sm, color: colors.textMuted },
  input: {
    flex: 1,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: borderRadius.md,
    paddingHorizontal: spacing.md,
    paddingVertical: 8,
    fontFamily: fontFamily.semiBold,
    fontSize: fontSize.md,
    color: colors.text,
    textAlign: 'right',
  },
  inputLocked: { backgroundColor: colors.surfaceAlt, color: colors.textMuted },
  totalRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingVertical: spacing.md,
    marginTop: spacing.sm,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.border,
  },
  totalLabel: { fontFamily: fontFamily.semiBold, fontSize: fontSize.md, color: colors.text },
  totalValue: { fontFamily: fontFamily.bold, fontSize: fontSize.lg, color: colors.text },
});
