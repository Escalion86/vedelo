import { MaterialCommunityIcons } from '@expo/vector-icons'
import { useLayoutEffect, useRef, useState } from 'react'
import { AppState, Platform, Pressable, StyleSheet, Text, TextInput, View, type GestureResponderEvent, type TextInputProps } from 'react-native'
import { HelpLabel } from './FieldHelp'
import { useTheme, useThemeStyles } from './ThemeProvider'
import { typography, type Palette } from './theme'

type Props = Pick<TextInputProps, 'testID' | 'placeholder' | 'editable' | 'keyboardType'> & {
  label: string
  help?: string
  error?: string
  value: string
  onChangeText: (value: string) => void
  kind?: 'price' | 'money' | 'duration'
  min?: number
  max?: number
}

// All steps are whole units. Retain the decimal part verbatim, including kopecks
// and the user's separator. Never replace an invalid draft with an invented amount.
export function stepValue(value: string, delta: number, min = 0, max = Number.MAX_SAFE_INTEGER) {
  const raw = value.replace(/\s/g, '')
  const parts = /^(\d*)([.,]\d*)?$/.exec(raw)
  if (!parts) return null
  const whole = Number(parts[1])
  const next = whole + delta
  if (!Number.isSafeInteger(whole) || !Number.isSafeInteger(next)) return null
  if (next < min) return String(min)
  if (next >= max) return String(max)
  return String(next) + (parts[2] || '')
}

function StepButton({ label, increase, unit, disabled, onStep }: {
  label: string; increase: boolean; unit?: string; disabled: boolean; onStep: () => void
}) {
  const { palette } = useTheme()
  const styles = useThemeStyles(createStyles)
  const action = useRef(onStep)
  const press = useRef<{ x: number; y: number; timer?: ReturnType<typeof setTimeout>; release: () => void } | null>(null)
  const skipTap = useRef(false)
  useLayoutEffect(() => { action.current = onStep }, [onStep])

  const stop = () => {
    const active = press.current
    if (!active) return
    press.current = null
    clearTimeout(active.timer)
    active.release()
  }
  const cancel = () => { skipTap.current = true; stop() }
  useLayoutEffect(() => () => { if (press.current) cancel() }, [disabled])
  const begin = (event: GestureResponderEvent) => {
    if (disabled) return
    stop()
    skipTap.current = false
    const blur = Platform.OS === 'android' ? AppState.addEventListener('blur', cancel) : null
    const state = AppState.addEventListener('change', status => { if (status !== 'active') cancel() })
    const active = {
      x: event.nativeEvent.pageX, y: event.nativeEvent.pageY,
      release: () => { blur?.remove(); state.remove() },
    }
    press.current = active
    const tick = () => {
      if (press.current !== active) return
      skipTap.current = true
      press.current.timer = setTimeout(tick, 115)
      action.current()
    }
    press.current.timer = setTimeout(tick, 450)
  }
  return <Pressable accessibilityRole="button" accessibilityLabel={label}
    disabled={disabled} accessibilityState={{ disabled }} onPressIn={begin} onPressOut={stop}
    onTouchCancel={cancel} onTouchMove={({ nativeEvent }) => {
      const active = press.current
      if (active && Math.hypot(active.x - nativeEvent.pageX, active.y - nativeEvent.pageY) > 12) cancel()
    }}
    onPress={() => {
      stop()
      if (!skipTap.current && !disabled) action.current()
      skipTap.current = false
    }}
    style={({ pressed }) => [styles.arrow, unit && styles.duration, pressed && styles.selected, disabled && styles.disabled]}>
    <MaterialCommunityIcons name={increase ? 'arrow-up' : 'arrow-down'} size={18} color={palette.generalText} />
    {unit ? <Text style={styles.unit}>{unit}</Text> : null}
  </Pressable>
}

const moneySteps = [100, 500, 1000]
export function NumericField({ kind = 'money', help, label, error, value, onChangeText, editable = true,
  min = 0, max, ...props }: Props) {
  const [step, setStep] = useState(kind === 'price' ? 100 : 1000)
  const [focused, setFocused] = useState(false)
  const { palette } = useTheme()
  const styles = useThemeStyles(createStyles)
  const duration = kind === 'duration'
  const numeric = Number(value.replace(/\s/g, '').replace(',', '.'))
  const control = (delta: number, unit?: string) => {
    const next = stepValue(value, delta, min, max)
    const outside = Math.abs(delta) === 60 && (numeric + delta < min || numeric + delta > (max ?? Infinity))
    return <StepButton label={`${delta > 0 ? 'Увеличить' : 'Уменьшить'} на ${unit || step + ' ₽'} · ${label}`}
      increase={delta > 0} unit={unit} disabled={!editable || outside || next == null ||
        (delta < 0 ? numeric <= min : numeric >= (max ?? Infinity))}
      onStep={() => { if (next != null) onChangeText(next) }} />
  }
  return <View style={styles.wrap}>
    <HelpLabel label={label} help={help} style={styles.label} />
    <View style={[styles.input, focused && styles.focused, error && styles.error, !editable && styles.disabled]}>
      {!duration && control(-step)}
      <TextInput accessibilityLabel={label} placeholderTextColor={palette.cardMuted} keyboardAppearance={palette.mode}
        keyboardType="decimal-pad" {...props} editable={editable} accessibilityState={{ disabled: !editable }}
        value={value} onChangeText={onChangeText} style={styles.text}
        onFocus={() => setFocused(true)} onBlur={() => setFocused(false)} />
      {duration && numeric >= 60 && Number.isInteger(numeric) ?
        <Text style={styles.unit}>{Math.floor(numeric / 60)} ч {numeric % 60} мин</Text> : null}
      {!duration && control(step)}
    </View>
    {editable && <View style={styles.controls}>
      {duration ? <>
        {control(-60, '1 ч')}{control(60, '1 ч')}{control(-5, '5 мин')}{control(5, '5 мин')}
      </> : <>
        <Text style={styles.unit}>Шаг</Text>
        {moneySteps.map(amount => <Pressable key={amount} accessibilityRole="button"
          accessibilityLabel={`Шаг ${amount} ₽ · ${label}`} accessibilityState={{ selected: amount === step }}
          onPress={() => setStep(amount)} style={({ pressed }) => [styles.choice, amount === step && styles.selected, pressed && styles.pressed]}>
          <Text style={[styles.unit, amount === step && styles.activeText]}>±{amount.toLocaleString('ru-RU')} ₽</Text>
        </Pressable>)}
      </>}
    </View>}
    {error ? <Text accessibilityRole="alert" style={styles.errorText}>{error}</Text> : null}
  </View>
}

const createStyles = (p: Palette) => StyleSheet.create({
  wrap: { gap: 4 },
  label: { fontFamily: typography.fontFamily, color: p.text, fontSize: 13, fontWeight: '600' },
  input: { flexDirection: 'row', alignItems: 'center', borderRadius: 12, borderWidth: 2, borderColor: p.border, backgroundColor: p.surface, paddingHorizontal: 2 },
  text: { flex: 1, minWidth: 0, minHeight: 48, paddingVertical: 4, paddingHorizontal: 2, fontFamily: typography.fontFamily,
    fontSize: 17, fontWeight: '600', fontVariant: ['tabular-nums'], color: p.text, textAlign: 'center' },
  arrow: { minWidth: 44, minHeight: 44, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 2,
    borderRadius: 10, borderWidth: 1, borderColor: p.canvas, backgroundColor: p.canvas },
  controls: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 4 },
  duration: { flexGrow: 1, paddingHorizontal: 3 },
  choice: { minHeight: 40, flexGrow: 1, borderColor: p.border, borderWidth: 1, borderRadius: 10, paddingHorizontal: 4,
    alignItems: 'center', justifyContent: 'center' },
  selected: { backgroundColor: p.rowSelected, borderColor: p.primary },
  unit: { fontFamily: typography.fontFamily, color: p.cardMuted, fontSize: 13, paddingHorizontal: 2 },
  activeText: { color: p.selectionText, fontWeight: '600' },
  pressed: { backgroundColor: p.rowPressed },
  focused: { borderColor: p.primary },
  error: { borderColor: p.notice.danger.text },
  errorText: { color: p.notice.danger.text, fontSize: 12 },
  disabled: { opacity: 0.6 },
})
