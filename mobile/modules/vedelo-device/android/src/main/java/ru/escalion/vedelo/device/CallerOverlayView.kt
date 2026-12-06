package ru.escalion.vedelo.device

import android.content.Context
import android.content.res.ColorStateList
import android.content.res.Configuration
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.graphics.drawable.RippleDrawable
import android.text.TextUtils
import android.view.Gravity
import android.view.View
import android.widget.Button
import android.widget.ImageButton
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import kotlin.math.roundToInt

internal class CallerOverlayView(
  context: Context,
  content: CallerCardContent,
  onOpenClient: (() -> Unit)?,
  onCreate: () -> Unit,
  onClose: () -> Unit,
  private val maxHeight: Int = Int.MAX_VALUE,
) : LinearLayout(context) {
  private val palette = if (
    (resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK) == Configuration.UI_MODE_NIGHT_YES
  ) darkPalette else lightPalette
  val dragHandle: View

  init {
    orientation = VERTICAL
    setPadding(dp(16), dp(12), dp(16), dp(16))
    background = surface(palette.surface, radius = 16, border = palette.border)

    val header = LinearLayout(context).apply { gravity = Gravity.CENTER_VERTICAL }
    dragHandle = LinearLayout(context).apply {
      gravity = Gravity.CENTER_VERTICAL
      minimumHeight = dp(48)
      contentDescription = "Ведело. Перетащите заголовок, чтобы переместить карточку"
      addView(ImageView(context).apply {
        setImageResource(R.drawable.vedelo_caller_phone)
        scaleType = ImageView.ScaleType.CENTER
        imageTintList = ColorStateList.valueOf(palette.accentText)
        background = surface(palette.iconSurface, radius = 8)
        importantForAccessibility = IMPORTANT_FOR_ACCESSIBILITY_NO
      }, LayoutParams(dp(32), dp(32)))
      addView(text("Ведело", 13, palette.accentText, weight = 500, lines = 1).apply {
        importantForAccessibility = IMPORTANT_FOR_ACCESSIBILITY_NO
      }, LayoutParams(LayoutParams.WRAP_CONTENT, LayoutParams.WRAP_CONTENT).apply { marginStart = dp(8) })
    }
    header.addView(dragHandle, LayoutParams(0, LayoutParams.WRAP_CONTENT, 1f))
    header.addView(ImageButton(context).apply {
      setImageResource(R.drawable.vedelo_caller_close)
      scaleType = ImageView.ScaleType.CENTER
      imageTintList = ColorStateList.valueOf(palette.mutedText)
      backgroundTintList = null
      background = RippleDrawable(
        ColorStateList.valueOf(palette.neutralRipple), null, surface(Color.WHITE, radius = 12),
      )
      contentDescription = "Закрыть карточку звонка"
      setOnClickListener { onClose() }
    }, LayoutParams(dp(48), dp(48)).apply { marginEnd = -dp(8) })
    addView(header)

    val details = LinearLayout(context).apply {
      orientation = VERTICAL
      append(text(content.title, 20, palette.text, weight = 600, lines = 2).apply {
        isAccessibilityHeading = true
      })
      content.secondary?.let { append(text(it, 14, palette.mutedText, lines = 2), top = 4) }
      content.work?.let { append(workCard(it), top = 12) }
      content.note?.let {
        val color = when (content.state) {
          CallerCardState.STALE, CallerCardState.UNAVAILABLE -> palette.warningText
          else -> palette.mutedText
        }
        append(text(it, 13, color), top = 8)
      }
    }
    addView(ScrollView(context).apply {
      overScrollMode = OVER_SCROLL_IF_CONTENT_SCROLLS
      addView(details)
    }, LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.WRAP_CONTENT, 1f))

    onOpenClient?.let { append(actionButton("Открыть клиента", primary = true, onClick = it), top = 12) }
    append(actionButton(content.createLabel, primary = onOpenClient == null, onClick = onCreate), top = if (onOpenClient == null) 12 else 8)
  }

  override fun onMeasure(widthMeasureSpec: Int, heightMeasureSpec: Int) {
    val mode = MeasureSpec.getMode(heightMeasureSpec)
    val limit = if (mode == MeasureSpec.UNSPECIFIED) maxHeight else
      minOf(MeasureSpec.getSize(heightMeasureSpec), maxHeight)
    val boundedSpec = if (mode != MeasureSpec.EXACTLY && limit < Int.MAX_VALUE) {
      MeasureSpec.makeMeasureSpec(limit, MeasureSpec.AT_MOST)
    } else heightMeasureSpec
    super.onMeasure(widthMeasureSpec, boundedSpec)
  }

  private fun workCard(work: CallerCardWork) = LinearLayout(context).apply {
    orientation = VERTICAL
    setPadding(dp(12), dp(12), dp(12), dp(12))
    background = surface(palette.workSurface, radius = 12)
    append(text(work.label, 13, palette.accentText, weight = 500, lines = 2).apply {
      isAccessibilityHeading = true
      val calendar = context.getDrawable(R.drawable.vedelo_caller_calendar)?.mutate()?.apply {
        setTint(palette.accentText)
      }
      setCompoundDrawablesRelativeWithIntrinsicBounds(calendar, null, null, null)
      compoundDrawablePadding = dp(6)
    })
    append(text(work.title, 16, palette.text, weight = 600, lines = 2), top = 4)
    append(LinearLayout(context).apply {
      gravity = Gravity.CENTER_VERTICAL
      addView(text(work.date, 13, palette.mutedText, lines = 2), LayoutParams(
        0, LayoutParams.WRAP_CONTENT, 1f,
      ))
      work.badge?.let { badge ->
        val badgeText = if (work.isPast) palette.warningText else palette.draftText
        val badgeSurface = if (work.isPast) palette.pastSurface else palette.draftSurface
        addView(text(badge, 12, badgeText, weight = 500, lines = 2).apply {
          setPadding(dp(8), dp(3), dp(8), dp(3))
          background = surface(badgeSurface, radius = 8)
        }, LayoutParams(LayoutParams.WRAP_CONTENT, LayoutParams.WRAP_CONTENT).apply { marginStart = dp(6) })
      }
    }, top = 4)
    work.description?.let { append(text(it, 13, palette.mutedText, lines = 2), top = 4) }
  }

  private fun actionButton(label: String, primary: Boolean, onClick: () -> Unit) = Button(context).apply {
    text = label
    textSize = 15f
    typeface = Typeface.create(Typeface.DEFAULT, 500, false)
    isAllCaps = false
    gravity = Gravity.CENTER
    minHeight = dp(48)
    minimumHeight = dp(48)
    minWidth = 0
    minimumWidth = 0
    setPadding(dp(12), dp(8), dp(12), dp(8))
    setTextColor(if (primary) palette.onPrimary else palette.text)
    backgroundTintList = null
    stateListAnimator = null
    val shape = if (primary) surface(palette.primary, radius = 12) else surface(palette.surface, radius = 12, border = palette.secondaryBorder)
    background = RippleDrawable(ColorStateList.valueOf(if (primary) palette.primaryRipple else palette.neutralRipple), shape, null)
    setOnClickListener { onClick() }
  }

  private fun text(value: String, size: Int, color: Int, weight: Int = 400, lines: Int = Int.MAX_VALUE) =
    TextView(context).apply {
      text = value
      textSize = size.toFloat()
      setTextColor(color)
      typeface = Typeface.create(Typeface.DEFAULT, weight, false)
      includeFontPadding = false
      maxLines = lines
      if (lines != Int.MAX_VALUE) ellipsize = TextUtils.TruncateAt.END
    }

  private fun LinearLayout.append(view: View, top: Int = 0) {
    addView(view, LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.WRAP_CONTENT).apply {
      topMargin = dp(top)
    })
  }

  private fun surface(color: Int, radius: Int, border: Int? = null) = GradientDrawable().apply {
    setColor(color)
    cornerRadius = dp(radius).toFloat()
    border?.let { setStroke(dp(1), it) }
  }

  private fun dp(value: Int) = (value * resources.displayMetrics.density).roundToInt()
}

private data class CallerOverlayPalette(
  val surface: Int,
  val border: Int,
  val text: Int,
  val mutedText: Int,
  val accentText: Int,
  val iconSurface: Int,
  val workSurface: Int,
  val primary: Int,
  val onPrimary: Int,
  val primaryRipple: Int,
  val neutralRipple: Int,
  val secondaryBorder: Int,
  val draftText: Int,
  val draftSurface: Int,
  val warningText: Int,
  val pastSurface: Int,
)

// Native equivalents of the product roles in mobile/src/shared/ui/theme.ts.
private val lightPalette = CallerOverlayPalette(
  surface = 0xfffffefa.toInt(),
  border = 0xffdedbd3.toInt(),
  text = 0xff1c1d1f.toInt(),
  mutedText = 0xff656b77.toInt(),
  accentText = 0xff755c30.toInt(),
  iconSurface = 0xfff4ede1.toInt(),
  workSurface = 0xfff3f1eb.toInt(),
  primary = 0xff9a6b27.toInt(),
  onPrimary = Color.WHITE,
  primaryRipple = 0x29000000,
  neutralRipple = 0x20000000,
  secondaryBorder = 0x598a6f3b,
  draftText = 0xff374151.toInt(),
  draftSurface = 0xfff9fafb.toInt(),
  warningText = 0xff92400e.toInt(),
  pastSurface = 0xfffef3c7.toInt(),
)

private val darkPalette = CallerOverlayPalette(
  surface = 0xff18130d.toInt(),
  border = 0x47c9a86a,
  text = 0xfff3f4f6.toInt(),
  mutedText = 0xff9ca3af.toInt(),
  accentText = 0xffebd3a5.toInt(),
  iconSurface = 0xff3b2f1d.toInt(),
  workSurface = 0xff211a14.toInt(),
  primary = 0xffc9a86a.toInt(),
  onPrimary = 0xff1f1b14.toInt(),
  primaryRipple = 0x40ffffff,
  neutralRipple = 0x24ebd3a5,
  secondaryBorder = 0x73c9a86a,
  draftText = 0xffcbd5e1.toInt(),
  draftSurface = 0xff1f2937.toInt(),
  warningText = 0xfffde68a.toInt(),
  pastSurface = 0xff422006.toInt(),
)
