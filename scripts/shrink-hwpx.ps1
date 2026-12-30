# HWPX 사본을 만들면서 안에 든 그림을 줄인다. 원본은 읽기만 한다.
# -SmallList: 더 작게 줄일 그림 이름을 한 줄에 하나씩 적은 UTF-8 파일(한 문단이 한도를 넘을 때)
param(
  [Parameter(Mandatory = $true)][string]$InputPath,
  [Parameter(Mandatory = $true)][string]$OutputPath,
  [int]$MaxSide = 1600,
  [int]$SmallSide = 900,
  [int]$Quality = 75,
  [string]$SmallList = ''
)
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8

$cs = @'
using System;
using System.Collections.Generic;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
using System.IO;
using System.IO.Compression;
using System.Linq;
using System.Text;
using System.Text.RegularExpressions;

public static class HwpxShrink {
  static readonly HashSet<string> Kinds = new HashSet<string>(StringComparer.OrdinalIgnoreCase) { ".png", ".jpg", ".jpeg", ".bmp", ".tif", ".tiff" };

  static byte[] Reduce(byte[] src, int maxSide, ImageCodecInfo codec, EncoderParameters args) {
    try {
      using (var input = new MemoryStream(src))
      using (var img = Image.FromStream(input, false, true)) {
        double scale = Math.Min(1.0, (double)maxSide / Math.Max(img.Width, img.Height));
        int w = Math.Max(1, (int)Math.Round(img.Width * scale)), h = Math.Max(1, (int)Math.Round(img.Height * scale));
        using (var bmp = new Bitmap(w, h, PixelFormat.Format24bppRgb))
        using (var g = Graphics.FromImage(bmp))
        using (var output = new MemoryStream()) {
          g.Clear(Color.White);
          g.InterpolationMode = InterpolationMode.HighQualityBicubic;
          g.PixelOffsetMode = PixelOffsetMode.HighQuality;
          g.DrawImage(img, new Rectangle(0, 0, w, h));
          bmp.Save(output, codec, args);
          return output.ToArray();
        }
      }
    } catch (Exception) { return null; }
  }

  static byte[] ReadAll(ZipArchiveEntry e) {
    using (var s = e.Open()) using (var m = new MemoryStream()) { s.CopyTo(m); return m.ToArray(); }
  }

  static void Put(ZipArchive zip, string name, byte[] bytes, CompressionLevel level) {
    using (var s = zip.CreateEntry(name, level).Open()) s.Write(bytes, 0, bytes.Length);
  }

  public static int Run(string inputPath, string outputPath, int maxSide, int smallSide, int quality, string[] small) {
    var codec = ImageCodecInfo.GetImageEncoders().First(c => c.FormatID == ImageFormat.Jpeg.Guid);
    var args = new EncoderParameters(1);
    args.Param[0] = new EncoderParameter(System.Drawing.Imaging.Encoder.Quality, (long)quality);
    var smaller = new HashSet<string>(small, StringComparer.OrdinalIgnoreCase);
    var renamed = new Dictionary<string, string>();
    int count = 0;
    using (var source = ZipFile.OpenRead(inputPath))
    using (var target = ZipFile.Open(outputPath, ZipArchiveMode.Create)) {
      var taken = new HashSet<string>(source.Entries.Select(e => e.FullName), StringComparer.OrdinalIgnoreCase);
      ZipArchiveEntry manifest = null;
      foreach (var e in source.Entries) {
        if (e.FullName == "Contents/content.hpf") { manifest = e; continue; }
        bool image = e.FullName.StartsWith("BinData/") && Kinds.Contains(Path.GetExtension(e.FullName));
        var bytes = ReadAll(e);
        if (image) {
          var made = Reduce(bytes, smaller.Contains(e.FullName) ? smallSide : maxSide, codec, args);
          if (made != null && made.Length < e.CompressedLength) {
            var name = Path.ChangeExtension(e.FullName, ".jpg").Replace('\\', '/');
            if (name != e.FullName && !taken.Add(name)) name = e.FullName.Replace('.', '_') + ".jpg";
            renamed[e.FullName] = name;
            Put(target, name, made, CompressionLevel.NoCompression);
            count++;
            continue;
          }
        }
        Put(target, e.FullName, bytes, e.FullName == "mimetype" ? CompressionLevel.NoCompression : CompressionLevel.Optimal);
      }
      if (manifest == null) throw new InvalidDataException("HWPX 목록(content.hpf)이 없습니다.");
      var text = Encoding.UTF8.GetString(ReadAll(manifest));
      text = Regex.Replace(text, "<opf:item\\b[^>]*>", m => {
        var href = Regex.Match(m.Value, "href=\"([^\"]*)\"").Groups[1].Value;
        string to;
        if (!renamed.TryGetValue(href, out to)) return m.Value;
        return Regex.Replace(m.Value.Replace("href=\"" + href + "\"", "href=\"" + to + "\""), "media-type=\"[^\"]*\"", "media-type=\"image/jpg\"");
      });
      Put(target, "Contents/content.hpf", Encoding.UTF8.GetBytes(text), CompressionLevel.Optimal);
    }
    return count;
  }
}
'@
Add-Type -AssemblyName System.IO.Compression, System.IO.Compression.FileSystem, System.Drawing
Add-Type -TypeDefinition $cs -ReferencedAssemblies @('System.Core', 'System.Drawing', 'System.IO.Compression', 'System.IO.Compression.FileSystem')
$small = @()
if ($SmallList) { $small = [System.IO.File]::ReadAllLines($SmallList, [System.Text.Encoding]::UTF8) }
$n = [HwpxShrink]::Run($InputPath, $OutputPath, $MaxSide, $SmallSide, $Quality, $small)
[Console]::Out.WriteLine('{"ok":true,"images":' + $n + '}')
