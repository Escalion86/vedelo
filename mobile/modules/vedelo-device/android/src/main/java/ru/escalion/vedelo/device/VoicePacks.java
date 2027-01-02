package ru.escalion.vedelo.device;

import java.io.*;
import java.net.URL;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import javax.net.ssl.HttpsURLConnection;

public final class VoicePacks {
  private static final class Asset {
    final String name, hash;
    final long bytes;
    Asset(String name, long bytes, String hash) {
      this.name = name; this.bytes = bytes; this.hash = hash;
    }
  }
  private static final Asset[] STT = {
    new Asset("config.json", 259L, "90a6eaf3b2c8de5b64cd42cebd7b7816a0cec6d75cc175b6647b84b1a0649b7d"),
    new Asset("GigaAM-LICENSE.txt", 1061L, "d02ed0afc408cb4ed5eb34b233096ad8c3db8b6751cd9385276a6725dbf92925"),
    new Asset("v4_ctc_e2e_vocab.txt", 843L, "c6a37fab667d53c37e66835c90083808daa116c3993c5e93ce518b5a3896de6e"),
    new Asset("v4_ctc.int8.onnx", 250327515L, "5e186aac1fdd2e3a0e6e94a7f80d3ba827b1c28f3a4a68d7aad96f0cf6a1fef9")
  };
  private static final Asset[] TTS = {
    new Asset("LICENSE.txt", 20849L, "1349a4b6148492b44f629e64eed676612e234fe9a839e4f3b277c1482c8849f1"),
    new Asset("NOTICE.txt", 899L, "a2342c4b80cf639c9f4679900252147ad2169afa0fe82babdab18e75861dd7f0"),
    new Asset("PYTORCH-LICENSE.txt", 354426L, "982ecf9f1351d9538736efbf95e78f2cc937979c5f06a91d9584b6cb8e17d019"),
    new Asset("PYTORCH-NOTICE.txt", 23632L, "c2cc7bf0caec7652c2b460a8a470bea1677f241e4ab8e431df34cf17f5a9fec0"),
    new Asset("ru55.pt", 103176770L, "46526c27da342af2f370351b7da59d527a12cc710648191a38905aef51a9d362")
  };

  private static void clear(File dir) throws IOException {
    if (!dir.exists()) return;
    File[] children = dir.listFiles();
    if (children == null) throw new IOException();
    for (File child : children) if (!child.delete()) throw new IOException();
    if (!dir.delete()) throw new IOException();
  }

  private static boolean verified(File dir, Asset asset) throws IOException {
    File f = new File(dir, asset.name);
    if (!f.isFile() || f.length() != asset.bytes) return false;
    MessageDigest digest;
    try { digest = MessageDigest.getInstance("SHA-256"); }
    catch (NoSuchAlgorithmException e) { throw new IOException(e); }
    try (InputStream in = new FileInputStream(f)) {
      byte[] buf = new byte[65536];
      for (int n; (n = in.read(buf)) != -1;) digest.update(buf, 0, n);
    }
    StringBuilder actual = new StringBuilder();
    for (byte b : digest.digest()) actual.append(Integer.toHexString((b & 255) + 256).substring(1));
    return asset.hash.equals(actual.toString());
  }

  private static void download(File dir, Asset a, String base, String token) throws IOException {
    URL url = new URL(base + "?file=" + a.name);
    if (!"https".equals(url.getProtocol()) || token.isEmpty()) throw new IOException();
    HttpsURLConnection conn = (HttpsURLConnection) url.openConnection();
    try {
      conn.setInstanceFollowRedirects(false);
      conn.setUseCaches(false);
      conn.setConnectTimeout(15000);
      conn.setReadTimeout(30000);
      conn.setRequestProperty("Authorization", "Bearer " + token);
      conn.setRequestProperty("Accept-Encoding", "identity");
      if (conn.getResponseCode() != 200) throw new IOException();
      try (InputStream in = conn.getInputStream(); FileOutputStream out = new FileOutputStream(new File(dir, a.name))) {
        byte[] buf = new byte[65536];
        long remaining = a.bytes;
        for (int n; (n = in.read(buf)) != -1;) {
          remaining -= n;
          if (remaining < 0) throw new IOException();
          out.write(buf, 0, n);
        }
        out.getFD().sync();
      }
      if (!verified(dir, a)) throw new IOException();
    } finally { conn.disconnect(); }
  }

  public static synchronized boolean run(File root, String pack, String action, String base, String token) throws IOException {
    Asset[] assets;
    if ("gigaam4".equals(pack)) assets = STT;
    else if ("silero55".equals(pack)) assets = TTS;
    else throw new IOException();
    File target = new File(root, pack), temp = new File(root, pack + ".part");
    clear(temp);
    if ("remove".equals(action)) { clear(target); return false; }
    boolean installed = true;
    long size = 0;
    for (Asset a : assets) { installed &= verified(target, a); size += a.bytes; }
    if ("check".equals(action)) return installed;
    if (!"install".equals(action)) throw new IOException();
    if (installed) return true;
    clear(target);
    if (!temp.mkdirs()) throw new IOException();
    try {
      if (temp.getUsableSpace() < size + 16777216L) throw new IOException("VOICE_NO_SPACE");
      for (Asset a : assets) download(temp, a, base, token);
      if (!temp.renameTo(target)) throw new IOException();
      return true;
    } finally { clear(temp); }
  }
}
