package ru.escalion.vedelo.device;

import android.media.AudioFormat;
import android.media.MediaCodec;
import android.media.MediaExtractor;
import android.media.MediaFormat;
import android.os.SystemClock;
import java.io.File;
import java.io.IOException;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.util.Arrays;

/** AAC из собственного кэша Expo. На выходе моно PCM 16 кГц. */
final class VoiceRecording {
  static float[] decode(File file) throws IOException {
    MediaExtractor extractor = new MediaExtractor();
    try {
      extractor.setDataSource(file.getAbsolutePath());
      for (int i = 0; i < extractor.getTrackCount(); i++) {
        MediaFormat format = extractor.getTrackFormat(i);
        if (!MediaFormat.MIMETYPE_AUDIO_AAC.equals(format.getString(MediaFormat.KEY_MIME))) continue;
        extractor.selectTrack(i);
        MediaCodec decoder = MediaCodec.createDecoderByType(MediaFormat.MIMETYPE_AUDIO_AAC);
        try {
          decoder.configure(format, null, null, 0);
          decoder.start();
          return read(extractor, decoder);
        } finally { decoder.release(); }
      }
      throw new IOException("AAC");
    } finally { extractor.release(); }
  }

  private static float[] read(MediaExtractor extractor, MediaCodec decoder) throws IOException {
    long deadline = SystemClock.elapsedRealtime() + 45000;
    MediaCodec.BufferInfo info = new MediaCodec.BufferInfo();
    boolean ended = false;
    float[] result = new float[125 * 16000];
    int count = 0, filled = 0;
    double sum = 0;
    while (SystemClock.elapsedRealtime() < deadline) {
      if (!ended) {
        int input = decoder.dequeueInputBuffer(5000);
        if (input >= 0) {
          ByteBuffer buffer = decoder.getInputBuffer(input);
          int n = extractor.readSampleData(buffer, 0);
          ended = n < 0;
          decoder.queueInputBuffer(input, 0, Math.max(n, 0), ended ? 0 : extractor.getSampleTime(),
              ended ? MediaCodec.BUFFER_FLAG_END_OF_STREAM : 0);
          if (!ended) extractor.advance();
        }
      }
      int output = decoder.dequeueOutputBuffer(info, ended ? 10000 : 0);
      if (output < 0) continue;
      try {
        if (info.size > 0) {
          MediaFormat format = decoder.getOutputFormat(output);
          int channels = format.getInteger(MediaFormat.KEY_CHANNEL_COUNT);
          int rate = format.getInteger(MediaFormat.KEY_SAMPLE_RATE);
          if (channels < 1 || channels > 2 || rate < 8000 || rate > 96000 ||
              format.getInteger(MediaFormat.KEY_PCM_ENCODING, AudioFormat.ENCODING_PCM_16BIT) != AudioFormat.ENCODING_PCM_16BIT)
            throw new IOException("PCM");
          ByteBuffer pcm = decoder.getOutputBuffer(output).order(ByteOrder.LITTLE_ENDIAN);
          pcm.position(info.offset).limit(info.offset + info.size);
          while (pcm.remaining() >= channels * 2) {
            int value = pcm.getShort();
            if (channels == 2) value = (value + pcm.getShort()) / 2;
            // Сохраняем дробную границу между блоками, в том числе при 44100 Гц.
            for (int remaining = 16000; remaining > 0;) {
              int weight = Math.min(remaining, rate - filled);
              sum += (double)value * weight;
              remaining -= weight;
              filled += weight;
              if (filled == rate) {
                if (count == result.length) throw new IOException("Duration");
                result[count++] = (float)(sum / (rate * 32768.0));
                sum = 0;
                filled = 0;
              }
            }
          }
        }
      } finally { decoder.releaseOutputBuffer(output, false); }
      if ((info.flags & MediaCodec.BUFFER_FLAG_END_OF_STREAM) != 0) {
        if (count == 0) throw new IOException("Empty audio");
        return Arrays.copyOf(result, count);
      }
    }
    throw new IOException("Decode timeout");
  }
}
