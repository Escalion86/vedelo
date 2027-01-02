package ru.escalion.vedelo.device

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.media.AudioAttributes
import android.media.AudioFocusRequest
import android.media.AudioManager
import android.media.AudioFormat
import android.media.AudioTrack
import android.os.Build
import android.os.SystemClock
import java.io.File
import java.util.concurrent.Executors
import java.util.concurrent.Future
import java.util.concurrent.TimeUnit
import java.util.concurrent.TimeoutException
import java.util.concurrent.atomic.AtomicReference

object SileroSpeech {
    private val worker = Executors.newSingleThreadExecutor { Thread(it, "Vedelo-Silero") }
    private val current = AtomicReference<Session?>()

    fun stop() {
        current.getAndSet(null)?.cancel()
    }

    // Blocking. Use runInterruptible(Dispatchers.IO) to propagate coroutine cancellation.
    fun speak(context: Context, dir: File, text: String, voice: String) {
        val engine = SileroEngine(File(dir, "ru55.pt"), SileroText.voiceId(voice))
        val session = Session(context.applicationContext, engine)
        current.getAndSet(session)?.cancel()
        try {
            session.read(text)
        } finally {
            current.compareAndSet(session, null)
            // Never destroy a module while forward() is still running after stop().
            worker.execute { engine.close() }
        }
    }

    private class Session(val context: Context, val engine: SileroEngine) {
        private val attributes = AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_MEDIA)
            .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH).build()
        private val audio = checkNotNull(context.getSystemService(AudioManager::class.java))
        private val focus = AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN_TRANSIENT)
            .setAudioAttributes(attributes).setWillPauseWhenDucked(true)
            .setOnAudioFocusChangeListener { if (it < 0) cancel() }.build()
        private val noisy = object : BroadcastReceiver() {
            override fun onReceive(context: Context, intent: Intent) {
                if (intent.action == AudioManager.ACTION_AUDIO_BECOMING_NOISY) cancel()
            }
        }
        private var track: AudioTrack? = null
        private val active get() = current.get() === this

        @Synchronized fun cancel() {
            current.compareAndSet(this, null)
            runCatching { track?.pause() } // The playback thread still releases a disconnected track.
        }

        private fun prepare(phrase: String) = worker.submit<ShortArray> {
            if (active) engine.synthesize(phrase) else ShortArray(0)
        }

        private fun await(result: Future<ShortArray>): ShortArray? {
            while (active) {
                try {
                    return result.get(30, TimeUnit.MILLISECONDS)
                } catch (_: TimeoutException) {
                    // A native call cannot be interrupted. Don't wait for it after stop().
                }
            }
            return null
        }

        fun read(text: String) {
            val parts = SileroText.parts(text).iterator()
            require(parts.hasNext()) { "Нет текста для озвучки" }
            val filter = IntentFilter(AudioManager.ACTION_AUDIO_BECOMING_NOISY)
            if (Build.VERSION.SDK_INT >= 33) context.registerReceiver(noisy, filter, Context.RECEIVER_NOT_EXPORTED)
            else context.registerReceiver(noisy, filter)
            try {
                var pcm = await(prepare(parts.next())) ?: return
                if (!active) return
                check(audio.requestAudioFocus(focus) == AudioManager.AUDIOFOCUS_REQUEST_GRANTED) {
                    "Не удалось получить аудиофокус"
                }
                try {
                    while (active) {
                        val next = if (parts.hasNext()) prepare(parts.next()) else null
                        play(pcm)
                        pcm = await(next ?: return) ?: return
                    }
                } finally {
                    audio.abandonAudioFocusRequest(focus)
                }
            } finally {
                context.unregisterReceiver(noisy)
            }
        }

        private fun play(pcm: ShortArray) {
            val format = AudioFormat.Builder().setSampleRate(48_000)
                .setChannelMask(AudioFormat.CHANNEL_OUT_MONO)
                .setEncoding(AudioFormat.ENCODING_PCM_16BIT).build()
            val output = AudioTrack.Builder().setAudioAttributes(attributes).setAudioFormat(format)
                .setTransferMode(AudioTrack.MODE_STATIC).setBufferSizeInBytes(pcm.size * 2).build()
            try {
                check(output.write(pcm, 0, pcm.size) == pcm.size) { "Ошибка записи звука Silero" }
                synchronized(this) {
                    if (!active) return
                    output.play()
                    track = output
                }
                val deadline = SystemClock.elapsedRealtime() + pcm.size / 48 + 5000L
                while (active && output.playbackHeadPosition < pcm.size) {
                    check(SystemClock.elapsedRealtime() < deadline) { "Воспроизведение Silero остановилось" }
                    Thread.sleep(12)
                }
            } finally {
                synchronized(this) { track = null }
                output.release()
            }
        }
    }
}
