import { useMemo, useState } from 'react'
import { FlatList, KeyboardAvoidingView, Modal, Platform, Pressable, StyleSheet, Text, View } from 'react-native'
import { MaterialCommunityIcons } from '@expo/vector-icons'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import type { Client } from '../../shared/domain/types'
import { formatPhoneForDisplay } from '../../shared/format/phone'
import { useTheme, useThemeStyles } from '../../shared/ui/ThemeProvider'
import { radius, spacing, typography, type Palette } from '../../shared/ui/theme'
import { CompactField } from '../../shared/ui/CompactField'
import { clientDisplayName, clientMatchesQuery } from './clientSearch'

export const ClientPickerField = ({
  client, value, onSelect, onEdit, onClear, onRemove, testID,
}: {
  client?: Client
  value: string
  onSelect: () => void
  onEdit?: (clientId: string) => void
  onClear?: () => void
  onRemove?: () => void
  testID: string
}) => {
  const styles = useThemeStyles(createStyles)
  const { palette } = useTheme()
  const title = client ? clientDisplayName(client) : value ? 'Клиент недоступен' : 'Выбрать клиента'
  const phone = formatPhoneForDisplay(client?.phone)
  const subtitle = phone === title ? '' : phone
  return (
    <View style={styles.fieldRow} testID={testID}>
      <Pressable accessibilityRole="button" accessibilityLabel={subtitle ? `${title}, ${subtitle}` : title}
        accessibilityHint={value ? 'Выбрать другого клиента' : undefined}
        onPress={onSelect} style={({ pressed }) => [styles.fieldControl, pressed && styles.pressed]}
        testID={`${testID}-select`}>
        <MaterialCommunityIcons name="account-outline" color={palette.cardMuted} size={20} />
        <View style={styles.fieldCopy}>
          <Text style={styles.name} testID={`${testID}-value`}>{title}</Text>
          {subtitle ? <Text style={styles.meta}>{subtitle}</Text> : null}
        </View>
        <MaterialCommunityIcons name="chevron-right" color={palette.cardMuted} size={20} />
      </Pressable>
      {client && onEdit ? (
        <Pressable accessibilityRole="button" accessibilityLabel="Редактировать клиента"
          onPress={() => onEdit(client._id)} style={({ pressed }) => [styles.iconButton, pressed && styles.pressed]}>
          <MaterialCommunityIcons name="pencil-outline" size={19} color={palette.notice.warning.text} />
        </Pressable>
      ) : null}
      {value && onClear ? (
        <Pressable accessibilityRole="button" accessibilityLabel="Очистить выбор клиента"
          onPress={onClear} style={({ pressed }) => [styles.iconButton, pressed && styles.pressed]}>
          <MaterialCommunityIcons name="eraser" size={19} color={palette.notice.danger.text} />
        </Pressable>
      ) : null}
      {onRemove ? (
        <Pressable accessibilityRole="button" accessibilityLabel="Удалить контакт"
          onPress={onRemove} style={({ pressed }) => [styles.iconButton, pressed && styles.pressed]}
          testID={`${testID}-remove`}>
          <MaterialCommunityIcons name="trash-can-outline" size={19} color={palette.notice.danger.text} />
        </Pressable>
      ) : null}
    </View>
  )
}

export const EventClientPicker = ({ clients, excludedIds, value, onSelect, onClose, onCreate, testID }: {
  clients: Client[]
  excludedIds: ReadonlySet<string>
  value: string
  onSelect: (clientId: string) => void
  onClose: () => void
  onCreate?: () => void
  testID: string
}) => {
  const styles = useThemeStyles(createStyles)
  const { palette } = useTheme()
  const insets = useSafeAreaInsets()
  const [query, setQuery] = useState('')
  const options = useMemo(() => clients.filter(({ _id }) => !excludedIds.has(_id))
    .map((client) => ({ client, name: clientDisplayName(client) }))
    .sort((left, right) => left.name.localeCompare(right.name, 'ru')), [clients, excludedIds])
  const matches = useMemo(() => {
    const needle = query.trim()
    return needle ? options.filter(({ client }) => clientMatchesQuery(client, needle)) : options
  }, [options, query])

  return (
    <Modal visible transparent={false} animationType="none" onRequestClose={onClose}
      statusBarTranslucent navigationBarTranslucent>
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={styles.picker}>
        <View accessibilityViewIsModal style={[styles.pickerContent, {
          paddingTop: insets.top + spacing.sm, paddingBottom: insets.bottom,
          paddingLeft: insets.left + spacing.lg, paddingRight: insets.right + spacing.lg,
        }]}>
          <View style={styles.pickerHeader}>
            <Text accessibilityRole="header" style={styles.pickerTitle}>Выбор клиента</Text>
            <Pressable accessibilityRole="button" accessibilityLabel="Закрыть выбор клиента" onPress={onClose}
              style={({ pressed }) => [styles.iconButton, pressed && styles.pressed]}>
              <MaterialCommunityIcons name="close" size={22} color={palette.cardMuted} />
            </Pressable>
          </View>
          <CompactField label="Поиск клиента" search autoCorrect={false} placeholder="Имя, телефон или соцсеть"
            value={query} onChangeText={setQuery} testID={`${testID}-search`} />
          <FlatList style={styles.results} keyboardShouldPersistTaps="handled" data={matches}
            keyExtractor={({ client }) => client._id}
            ListEmptyComponent={<Text style={styles.empty}>{query.trim() ? 'Ничего не найдено' : 'Нет доступных клиентов'}</Text>}
            renderItem={({ item: { client, name } }) => {
              const selected = value === client._id
              const phone = formatPhoneForDisplay(client.phone)
              return <Pressable accessibilityRole="button" accessibilityState={{ selected }}
                accessibilityLabel={phone && phone !== name ? `${name}, ${phone}` : name}
                onPress={() => onSelect(client._id)}
                style={({ pressed }) => [styles.option, selected && styles.selected, pressed && styles.pressed]}
                testID={`${testID}-option-${client._id}`}>
                <View style={styles.fieldCopy}>
                  <Text style={styles.name}>{name}</Text>
                  {phone && phone !== name ? <Text style={styles.meta}>{phone}</Text> : null}
                </View>
                {selected ? <MaterialCommunityIcons name="check" size={20} color={palette.selectionText} /> : null}
              </Pressable>
            }} />
          {onCreate ? <Pressable testID={`${testID}-create`} accessibilityRole="button"
            accessibilityLabel="Новый клиент" onPress={onCreate}
            style={({ pressed }) => [styles.create, pressed && styles.pressed]}>
            <MaterialCommunityIcons name="account-plus-outline" size={20} color={palette.selectionText} />
            <Text style={[styles.name, { color: palette.selectionText }]}>Новый клиент</Text>
          </Pressable> : null}
        </View>
      </KeyboardAvoidingView>
    </Modal>
  )
}

const createStyles = (palette: Palette) => StyleSheet.create({
  fieldRow: { alignItems: 'center', flexDirection: 'row', gap: spacing.xs },
  fieldControl: {
    alignItems: 'center', backgroundColor: palette.surface, borderColor: palette.border, borderRadius: radius.sm,
    borderWidth: 1, flex: 1, flexDirection: 'row', gap: spacing.sm, minHeight: 48, minWidth: 0,
    paddingHorizontal: spacing.sm, paddingVertical: spacing.sm,
  },
  fieldCopy: { flex: 1, gap: 2, minWidth: 0 },
  name: { color: palette.text, fontFamily: typography.fontFamily, fontSize: 15, fontWeight: '600' },
  meta: { color: palette.cardMuted, fontFamily: typography.fontFamily, fontSize: 13 },
  iconButton: { alignItems: 'center', borderRadius: radius.sm, justifyContent: 'center', minHeight: 48, minWidth: 48 },
  pressed: { backgroundColor: palette.rowPressed },
  create: { minHeight: 48, borderRadius: radius.sm, flexDirection: 'row', alignItems: 'center',
    justifyContent: 'center', gap: spacing.sm, backgroundColor: palette.rowSelected, marginBottom: spacing.sm },
  picker: { backgroundColor: palette.canvas, flex: 1 },
  pickerContent: { alignSelf: 'center', flex: 1, gap: spacing.md, maxWidth: 620, width: '100%' },
  pickerHeader: { alignItems: 'center', flexDirection: 'row', gap: spacing.sm, justifyContent: 'space-between' },
  pickerTitle: { color: palette.text, flexShrink: 1, fontFamily: typography.fontFamily, fontSize: 20, fontWeight: '700' },
  results: { backgroundColor: palette.surface, borderColor: palette.border, borderRadius: radius.sm, borderWidth: 1, flex: 1 },
  option: {
    alignItems: 'center', borderBottomColor: palette.border, borderBottomWidth: StyleSheet.hairlineWidth, flexDirection: 'row',
    gap: spacing.md, minHeight: 56, paddingHorizontal: spacing.md, paddingVertical: spacing.sm,
  },
  selected: { backgroundColor: palette.rowSelected },
  empty: { color: palette.cardMuted, fontFamily: typography.fontFamily, padding: spacing.md },
})
