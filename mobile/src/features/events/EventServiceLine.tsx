import { useState } from 'react'
import { Pressable, StyleSheet, Text, View, useWindowDimensions } from 'react-native'
import { protectCardControl } from '../../shared/ui/SwipeCard'
import { typography } from '../../shared/ui/theme'
import { useTheme } from '../../shared/ui/ThemeProvider'
import type { Service } from '../../shared/domain/types'

// Native layout includes the current font, scale and letter widths. Keep the longest whole prefix.
export function visibleServiceCount(width: number, labels: number[], separator: number, counter: number) {
  let used = 0, visible = 0
  for (let i = 0; i < labels.length; i++) {
    used += labels[i] + (i ? separator : 0)
    if (used > width) break
    if (i === labels.length - 1 || used + counter <= width) visible = i + 1
  }
  return visible
}

export function EventServiceLine({ services, onShow }: { services: Service[]; onShow: () => void }) {
  const { fontScale } = useWindowDimensions()
  const { palette } = useTheme()
  const labels = services.map(service => service.title?.trim()).filter((value): value is string => !!value)
  return labels.length
    ? <MeasuredLine key={JSON.stringify([labels, fontScale])} labels={labels} onShow={onShow} />
    : <Text style={[styles.text, { color: palette.cardMuted }]}>Услуга не указана</Text>
}

function MeasuredLine({ labels, onShow }: { labels: string[]; onShow: () => void }) {
  const { palette } = useTheme()
  const [width, setWidth] = useState(0)
  const [sizes, setSizes] = useState<Record<number, number>>({})
  const probes = [...labels, ' • ', ` +${labels.length}`]
  const measured = Object.keys(sizes).length === probes.length
  const count = measured && width
    ? visibleServiceCount(width, labels.map((_, i) => sizes[i]), sizes[labels.length], Math.max(34, sizes[labels.length + 1] + 14))
    : labels.length
  return <View testID="event-service-row" style={styles.row} onLayout={e => setWidth(e.nativeEvent.layout.width)}>
    {!measured ? <View style={styles.measure} pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      {probes.map((value, i) => <Text key={i} testID="event-service-width" style={styles.text} numberOfLines={1} onLayout={e => {
        const size = e.nativeEvent.layout.width
        setSizes(previous => previous[i] === size ? previous : { ...previous, [i]: size })
      }}>{value}</Text>)}
    </View> : null}
    {count > 0 ? <Text numberOfLines={1} style={[styles.text, { flexShrink: 1, color: palette.cardMuted }]}>
      {labels.slice(0, count).map((value, i) => <Text key={i}>
        {i ? <Text style={{ color: palette.serviceDot }}> • </Text> : null}{value}
      </Text>)}
    </Text> : null}
    {count < labels.length ? <Pressable onTouchStart={protectCardControl} accessibilityRole="button"
      accessibilityLabel={`Все услуги, скрыто ${labels.length - count} из ${labels.length}`}
      onPress={event => { event.stopPropagation(); onShow() }} hitSlop={6}
      style={({ pressed }) => [styles.more, { backgroundColor: pressed ? palette.secondaryPressedBackground : palette.rowSelected }]}>
      <Text style={[styles.text, { color: palette.selectionText, fontWeight: '600' }]}>+{labels.length - count}</Text>
    </Pressable> : null}
  </View>
}
const styles = StyleSheet.create({
  row: { overflow: 'hidden', flexDirection: 'row', alignItems: 'center', minHeight: 28 },
  more: { minWidth: 30, minHeight: 28, paddingHorizontal: 5, marginLeft: 4, alignItems: 'center', justifyContent: 'center', borderRadius: 8 },
  text: { fontFamily: typography.fontFamily, fontSize: 13, lineHeight: 17, fontWeight: '500' },
  measure: { position: 'absolute', flexDirection: 'row', opacity: 0, width: 10000 },
})
