package ru.escalion.vedelo.device;
import java.io.File;
public class RecordingTest {
  public static void main(String[] args) throws Exception {
    float[] audio = VoiceRecording.decode(new File(args[0]));
    int expected = Integer.parseInt(args[1]);
    if (Math.abs(audio.length - expected) > 1600) throw new AssertionError(audio.length);
    double energy = 0;
    for (float x : audio) energy += x*x;
    if (!(energy > 0.001)) throw new AssertionError("Пустая запись");
    System.out.println("Отсчётов 16 кГц: " + audio.length);
  }
}
