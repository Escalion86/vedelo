package ru.escalion.vedelo.device

import org.pytorch.IValue
import org.pytorch.Module
import org.pytorch.PyTorchAndroid
import org.pytorch.Tensor
import java.io.File
import kotlin.math.abs
import kotlin.math.roundToInt

// Access and destruction are confined to SileroSpeech's serial worker.
internal class SileroEngine(private val file: File, private val voice: Long) {
    private var module: Module? = null

    fun synthesize(phrase: String): ShortArray {
        val ids = SileroText.ids(phrase)
        val model = module ?: run {
            check(file.isFile) { "Модель Silero не установлена" }
            PyTorchAndroid.setNumThreads(3)
            Module.load(file.absolutePath).also { module = it }
        }
        val audio = model.forward(
            IValue.from(Tensor.fromBlob(ids, longArrayOf(ids.size.toLong()))),
            IValue.from(voice), IValue.from(SileroText.sentenceType(phrase))
        ).toTensor().dataAsFloatArray
        val first = audio.indexOfFirst { abs(it) > 0.003f }
        check(first >= 0) { "Silero вернул тишину" }
        val start = (first - 48000 / 14).coerceAtLeast(0)
        val end = (audio.indexOfLast { abs(it) > 0.003f } + 4800).coerceAtMost(audio.size)
        return ShortArray(end - start) { i ->
            (audio[start + i] * 32768f).roundToInt().coerceIn(-32768, 32767).toShort()
        }
    }

    fun close() {
        module?.destroy()
        module = null
    }
}
