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
  private val coach: CallerCoachSession?,
  private val onModeChange: (Boolean) -> Unit,
  private val maxHeight: Int = Int.MAX_VALUE,
) : LinearLayout(context) {
  private val palette = if (
    (resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK) == Configuration.UI_MODE_NIGHT_YES
  ) darkPalette else lightPalette
  val dragHandle: View
  private val heading = text("Ведело", 13, palette.accentText, weight = 500, lines = 1)
  private val card = LinearLayout(context).apply { orientation = VERTICAL }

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
      addView(heading.apply {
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
      contentDescription = "Закрыть окно звонка"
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
    card.addScrollable(details)
    // Keep the new entry point visible without squeezing out the caller on short screens.
    val actions = if (coach == null) card else details
    onOpenClient?.let { actions.append(actionButton("Открыть клиента", primary = true, onClick = it), top = 12) }
    actions.append(actionButton(content.createLabel, primary = onOpenClient == null, onClick = onCreate), top = if (onOpenClient == null) 12 else 8)
    if (coach != null) {
      card.append(actionButton("Открыть помощника", primary = false) { openCoach(coach) }, top = 8)
    }
    addView(card, LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.WRAP_CONTENT, 1f))
  }

  private fun openCoach(session: CallerCoachSession) {
    if (!isAttachedToWindow || !session.open()) return
    val panel = LinearLayout(context).apply { orientation = VERTICAL }
    val body = LinearLayout(context).apply { orientation = VERTICAL }
    val scroll = panel.addScrollable(body)
    val progress = text(session.progress, 13, palette.accentText, weight = 500)
    val prompt = text(session.step, 18, palette.text, weight = 500).apply {
      isAccessibilityHeading = true
      accessibilityLiveRegion = ACCESSIBILITY_LIVE_REGION_POLITE
    }
    body.append(progress)
    body.append(prompt, top = 4)
    if (session.hasNavigation) {
      val previous = actionButton("Назад", primary = false)
      val next = actionButton("Далее", primary = true)
      fun showStep() {
        progress.text = session.progress
        prompt.text = session.step
        previous.isEnabled = !session.atStart
        previous.alpha = if (session.atStart) 0.45f else 1f
        next.text = if (session.atEnd) "Сначала" else "Далее"
        scroll.scrollTo(0, 0)
      }
      previous.setOnClickListener { session.move(false); showStep() }
      next.setOnClickListener { session.move(true); showStep() }
      showStep()
      body.append(LinearLayout(context).apply {
        addView(previous, LayoutParams(0, LayoutParams.WRAP_CONTENT, 1f))
        addView(next, LayoutParams(0, LayoutParams.WRAP_CONTENT, 1f).apply { marginStart = dp(8) })
      }, top = 12)
    }

    val hint = if (session.hasPhone)
      "Получите согласие собеседника на анализ разговора. При подключении ИИ номер и сценарий уйдут на сервер для поиска звонка в АТС."
    else "Без номера нельзя найти звонок в АТС. Шаги сценария доступны."
    val label = text("Совет ИИ", 13, palette.accentText, weight = 500).apply { visibility = GONE }
    val message = text(hint, 14, palette.mutedText).apply {
      accessibilityLiveRegion = ACCESSIBILITY_LIVE_REGION_POLITE
    }
    val toggle = actionButton("Подключить ИИ", primary = false)
    fun displayTip(tip: String, status: String) {
      val active = tip.isNotBlank()
      val value = if (active) tip else status.ifBlank { hint }
      val showLabel = if (active) VISIBLE else GONE
      // Do not announce unchanged polling results repeatedly to TalkBack.
      if (message.text == value && label.visibility == showLabel && (!active || label.text == status)) return
      if (active) label.text = status
      label.visibility = showLabel
      message.text = value
      message.textSize = if (active) 16f else 14f
      message.setTextColor(if (active) palette.text else palette.mutedText)
    }
    toggle.setOnClickListener {
      if (session.isSubscribed) {
        session.disconnect()
        toggle.text = "Подключить ИИ"
        displayTip("", "")
      } else {
        toggle.text = "Отключить ИИ"
        displayTip("", "Подключаюсь…")
        session.connect { tip, status ->
          if (!session.isSubscribed) toggle.text = "Подключить ИИ"
          displayTip(tip, status)
        }
      }
    }
    body.append(LinearLayout(context).apply {
      orientation = VERTICAL
      setPadding(dp(12), dp(12), dp(12), dp(12))
      background = surface(palette.workSurface, radius = 12)
      append(label)
      append(message, top = 4)
      if (session.hasPhone) append(toggle, top = 8)
    }, top = 12)
    panel.append(actionButton("К карточке звонка", primary = false) {
      session.close()
      removeView(panel)
      card.visibility = VISIBLE
      heading.text = "Ведело"
      dragHandle.contentDescription = "Ведело. Перетащите заголовок, чтобы переместить карточку"
      onModeChange(false)
    }, top = 12)

    card.visibility = GONE
    heading.text = "Помощник разговора"
    dragHandle.contentDescription = "Помощник разговора. Перетащите заголовок, чтобы переместить окно"
    addView(panel, LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.WRAP_CONTENT, 1f))
    onModeChange(true)
  }

  fun release() {
    coach?.close()
  }

  override fun onDetachedFromWindow() {
    release()
    super.onDetachedFromWindow()
  }

  private fun LinearLayout.addScrollable(content: View): ScrollView {
    val scroll = ScrollView(context).apply {
      overScrollMode = OVER_SCROLL_IF_CONTENT_SCROLLS
      addView(content)
    }
    addView(scroll, LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.WRAP_CONTENT, 1f))
    return scroll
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

  private fun actionButton(label: String, primary: Boolean, onClick: (() -> Unit)? = null) = Button(context).apply {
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
    if (onClick != null) setOnClickListener { onClick() }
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
  surface = 0xffffffff.toInt(),
  border = 0xffe4dfd6.toInt(),
  text = 0xff1c1d1f.toInt(),
  mutedText = 0xff625f58.toInt(),
  accentText = 0xff79501f.toInt(),
  iconSurface = 0xfff7eddc.toInt(),
  workSurface = 0xfff4f1eb.toInt(),
  primary = 0xff9a6b27.toInt(),
  onPrimary = Color.WHITE,
  primaryRipple = 0x29000000,
  neutralRipple = 0x20000000,
  secondaryBorder = 0x598a6f3b,
  draftText = 0xff374151.toInt(),
  draftSurface = 0xfff9fafb.toInt(),
  warningText = 0xff79501f.toInt(),
  pastSurface = 0xfff7eddc.toInt(),
)

private val darkPalette = CallerOverlayPalette(
  surface = 0xff1d1c1a.toInt(),
  border = 0xff433f39.toInt(),
  text = 0xfffaf7f1.toInt(),
  mutedText = 0xffbdb8ae.toInt(),
  accentText = 0xffe8c68a.toInt(),
  iconSurface = 0xff433625.toInt(),
  workSurface = 0xff2b2926.toInt(),
  primary = 0xffc9a86a.toInt(),
  onPrimary = 0xff211d16.toInt(),
  primaryRipple = 0x40ffffff,
  neutralRipple = 0x24ebd3a5,
  secondaryBorder = 0x73c9a86a,
  draftText = 0xffcbd5e1.toInt(),
  draftSurface = 0xff1f2937.toInt(),
  warningText = 0xffe8c68a.toInt(),
  pastSurface = 0xff433625.toInt(),
)
