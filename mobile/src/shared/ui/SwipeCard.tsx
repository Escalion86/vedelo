import { useEffect, useRef, useState, type PropsWithChildren } from 'react'
import { Animated, AppState, StyleSheet, Text, View, useWindowDimensions, type GestureResponderEvent } from 'react-native'
import { MaterialCommunityIcons } from '@expo/vector-icons'
import { radius, typography } from './theme'
import { useTheme } from './ThemeProvider'

// Keep the system Back gesture at either edge. A card locks to the first axis and direction.
const gesture = { edge: 20, start: 10, ratio: 1.65, release: 64, limit: 104 }
type Direction = -1 | 1
type Start = { x: number; y: number; id: string; direction?: Direction }
type Props = PropsWithChildren<{
  id: string; edit?: () => void; right?: () => void; action?: 'delete' | 'status'
}>

// Nested controls keep their own touch target, including when a finger travels over the row.
export const protectCardControl = (e: GestureResponderEvent) => e.stopPropagation()

export function SwipeCard({ id, edit, right, action = 'delete', children }: Props) {
  const { palette } = useTheme()
  const { width, height } = useWindowDimensions()
  const origin = useRef<Start | null>(null)
  const offset = useRef(new Animated.Value(0)).current
  const [reveal, setReveal] = useState<{ side: Direction; ready: boolean } | null>(null)
  const subscription = useRef<ReturnType<typeof AppState.addEventListener> | null>(null)
  const enabledLeft = !!edit, enabledRight = !!right

  const clear = () => {
    origin.current = null
    subscription.current?.remove()
    subscription.current = null
    offset.setValue(0)
    setReveal(null)
  }
  useEffect(() => {
    clear()
    return () => { subscription.current?.remove(); origin.current = null }
  }, [id, enabledLeft, enabledRight, action, width, height])

  const start = ({ nativeEvent: e }: GestureResponderEvent) => {
    if (e.touches.length !== 1 || e.pageX < gesture.edge || e.pageX > width - gesture.edge) return clear()
    origin.current = { x: e.pageX, y: e.pageY, id: e.identifier }
  }
  const measure = ({ nativeEvent: e }: GestureResponderEvent, releasing = false) => {
    const point = origin.current
    if (!point) return
    const dx = e.pageX - point.x, dy = Math.abs(e.pageY - point.y)
    if (e.identifier !== point.id || e.touches.length > (releasing ? 0 : 1)) return clear()
    if (!point.direction && Math.max(Math.abs(dx), dy) < gesture.start) return
    const side = point.direction ?? (dx > 0 ? 1 : -1)
    const distance = dx * side
    if (distance <= 0 || distance < dy * gesture.ratio || !(side > 0 ? right : edit)) return clear()
    point.direction = side
    return { side, distance, ready: distance >= gesture.release }
  }
  const move = (e: GestureResponderEvent) => {
    const result = measure(e)
    if (!result) return
    const { side, distance, ready } = result
    offset.setValue(side * Math.min(gesture.limit, distance))
    setReveal(previous => previous?.side === side && previous.ready === ready ? previous : { side, ready })
  }
  const finish = (e: GestureResponderEvent) => {
    const result = origin.current?.direction ? measure(e, true) : null
    clear()
    if (result?.ready) (result.side > 0 ? right : edit)?.()
  }
  if (!edit && !right) return <>{children}</>
  const left = reveal?.side === -1
  const tone = left ? palette.notice.warning : action === 'status' ? palette.notice.info : palette.notice.danger
  return <View testID={`swipe-${id}`} onTouchStart={start} onTouchCancel={clear}
    onStartShouldSetResponderCapture={() => { origin.current = null; return false }}
    onMoveShouldSetResponderCapture={event => !!measure(event)}
    onResponderGrant={event => {
      subscription.current = AppState.addEventListener('change', state => { if (state !== 'active') clear() })
      move(event)
    }}
    onResponderStart={event => { if (event.nativeEvent.touches.length > 1) clear() }}
    onResponderMove={move} onResponderTerminationRequest={() => true}
    onResponderTerminate={clear} onResponderRelease={finish}
    style={reveal && styles.clip}>
    {reveal ? <View pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants"
      style={[styles.hint, { backgroundColor: tone.background, alignItems: left ? 'flex-end' : 'flex-start' }]}>
      <View style={[styles.action, { opacity: reveal.ready ? 1 : 0.65 }]}>
        <MaterialCommunityIcons color={tone.text} size={22} name={left ? 'pencil-outline' : action === 'status' ? 'sync' : 'trash-can-outline'} />
        <Text numberOfLines={1} adjustsFontSizeToFit style={[styles.label, { color: tone.text }]}>
          {left ? 'Изменить' : action === 'status' ? 'Статус' : 'Удалить'}
        </Text>
      </View>
    </View> : null}
    <Animated.View style={{ transform: [{ translateX: offset }] }}>{children}</Animated.View>
  </View>
}

const styles = StyleSheet.create({
  clip: { overflow: 'hidden', borderRadius: radius.card },
  hint: { ...StyleSheet.absoluteFillObject, justifyContent: 'center' },
  action: { width: gesture.release, alignItems: 'center', gap: 4 },
  label: { fontFamily: typography.fontFamily, fontSize: 12, fontWeight: '600' },
})
