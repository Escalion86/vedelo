export default function formatRecordPhone(value) {
  const raw = String(value ?? '').trim()
  if (!raw) return ''
  const digits = raw.replace(/\D/g, '')
  if (/^[78]\d{10}$/.test(digits))
    return digits.replace(
      /^[78](\d{3})(\d{3})(\d{2})(\d{2})$/,
      '+7 ($1) $2-$3-$4'
    )
  return raw
}
