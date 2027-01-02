package ru.escalion.vedelo.device;

import ai.onnxruntime.OnnxTensor;
import ai.onnxruntime.OrtEnvironment;
import ai.onnxruntime.OrtSession;
import java.io.BufferedReader;
import java.io.File;
import java.io.FileInputStream;
import java.io.IOException;
import java.io.InputStreamReader;
import java.nio.FloatBuffer;
import java.nio.LongBuffer;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.HashMap;
import java.util.LinkedHashSet;
import java.util.Map;
import java.util.Set;

/** Offline GigaAM v4 E2E CTC. Input: mono 16 kHz PCM, normalized to [-1, 1]. */
public final class GigaSpeech {
  private static final int RATE = 16000, WINDOW = 320, HOP = 160, MELS = 64;
  private static final int MAX_CHUNK = 30 * RATE;
  private static final float[] HANN = new float[WINDOW];
  private static final double[] COEFF = new double[WINDOW / 2 + 1];
  private static final double[] EDGES = new double[MELS + 2];

  static {
    for (int i = 0; i < WINDOW; i++) HANN[i] = (float) (0.5 - 0.5 * Math.cos(2 * Math.PI * i / WINDOW));
    for (int k = 0; k < COEFF.length; k++) COEFF[k] = 2 * Math.cos(2 * Math.PI * k / WINDOW);
    // HTK triangles in DFT bins. Match the reference float32 linspace from both ends;
    // small rounding differences can change the quantized encoder's output.
    float maxMel = (float) (2595 * Math.log10(1 + RATE / 1400.0));
    float step = maxMel / (MELS + 1);
    for (int i = 0; i < EDGES.length; i++) {
      float mel = i < EDGES.length / 2 ? i * step : maxMel - (MELS + 1 - i) * step;
      float hz = 700 * ((float) Math.pow(10, mel / 2595f) - 1);
      EDGES[i] = hz * (double) WINDOW / RATE;
    }
  }

  private GigaSpeech() {}

  public static synchronized String transcribe(File dir, float[] pcm) throws Exception {
    if (pcm.length < RATE / 10 || silent(pcm, 0, pcm.length)) return "";
    String[] tokens = vocabulary(new File(dir, "v4_ctc_e2e_vocab.txt"));
    OrtEnvironment env = OrtEnvironment.getEnvironment();
    StringBuilder text = new StringBuilder();
    try (OrtSession.SessionOptions options = new OrtSession.SessionOptions()) {
      options.setIntraOpNumThreads(2);
      options.setInterOpNumThreads(1);
      options.setCPUArenaAllocator(false);
      String model = new File(dir, "v4_ctc.int8.onnx").getAbsolutePath();
      try (OrtSession session = env.createSession(model, options)) {
        for (int start = 0; start < pcm.length;) {
          int end = chunkEnd(pcm, start);
          String part = silent(pcm, start, end) ? "" : recognize(env, session, features(pcm, start, end), tokens);
          if (!part.isEmpty()) {
            if (text.length() > 0) text.append(' ');
            text.append(part);
          }
          start = end;
        }
      }
    }
    return text.toString();
  }

  private static boolean silent(float[] pcm, int start, int end) {
    for (int i = start; i < end; i++) if (pcm[i] != 0) return false;
    return true;
  }

  // Bound attention memory; split at the quietest 100 ms near the limit.
  private static int chunkEnd(float[] pcm, int start) {
    if (pcm.length - start <= MAX_CHUNK) return pcm.length;
    int limit = start + MAX_CHUNK, best = limit - RATE;
    double min = Double.POSITIVE_INFINITY;
    for (int i = limit - 5 * RATE; i <= limit - RATE / 2; i += RATE / 10) {
      double energy = 0;
      for (int j = i; j < i + RATE / 10; j++) energy += pcm[j] * pcm[j];
      if (energy < min) {
        min = energy;
        best = i + RATE / 20;
      }
    }
    return best;
  }

  // Complete, uncentered 20 ms frames, periodic Hann and log mel power [1,64,T].
  static float[] features(float[] pcm, int start, int end) {
    int frames = (end - start - WINDOW) / HOP + 1;
    float[] result = new float[MELS * frames];
    double[] samples = new double[WINDOW], power = new double[COEFF.length];
    for (int t = 0; t < frames; t++) {
      int offset = start + t * HOP;
      for (int i = 0; i < WINDOW; i++) samples[i] = pcm[offset + i] * HANN[i];
      // Goertzel recurrence: exact 320-point DFT grid without padding to 512.
      for (int k = 1; k < WINDOW / 2; k++) {
        double a = 0, b = 0, c = COEFF[k];
        for (double x : samples) {
          double next = x + c * a - b;
          b = a;
          a = next;
        }
        float magnitude = (float) Math.sqrt(Math.max(0, a * a + b * b - c * a * b));
        power[k] = magnitude * magnitude;
      }
      for (int m = 0; m < MELS; m++) {
        double lo = EDGES[m], mid = EDGES[m + 1], hi = EDGES[m + 2];
        float sum = 0;
        for (int k = (int) lo + 1; k < hi; k++) {
          sum += power[k] * (float) (k < mid ? (k - lo) / (mid - lo) : (hi - k) / (hi - mid));
        }
        result[m * frames + t] = (float) Math.log(Math.max(1e-9, Math.min(1e9, sum)));
      }
    }
    return result;
  }

  private static String[] vocabulary(File file) throws IOException {
    ArrayList<String> tokens = new ArrayList<>();
    try (BufferedReader in = new BufferedReader(new InputStreamReader(new FileInputStream(file), StandardCharsets.UTF_8))) {
      for (String line; (line = in.readLine()) != null;) {
        int sep = line.lastIndexOf(' ');
        if (sep < 1 || !line.substring(sep + 1).equals(Integer.toString(tokens.size()))) {
          throw new IOException("Invalid GigaAM vocabulary");
        }
        tokens.add(line.substring(0, sep).replace('▁', ' '));
      }
    }
    if (tokens.isEmpty() || !tokens.get(tokens.size() - 1).equals("<blk>")) {
      throw new IOException("Missing GigaAM blank token");
    }
    return tokens.toArray(new String[0]);
  }

  private static String recognize(OrtEnvironment env, OrtSession session, float[] data, String[] tokens) throws Exception {
    int frames = data.length / MELS;
    Set<String> outputs = new LinkedHashSet<>(Arrays.asList("e2e_log_probs", "encoded_lengths"));
    try (OnnxTensor input = OnnxTensor.createTensor(env, FloatBuffer.wrap(data), new long[]{1, MELS, frames});
         OnnxTensor length = OnnxTensor.createTensor(env, LongBuffer.wrap(new long[]{frames}), new long[]{1})) {
      Map<String, OnnxTensor> inputs = new HashMap<>();
      inputs.put("features", input);
      inputs.put("feature_lengths", length);
      try (OrtSession.Result result = session.run(inputs, outputs)) {
        float[][] scores = ((float[][][]) result.get(0).getValue())[0];
        long count = ((long[]) result.get(1).getValue())[0];
        if (count < 0 || count > scores.length) throw new IOException("Invalid GigaAM length");
        int blank = tokens.length - 1, previous = blank;
        StringBuilder text = new StringBuilder();
        for (int i = 0; i < count; i++) {
          float[] row = scores[i];
          if (row.length != tokens.length) throw new IOException("GigaAM vocabulary mismatch");
          int best = 0;
          for (int k = 1; k < row.length; k++) if (row[k] > row[best]) best = k;
          if (best != previous && best != blank) text.append(tokens[best]);
          previous = best;
        }
        return text.toString().trim();
      }
    }
  }
}
