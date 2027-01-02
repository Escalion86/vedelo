package ru.escalion.vedelo.device;
import java.io.*;
import java.nio.file.*;
public class PackTest {
 public static void main(String[] args) throws Exception {
  File root=Files.createTempDirectory("voices").toFile();
  Class<?> packs;
  try { packs=Class.forName("ru.escalion.vedelo.device.VoicePacks"); }
  catch(ClassNotFoundException e){ throw new AssertionError("Нет загрузчика пакетов"); }
  var run=packs.getMethod("run",File.class,String.class,String.class,String.class,String.class);
  for(String pack:new String[]{"gigaam4","silero55"}){
   assert !(boolean)run.invoke(null,root,pack,"check","","");
   assert (boolean)run.invoke(null,root,pack,"install",args[0],"trial");
   assert (boolean)run.invoke(null,root,pack,"install","https://localhost:1","trial");
   assert (boolean)run.invoke(null,root,pack,"check","","");
   System.out.println(pack+" проверен без сети");
  }
  File model=new File(root,"silero55/ru55.pt");
  try(RandomAccessFile out=new RandomAccessFile(model,"rw")) { out.write(out.read() ^ 255); }
  assert !(boolean)run.invoke(null,root,"silero55","check","","");
  assert !(boolean)run.invoke(null,root,"silero55","remove","","");
  assert !model.exists();
  assert (boolean)run.invoke(null,root,"gigaam4","check","","");
  run.invoke(null,root,"gigaam4","remove","","");
  for(String invalid:new String[]{"../", "silero55"}) {
   try {run.invoke(null,root,invalid,"install",args[0],"denied"); throw new AssertionError();}
   catch(java.lang.reflect.InvocationTargetException expected){assert expected.getCause() instanceof IOException;}
  }
  assert root.list().length==0;
  Files.delete(root.toPath()); System.out.println("Повреждение, удаление, изоляция, отказ: ОК");
 }
}
