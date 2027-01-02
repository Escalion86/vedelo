package ru.escalion.vedelo.device

import android.content.Context
import expo.modules.kotlin.modules.ModuleDefinitionBuilder

@Suppress("UNUSED_PARAMETER")
internal fun ModuleDefinitionBuilder.bindVoice(context: () -> Context, visible: () -> Boolean) = Unit
internal fun stopLocalVoice() = Unit
