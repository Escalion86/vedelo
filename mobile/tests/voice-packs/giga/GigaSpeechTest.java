package ru.escalion.vedelo.device;

import java.io.File;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.nio.file.Files;
import java.nio.file.Paths;

// JVM: GigaSpeechTest PACK_DIR MONO_16K.f32le ONNX_ASR_TEXT [NUMPY_FEATURES.f32le]
public final class GigaSpeechTest {
  private static float[] floats(String path) throws Exception {
    byte[] bytes = Files.readAllBytes(Paths.get(path));
    if (bytes.length == 0 || bytes.length % 4 != 0) throw new AssertionError(path);
    float[] data = new float[bytes.length / 4];
    ByteBuffer.wrap(bytes).order(ByteOrder.LITTLE_ENDIAN).asFloatBuffer().get(data);
    return data;
  }

  public static void main(String[] args) throws Exception {
    File dir = new File(args[0]);
    float[] pcm = floats(args[1]);
    String reference = new String(Files.readAllBytes(Paths.get(args[2])), "UTF-8").trim();
    if (reference.isEmpty()) throw new AssertionError("Empty reference");
    if (!GigaSpeech.transcribe(dir, new float[0]).isEmpty()) throw new AssertionError("Empty PCM");
    if (!GigaSpeech.transcribe(dir, new float[16000]).isEmpty()) throw new AssertionError("Silence");
    if (args.length > 3) {
      float[] expected = floats(args[3]);
      float[] actual = GigaSpeech.features(pcm, 0, pcm.length);
      if (expected.length != actual.length) throw new AssertionError("Feature shape");
      double error = 0;
      for (int i = 0; i < actual.length; i++) error += Math.abs(expected[i] - actual[i]);
      error /= actual.length;
      if (!(error < 0.0001)) throw new AssertionError("Feature MAE " + error);
      System.out.println("Feature MAE " + error);
    }
    String text = GigaSpeech.transcribe(dir, pcm);
    if (!text.equals(reference)) throw new AssertionError("Mismatch at " + firstMismatch(text, reference));
    System.out.println("OK: " + pcm.length + " samples, " + text.length() + " characters");
  }

  private static int firstMismatch(String a, String b) {
    int i = 0;
    while (i < a.length() && i < b.length() && a.charAt(i) == b.charAt(i)) i++;
    return i;
  }
}
