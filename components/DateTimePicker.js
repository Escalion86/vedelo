'use client'

import { useWindowDimensionsTailwindNum } from '@helpers/useWindowDimensions'
import AccessTimeIcon from '@mui/icons-material/AccessTime'
import {
  DatePicker,
  DateTimePicker as MUIDateTimePicker,
  TimePicker,
} from '@mui/x-date-pickers'
import { AdapterDayjs } from '@mui/x-date-pickers/AdapterDayjs'
import { LocalizationProvider } from '@mui/x-date-pickers/LocalizationProvider'
import { ruRU } from '@mui/x-date-pickers/locales'
import cn from 'classnames'
import dayjs from 'dayjs'
import 'dayjs/locale/ru'
import ru from 'dayjs/locale/ru'
import CabinetIcon from './CabinetIcon'
import InputWrapper from './InputWrapper'

dayjs.locale(ru)

const CalendarIcon = () => <CabinetIcon name="date" size={18} />
const ClockIcon = () => <CabinetIcon name="clock" size={18} />
const localization = {
  dateAdapter: AdapterDayjs,
  adapterLocale: 'ru',
  localeText: ruRU.components.MuiLocalizationProvider.defaultProps.localeText,
}

const toIsoOrNull = (date) => {
  if (!date) return null
  const parsed = dayjs(date)
  if (!parsed.isValid()) return undefined
  return parsed.toISOString()
}

const DateTimePicker = ({
  label = '',
  help,
  value,
  onChange,
  required = false,
  labelClassName,
  className,
  disabled = false,
  error,
  fullWidth = false,
  defaultValue,
  noMargin,
  startWithYear = false,
  separateTime = false,
}) => {
  const widthNum = useWindowDimensionsTailwindNum()
  const pickerFieldSx = {
    '& .MuiOutlinedInput-notchedOutline': {
      borderStyle: 'none',
      outline: 'none',
      boxShadow: 'none',
    },
    '& .MuiPickersOutlinedInput-notchedOutline': {
      borderStyle: 'none',
      outline: 'none',
      boxShadow: 'none',
    },
    '& .MuiPickersOutlinedInput-root': {
      borderStyle: 'none',
      padding: 0,
      margin: 0,
      boxShadow: 'none',
    },
    '& .MuiInputBase-root': {
      minHeight: 28,
      height: 28,
      fontSize: '0.875rem',
      lineHeight: '1.25rem',
      padding: 0,
      boxSizing: 'border-box',
    },
    '& .MuiInputBase-input': {
      height: 28,
      minHeight: 28,
      padding: 0,
      lineHeight: '1.25rem',
      boxSizing: 'border-box',
    },
    '& .MuiPickersInputBase-root': {
      minHeight: 28,
      height: 28,
      padding: 0,
    },
    '& .MuiPickersSectionList-root': {
      padding: 0,
      minHeight: 28,
      alignItems: 'center',
    },
    '& .MuiInputAdornment-root': {
      marginLeft: -2,
      marginRight: 2,
    },
    '& .MuiButtonBase-root': {
      padding: 0,
    },
  }

  const pickerProps = {
    value: value === null ? null : value ? dayjs(value) : undefined,
    defaultValue: defaultValue ? dayjs(defaultValue) : undefined,
    onChange: (date) => {
      const nextValue = toIsoOrNull(date)
      if (nextValue !== undefined) onChange(nextValue)
    },
    disabled,
  }

  if (separateTime) {
    const fieldProps = {
      value,
      disabled,
      required,
      error,
      noMargin,
      labelClassName,
      fullWidth: true,
      showDisabledIcon: false,
      className: cn('min-w-0', className),
      wrapperClassName: 'min-w-0',
      paddingY: 'small',
      paddingX: 'small',
    }
    const sx = {
      ...pickerFieldSx,
      minWidth: 0,
      width: '100%',
      '& .MuiPickersInputBase-root': {
        ...pickerFieldSx['& .MuiPickersInputBase-root'],
        fontFamily: 'inherit',
        fontSize: 'clamp(0.875rem, 5cqi, 1rem)',
      },
      '& .MuiPickersSectionList-root .MuiPickersSectionList-section': {
        color: 'var(--cabinet-ink)',
      },
      '& .MuiPickersSectionList-root': {
        ...pickerFieldSx['& .MuiPickersSectionList-root'],
        flex: '1 1 0',
        minWidth: 0,
        marginLeft: '4px',
      },
      '& .MuiInputAdornment-root': { margin: 0 },
      '& .MuiInputAdornment-root .MuiIconButton-root': {
        margin: 0,
        width: 40,
        height: 40,
        color: 'var(--cabinet-accent)',
      },
    }
    return (
      <LocalizationProvider {...localization}>
        <InputWrapper {...fieldProps} label={label} help={help}>
          <DatePicker
            {...pickerProps}
            sx={sx}
            format="DD.MM.YYYY"
            openTo={startWithYear ? 'year' : 'day'}
            slots={{ openPickerIcon: CalendarIcon }}
            slotProps={{
              textField: { InputProps: { 'aria-label': label } },
              openPickerButton: { 'aria-label': 'Выбрать дату' },
            }}
          />
        </InputWrapper>
        <InputWrapper {...fieldProps} label="Время">
          <TimePicker
            {...pickerProps}
            sx={sx}
            format="HH:mm"
            ampm={false}
            timeSteps={{ minutes: 1 }}
            slots={{ openPickerIcon: ClockIcon }}
            slotProps={{
              textField: { InputProps: { 'aria-label': 'Время' } },
              openPickerButton: { 'aria-label': 'Выбрать время' },
            }}
          />
        </InputWrapper>
      </LocalizationProvider>
    )
  }

  return (
    <InputWrapper
      label={label}
      help={help}
      labelClassName={labelClassName}
      value={value}
      className={cn(
        fullWidth
          ? ''
          : widthNum <= 2
            ? 'w-[12rem] max-w-[12rem]'
            : 'w-70 max-w-70',
        className
      )}
      required={required}
      error={error}
      // postfix={
      //   value &&
      //   (showYears || showZodiac) &&
      //   '(' +
      //     (showYears ? birthDateToAge(value) : '') +
      //     (showYears && showZodiac ? ', ' : '') +
      //     (showZodiac ? getZodiac(value).name : '') +
      //     ')'
      // }
      fullWidth={fullWidth}
      // paddingY="small"
      disabled={disabled}
      showDisabledIcon={false}
      noMargin={noMargin}
      paddingY="small"
    >
      <LocalizationProvider {...localization}>
        <MUIDateTimePicker
          className={cn(
            'border-0 ring-0 outline-hidden',
            widthNum <= 2 ? 'w-[12rem]' : 'w-[12rem]'
          )}
          sx={pickerFieldSx}
          inputFormat={widthNum <= 2 ? 'dd.MM.yyyy HH:mm' : 'dd.MM.yyyy'}
          openTo={startWithYear ? 'year' : 'day'}
          views={
            widthNum <= 2
              ? ['year', 'month', 'day', 'hours', 'minutes']
              : ['year', 'month', 'day']
          }
          {...pickerProps}
          showDisabledIcon={false}
          // slotProps={{
          //   textField: {
          //     sx: { boxShadow: 'none' },
          //     // sx: { outline: 'none' },
          //     // disableUnderline: true,
          //     // outlined: false,
          //     // size: 'small',
          //     // paddingX: 0,
          //     // sx: { paddingX: 0, padding: 0 },
          //     // margin: 0,
          //   },
          //   // layout: {
          //   //   sx: { padding: 0, margin: 0, p: 0, px: 0 },
          //   //   slotProps: {
          //   //     root: { sx: { padding: 0, margin: 0, p: 0, px: 0 } },
          //   //   },
          //   // },
          // }}
        />
        {widthNum > 2 && (
          <MUIDateTimePicker
            className="w-[10rem] border-0 ring-0 outline-hidden"
            sx={{
              ...pickerFieldSx,
              '& .MuiPickersOutlinedInput-root': {
                borderStyle: 'none',
                marginLeft: 2,
                padding: 0,
                marginTop: 0,
                marginBottom: 0,
                boxShadow: 'none',
              },
              '& .MuiInputAdornment-root': {
                marginLeft: -2,
                marginRight: 3,
              },
            }}
            inputFormat="HH:mm"
            openTo="hours"
            views={['hours', 'minutes']}
            {...pickerProps}
            slots={{
              openPickerIcon: AccessTimeIcon,
            }}
            showDisabledIcon={false}
          />
        )}
      </LocalizationProvider>
    </InputWrapper>
  )
}

export default DateTimePicker
