package ru.escalion.vedelo.device;
import java.io.File;
import java.util.Locale;

/** Run via app_process with the assembled APK and its own JNI libraries on an isolated emulator. */
public class AndroidRoundTrip {
  public static void main(String[] args) throws Exception {
    File dir = new File(args[0]);
    for (String voice : new String[]{"xenia", "eugene"}) {
      SileroEngine engine = new SileroEngine(new File(dir, "ru55.pt"), SileroText.INSTANCE.voiceId(voice));
      try {
        System.out.println("Запуск Silero: " + voice);
        short[] sound = engine.synthesize(SileroText.INSTANCE.parts("На какое время поставить мероприятие?").iterator().next());
        System.out.println("Синтез: " + sound.length);
        engine.close();
        float[] pcm = new float[sound.length / 3];
        for (int i = 0; i < pcm.length; i++) pcm[i] = (sound[i*3] + sound[i*3+1] + sound[i*3+2]) / 98304f;
        String text = GigaSpeech.transcribe(dir, pcm);
        System.out.println(voice + " " + sound.length + " " + text);
        if (!text.toLowerCase(Locale.ROOT).contains("мероприятие")) throw new AssertionError(text);
      } finally { engine.close(); }
    }
    System.out.flush();
    System.exit(0); // Завершить отдельный тестовый процесс после обеих проверок.
  }
}
